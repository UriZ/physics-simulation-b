/**
 * Every §2 mutation, in one file, because they share two obligations that are easy to honour
 * once and easy to forget four times:
 *
 *  1. **Validate first** (D002, §7.3). Untrusted input never reaches a store, nothing throws out
 *     of a §2 method, and nothing is written to the console — the complaint goes to
 *     `diagnostics()`.
 *  2. **Wake the body** (D007, ADR-006). `updateSleep` cannot detect a sleeper that was handed
 *     motion, mass or a new constraint, so the wake belongs at the mutation, which is here. The
 *     sources only the pipeline can see are listed against each function below.
 *
 * `addField` deliberately does **not** wake anything: a field cannot wake a sleeper by design
 * (ADR-006), or a world-sized drag field would hold all 300 bodies of `08-stress-300` awake
 * forever — which is the exact failure sleeping exists to prevent.
 */
import type { BodyDesc, FieldDesc, JointDesc, RuleDesc, Vec2 } from '../types'
import { indexOf, pushBody, removeBodyAt } from '../bodies/store'
import { recomputeMass, resolveMaterial } from '../bodies/material'
import { originOf, setOrigin } from '../bodies/state'
import { BodyFlag } from '../bodies/flags'
import { pushField, removeFieldAt } from '../fields/store'
import { pushJoint, removeJointAt, remapBodyIndices } from '../joints/store'
import { indexOfRule, pushRule, removeRuleAt } from '../rules/store'
import type { WorldState } from './state'
import {
  allocId, bodyIdTaken, indexOfUid, keyUidA, keyUidB, pushDiagnostic, rebuildUidIndex, wake,
} from './state'
import { WORLD } from './tuning'
import * as check from './validate'

/** Anything a store threw, named without assuming it is an `Error`. */
const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/**
 * Whether a handle id is already in use by a field, a joint **or** a rule.
 *
 * The three counters stay separate (ADR-008 keeps `f3`/`j3`/`r3` readable at a glance), but the
 * collision check is shared, because `remove(handleId)` resolves by exact string against the
 * three tables in order: with a per-table check, a rule could legally be called `j0` alongside a
 * joint called `j0` and would then be unreachable through `remove()` forever. Sharing the check
 * costs a supplied id an occasional `#2` and makes `remove()` unambiguous.
 */
const handleTaken = (st: WorldState) => (id: string): boolean => {
  for (let k = 0; k < st.fs.count; k++) if (st.fs.id[k] === id) return true
  for (let k = 0; k < st.js.count; k++) if (st.js.id[k] === id) return true
  return indexOfRule(st.rs, id) >= 0
}

/**
 * Adds a body and returns its assigned id, or `''` when the desc was unusable — §2 types the
 * return as `string` and §7.3 forbids a throw, so a rejection has to be a value. The rejection
 * is always accompanied by a diagnostic.
 */
export function addBody(st: WorldState, descIn: BodyDesc): string {
  const report = (m: string): void => pushDiagnostic(st, m)
  const desc = check.bodyDesc(descIn, report)
  if (desc === null) return ''
  if (st.nextUid >= WORLD.maxUid) {
    report(`body limit reached: uid ${st.nextUid} would exceed the warm-start key bound ${WORLD.maxUid}`)
    return ''
  }

  const id = allocId(desc.id, () => `b${st.nextBody++}`, bodyIdTaken(st), report)
  desc.id = id
  const mat = resolveMaterial(desc, st.materials)
  if (mat.missing !== null) report(`body "${id}" names unknown material "${mat.missing}"`)

  const uid = st.nextUid++
  let i: number
  try {
    i = pushBody(st.s, desc, id, uid, mat)
  } catch (err) {
    // `pushBody` is specified to leave the store untouched when it throws (D001), so the world is
    // still consistent here. The uid is *not* rolled back: the counters stay a pure function of
    // the call sequence, which is what makes two identical call sequences produce identical ids.
    report(`body "${id}" rejected: ${messageOf(err)}`)
    return ''
  }
  st.uidIndex.set(uid, i)
  st.bus.queue({ type: 'bodyAdded', a: id })
  return id
}

/** §2: a silent no-op for an unknown id. */
export function removeBody(st: WorldState, id: string): void {
  const i = indexOf(st.s, id)
  if (i < 0) return
  removeBodyIndex(st, i)
}

/**
 * The one removal path. Two things here are load-bearing:
 *
 *  - **Everything touching the body is woken** (D007). A sleeping island resting on a body that
 *    is about to vanish must not stay asleep: it has lost a support. The partner indices are
 *    looked up **after** `removeBodyAt`, because that is an order-preserving splice and every
 *    index at or above the removed one has shifted; uids are stable, so the partners are
 *    collected as uids first and resolved to indices afterwards.
 *  - **Joints to the body are deleted** by `remapBodyIndices`, which also re-points every index
 *    above the removal, so the joint store needs nothing else from us.
 *
 * Warm-start entries mentioning the dead uid are not purged here: the cache is keyed by uid, uids
 * are never reused, and `pruneWarmStartCache` drops them on the next sub-step.
 */
export function removeBodyIndex(st: WorldState, i: number): void {
  const uid = st.s.uid[i]
  const id = st.s.id[i]

  // Collect the uids of everything that will lose contact with this body or a constraint to it.
  const partners: number[] = []
  const collect = (set: Set<number>): void => {
    for (const key of set) {
      const ua = keyUidA(key), ub = keyUidB(key)
      if (ua !== uid && ub !== uid) continue
      partners.push(ua === uid ? ub : ua)
      set.delete(key)
    }
  }
  collect(st.touching)
  collect(st.sensing)
  for (let k = 0; k < st.js.count; k++) {
    const a = st.js.a[k], b = st.js.b[k]
    if (a === i && b >= 0) partners.push(st.s.uid[b])
    else if (b === i) partners.push(st.s.uid[a])
  }
  // Sorted so the wake order is a function of the uids and not of a Set's insertion history
  // (ADR-004). Waking is idempotent and numerically order-free, but a deterministic order costs
  // nothing and keeps this off the list of things a divergence hunt has to rule out.
  partners.sort((x, y) => x - y)

  removeBodyAt(st.s, i)
  remapBodyIndices(st.js, i)
  rebuildUidIndex(st)

  for (const p of partners) {
    const j = indexOfUid(st, p)
    if (j >= 0) wake(st, j)
  }
  st.bus.queue({ type: 'bodyRemoved', a: id })
}

/**
 * Adds a field. A `SceneField`'s `id` is preferred over a generated one, the same way `addJoint`
 * prefers a `SceneJoint`'s — that is what makes `remove(handleId)` keep working against a
 * reloaded world, and what lets the §5 field tool address a field by name rather than by its
 * position in `scene.fields` (T015 handoff). §2's `FieldDesc` has no `id`, so a §2 caller simply
 * never supplies one and gets `f0, f1, …` as before; `allocId`'s thunk means a supplied id does
 * not consume `nextField`, which is what keeps a reload's counters identical to the original's.
 */
export function addField(st: WorldState, descIn: FieldDesc): string {
  const report = (m: string): void => pushDiagnostic(st, m)
  const desc = check.fieldDesc(descIn, report)
  if (desc === null) return ''
  const id = allocId(desc.id, () => `f${st.nextField++}`, handleTaken(st), report)
  try {
    pushField(st.fs, desc, id)
  } catch (err) {
    report(`field "${id}" rejected: ${messageOf(err)}`)
    return ''
  }
  return id
}

/**
 * Adds a joint and wakes both ends (D007). This is the path the §5 mouse drag constraint takes,
 * and a drag on a sleeping body that did not wake it would feel like the body is nailed down.
 *
 * `localA`/`localB`/`refAngle`, when the desc carries them, overwrite the anchors `pushJoint`
 * derived from the world anchors. That is what makes a `serialize()` → `loadScene()` round-trip
 * exact: the world anchors in the file are recomputed from the current transforms for a human
 * reader and are lossy, the local ones are the store's own state (ADR-011).
 */
export function addJoint(st: WorldState, descIn: JointDesc): string {
  const report = (m: string): void => pushDiagnostic(st, m)
  const desc = check.jointDesc(descIn, report)
  if (desc === null) return ''
  const id = allocId(desc.id, () => `j${st.nextJoint++}`, handleTaken(st), report)
  let k: number
  try {
    k = pushJoint(st.js, st.s, desc, id)
  } catch (err) {
    // A joint naming a body that is not in the world: a `RangeError` from the store, which must
    // not escape a §2 method.
    report(`joint "${id}" rejected: ${messageOf(err)}`)
    return ''
  }
  if (desc.localA !== undefined && desc.localB !== undefined) {
    st.js.lax[k] = desc.localA.x
    st.js.lay[k] = desc.localA.y
    st.js.lbx[k] = desc.localB.x
    st.js.lby[k] = desc.localB.y
  }
  if (desc.refAngle !== undefined) st.js.refAngle[k] = desc.refAngle

  wake(st, st.js.a[k])
  wake(st, st.js.b[k])          // -1 (the world end) is a no-op inside `wakeBody`
  return id
}

export function addRule(st: WorldState, descIn: RuleDesc): string {
  const report = (m: string): void => pushDiagnostic(st, m)
  const desc = check.ruleDesc(descIn, report)
  if (desc === null) return ''
  // ADR-008: a free `RuleDesc.id` *is* the handle id.
  const id = allocId(typeof desc.id === 'string' ? desc.id : undefined,
                     () => `r${st.nextRule++}`, handleTaken(st), report)
  pushRule(st.rs, desc, id)
  return id
}

/**
 * §2 `remove(handleId)`: field, then joint, then rule, by exact string. The letter prefixes are a
 * convention for generated ids and never a dispatch mechanism (ADR-008), so all three tables are
 * searched regardless of what the id looks like. An unknown id is a silent no-op.
 */
export function removeHandle(st: WorldState, handleId: string): void {
  if (typeof handleId !== 'string') return
  for (let k = 0; k < st.fs.count; k++) {
    if (st.fs.id[k] === handleId) {
      removeFieldAt(st.fs, k)
      return
    }
  }
  for (let k = 0; k < st.js.count; k++) {
    if (st.js.id[k] === handleId) {
      // Removing a constraint changes what holds a sleeper up, so both ends wake (D007).
      wake(st, st.js.a[k])
      wake(st, st.js.b[k])
      removeJointAt(st.js, k)
      return
    }
  }
  const r = indexOfRule(st.rs, handleId)
  if (r >= 0) removeRuleAt(st.rs, r)
}

/** The fields an inspector may change. Every one of them is a §5 MUST. */
export interface BodyEdit {
  position?: Vec2
  angle?: number
  velocity?: Vec2
  angularVelocity?: number
  density?: number
  restitution?: number
  friction?: number
  material?: string
  static?: boolean
  sensor?: boolean
  tags?: string[]
}

/**
 * The §5 inspector's entry point, and an extension rather than a §2 method: §2 has no body
 * setter at all, so without one the app would have to reach into the store and would own the
 * D007 wake itself. Keeping it here means there is exactly one place where an outside edit to a
 * body happens, and it wakes.
 *
 * Returns false for an unknown id. A non-finite value in the patch is ignored field by field and
 * reported, never stored (D002).
 */
export function editBody(st: WorldState, id: string, edit: BodyEdit): boolean {
  const s = st.s
  const i = indexOf(s, id)
  if (i < 0) return false
  const report = (m: string): void => pushDiagnostic(st, m)
  const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
  const vec = (v: Vec2 | undefined): boolean => finite(v?.x) && finite(v?.y)

  // The stored desc is what `serialize()` re-emits and what `recomputeMass` reads its shape from,
  // so an edit updates the desc alongside the live columns.
  const desc: BodyDesc = { ...s.desc[i] }
  let massDirty = false

  if (edit.angle !== undefined) {
    if (finite(edit.angle)) {
      s.angle[i] = edit.angle
      desc.angle = edit.angle
    } else report(`editBody "${id}": non-finite angle ignored`)
  }
  if (edit.position !== undefined) {
    // After the angle, because the origin → centre-of-mass conversion rotates by it.
    if (vec(edit.position)) {
      setOrigin(s, i, edit.position)
      desc.position = { x: edit.position.x, y: edit.position.y }
    } else report(`editBody "${id}": non-finite position ignored`)
  }
  if (edit.velocity !== undefined) {
    if (vec(edit.velocity)) {
      s.vx[i] = edit.velocity.x
      s.vy[i] = edit.velocity.y
      desc.velocity = { x: edit.velocity.x, y: edit.velocity.y }
    } else report(`editBody "${id}": non-finite velocity ignored`)
  }
  if (edit.angularVelocity !== undefined) {
    if (finite(edit.angularVelocity)) {
      s.w[i] = edit.angularVelocity
      desc.angularVelocity = edit.angularVelocity
    } else report(`editBody "${id}": non-finite angularVelocity ignored`)
  }
  if (edit.static !== undefined) {
    const next = edit.static === true
    if (next) s.flags[i] |= BodyFlag.Static
    else s.flags[i] &= ~BodyFlag.Static
    desc.static = next
    massDirty = true
  }
  if (edit.sensor !== undefined) {
    const next = edit.sensor === true
    if (next) s.flags[i] |= BodyFlag.Sensor
    else s.flags[i] &= ~BodyFlag.Sensor
    desc.sensor = next
  }
  if (Array.isArray(edit.tags)) {
    const tags = edit.tags.filter((t): t is string => typeof t === 'string')
    s.tags[i] = tags.slice()
    desc.tags = tags.slice()
  }
  if (edit.material !== undefined) desc.material = edit.material
  if (edit.density !== undefined) desc.density = edit.density
  if (edit.restitution !== undefined) desc.restitution = edit.restitution
  if (edit.friction !== undefined) desc.friction = edit.friction

  if (edit.material !== undefined || edit.density !== undefined ||
      edit.restitution !== undefined || edit.friction !== undefined) {
    // Every density in the store comes from `resolveMaterial`, which falls through an invalid
    // candidate per field rather than storing it (`factory/state/TRAPS.md`): reaching
    // `recomputeMass`'s `RangeError` would mean a path bypassed sanitisation.
    const mat = resolveMaterial(desc, st.materials)
    if (mat.missing !== null) report(`editBody "${id}" names unknown material "${mat.missing}"`)
    s.density[i] = mat.density
    s.restitution[i] = mat.restitution
    s.friction[i] = mat.friction
    massDirty = true
  }

  s.desc[i] = desc
  if (edit.position !== undefined || edit.angle !== undefined ||
      edit.static !== undefined || edit.sensor !== undefined) {
    // A pose or flag change breaks the "nothing frozen moved" assumption the pipeline's
    // carry-forward of sleeping contacts rests on, so everything in contact with this body wakes
    // and re-derives its own contacts. This is also the case of dragging the ground out from
    // under a sleeping stack, which would otherwise leave the stack asleep in mid-air.
    wakeTouching(st, i)
  }
  if (massDirty) {
    try {
      recomputeMass(s, i)
    } catch (err) {
      report(`editBody "${id}": ${messageOf(err)}`)
    }
  }
  wake(st, i)
  return true
}

/** Wakes every body currently touching or sensing body `i`. Uid-keyed, so no index is stale. */
function wakeTouching(st: WorldState, i: number): void {
  const uid = st.s.uid[i]
  const sweep = (set: Set<number>): void => {
    for (const key of set) {
      const ua = keyUidA(key), ub = keyUidB(key)
      if (ua !== uid && ub !== uid) continue
      const j = indexOfUid(st, ua === uid ? ub : ua)
      if (j >= 0) wake(st, j)
    }
  }
  sweep(st.touching)
  sweep(st.sensing)
}

/** The §2 origin of a body index, for `spawn.at: 'a' | 'b'` and for the inspector. */
export const originAt = (st: WorldState, i: number): Vec2 => originOf(st.s, i)
