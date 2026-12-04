/**
 * `loadScene()`: the untrusted-input half of §3.
 *
 * Two rules govern everything here. **Nothing throws** — a wrong `version`, a non-array `bodies`,
 * an unparseable desc or a joint naming a body that does not exist means skip that entry, record
 * it in `diagnostics()` and load the rest (§7.3). And **`state` wins when it is present**: the
 * descs are authoring data and the `state` block is the exact simulation state, so a scene from
 * `serialize()` reloads bit-identically while a hand-authored benchmark scene — which has no
 * `state` block at all — still loads from its descs alone.
 *
 * The exact-restore order matters and is not obvious: bodies are added through the ordinary
 * `addBody` path first (so validation, id allocation and mass derivation all happen exactly once,
 * in one place), and only then is each body's runtime state written over the top. Writing
 * `cx, cy` directly is the whole point — going back through `setOrigin` would lose up to an ULP
 * for an off-centre polygon and the round-trip would stop being bit-exact (T002).
 */
import type { MaterialTable, WorldOptions } from '../types'
import { recomputeMass } from '../bodies/material'
import { BodyFlag } from '../bodies/flags'
import type { WarmStartEntry } from '../solver/warmstart'
import { importWarmStart } from '../solver/warmstart'
import type { BodyRuntimeState, JointRuntimeState, Scene, SceneState } from './scene-types'
import type { WorldState } from './state'
import { pairKey, pushDiagnostic, rebuildUidIndex } from './state'
import { addBody, addField, addJoint, addRule } from './mutate'
import { WORLD } from './tuning'
import * as check from './validate'

const isObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v)

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

const index = (v: unknown, max: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < max

const numOrUndef = (v: unknown): number | undefined => (finite(v) ? v : undefined)

/**
 * `WorldOptions` for a scene: an explicitly supplied option wins, then the scene's own `world`
 * block, then the §2 defaults. The caller's options win because that is where a UI injects the
 * clock (ADR-012) and where a test pins a seed, and both are statements about *this run* rather
 * than about the file.
 */
export function mergeOptions(scene: Scene, options?: WorldOptions): WorldOptions {
  const out: WorldOptions = {}
  const world = isObject(scene) && isObject(scene.world) ? scene.world : undefined
  const sceneGravity = isObject(world?.gravity) ? world.gravity : undefined

  const gx = numOrUndef(options?.gravity?.x) ?? numOrUndef(sceneGravity?.x)
  const gy = numOrUndef(options?.gravity?.y) ?? numOrUndef(sceneGravity?.y)
  if (gx !== undefined || gy !== undefined) {
    out.gravity = { x: gx ?? WORLD.gravityX, y: gy ?? WORLD.gravityY }
  }

  const h = numOrUndef(options?.fixedTimeStep) ?? numOrUndef(world?.fixedTimeStep)
  if (h !== undefined) out.fixedTimeStep = h
  const seed = numOrUndef(options?.seed) ?? numOrUndef(world?.seed)
  if (seed !== undefined) out.seed = seed
  if (options?.clock !== undefined) out.clock = options.clock
  return out
}

/** Fills an empty world from a scene. The world's options are already merged and applied. */
export function populate(st: WorldState, scene: Scene): void {
  const report = (m: string): void => pushDiagnostic(st, m)
  if (!isObject(scene)) {
    report('scene is not an object; loaded an empty world')
    return
  }
  if (scene.version !== 1) {
    // Reported, not fatal: the rest of the file is still worth loading, and refusing it outright
    // would turn a version typo into an empty canvas with no explanation (§7.3).
    report(`scene version ${String(scene.version)} is not 1; loading it anyway`)
  }
  if (typeof scene.name === 'string') st.name = scene.name
  // Before the bodies: `resolveMaterial` reads this table as each body is pushed.
  st.materials = check.materialTable(scene.materials, report) as MaterialTable | undefined

  const state = isObject(scene.state) ? (scene.state as unknown as SceneState) : undefined

  // --- bodies ----------------------------------------------------------------------------
  if (scene.bodies !== undefined && !Array.isArray(scene.bodies)) {
    report('scene bodies is not an array; no bodies loaded')
  }
  const descs = Array.isArray(scene.bodies) ? scene.bodies : []
  const bodyStates = state !== undefined && Array.isArray(state.bodies) ? state.bodies : undefined
  // `addBody` may reject an entry, so the scene's index and the store's index drift apart; the
  // runtime state is parallel to the *scene*, which is what this map keeps straight.
  const storeIndexOf: number[] = []
  for (let n = 0; n < descs.length; n++) {
    const id = addBody(st, descs[n])
    storeIndexOf.push(id === '' ? -1 : st.s.count - 1)
  }

  // --- fields, joints, rules -------------------------------------------------------------
  loadList(scene.fields, 'fields', report, (entry) => { addField(st, entry as never) })
  const jointIndexOf: number[] = []
  loadList(scene.joints, 'joints', report, (entry) => {
    const id = addJoint(st, entry as never)
    jointIndexOf.push(id === '' ? -1 : st.js.count - 1)
  })
  const ruleIndexOf: number[] = []
  loadList(scene.rules, 'rules', report, (entry) => {
    const id = addRule(st, entry as never)
    ruleIndexOf.push(id === '' ? -1 : st.rs.count - 1)
  })

  // --- the exactness block ---------------------------------------------------------------
  if (state === undefined) return

  // The runtime state is applied **after** the joints, not with the bodies, and the order is
  // load-bearing: `addJoint` wakes both of its ends (D007 — a drag joint on a sleeper must not
  // feel nailed down), so a sleeping jointed body restored before its joint existed would be
  // woken by the load itself. The reloaded world would then integrate a body the saved one had
  // asleep, and the round-trip would diverge on the first step.
  //
  // The cost of this order: `pushJoint` derives its local anchors from the pose the *descs*
  // carry rather than from `state`. For a scene from `serialize()` that is irrelevant — the
  // exact local anchors come from the `localA`/`localB` extensions, which overwrite them — and
  // for a hand-authored scene there is no `state` to disagree with.
  if (bodyStates !== undefined) {
    let previousUid = -1
    for (let n = 0; n < descs.length; n++) {
      const i = storeIndexOf[n]
      if (i < 0) continue
      const bs = bodyStates[n]
      if (!isObject(bs)) continue
      previousUid = applyBodyState(st, i, bs as unknown as BodyRuntimeState, previousUid, report)
    }
    rebuildUidIndex(st)
  }

  if (finite(state.steps) && state.steps >= 0) st.steps = state.steps
  if (finite(state.score)) st.score = state.score
  if (finite(state.accumulator) && state.accumulator >= 0) st.accumulator = state.accumulator
  if (finite(state.rng)) st.rng.setState(state.rng)

  // Counters never go backwards: a file whose counter is lower than what loading the descs
  // already consumed would re-issue an id that is in use (ADR-008).
  st.nextUid = atLeast(st.nextUid, state.nextUid)
  st.nextBody = atLeast(st.nextBody, state.nextBody)
  st.nextField = atLeast(st.nextField, state.nextField)
  st.nextJoint = atLeast(st.nextJoint, state.nextJoint)
  st.nextRule = atLeast(st.nextRule, state.nextRule)
  for (let i = 0; i < st.s.count; i++) {
    if (st.s.uid[i] >= st.nextUid) st.nextUid = st.s.uid[i] + 1
  }

  if (Array.isArray(state.joints)) {
    for (let n = 0; n < jointIndexOf.length; n++) {
      const k = jointIndexOf[n]
      if (k < 0) continue
      applyJointState(st, k, state.joints[n])
    }
  }
  if (Array.isArray(state.ruleTimers)) {
    for (let n = 0; n < ruleIndexOf.length; n++) {
      const k = ruleIndexOf[n]
      if (k < 0) continue
      const t = state.ruleTimers[n]
      if (finite(t) && t >= 0) st.rs.timer[k] = t
    }
  }

  restorePairs(st, state.touching, st.touching)
  restorePairs(st, state.sensing, st.sensing)
  restoreWarmStart(st, state.warmStart, report)
}

const atLeast = (current: number, want: unknown): number =>
  typeof want === 'number' && Number.isInteger(want) && want > current ? want : current

function loadList(list: unknown, what: string, report: check.Report,
                  add: (entry: unknown) => void): void {
  if (list === undefined) return
  if (!Array.isArray(list)) {
    report(`scene ${what} is not an array; none loaded`)
    return
  }
  for (const entry of list) add(entry)
}

/**
 * Writes one body's exact runtime state over the state `addBody` derived from its desc. Returns
 * the uid in force for this body, which the caller threads through so the uid column stays
 * strictly ascending — the body store documents that ordering, and the warm-start cache keys on
 * uids, so a file with a duplicate or out-of-order uid must not be allowed to install one.
 */
function applyBodyState(st: WorldState, i: number, bs: BodyRuntimeState, previousUid: number,
                        report: check.Report): number {
  const s = st.s
  let uid = s.uid[i]
  if (index(bs.uid, WORLD.maxUid) && bs.uid > previousUid) {
    uid = bs.uid
    s.uid[i] = uid
  } else if (bs.uid !== undefined) {
    report(`body "${s.id[i]}" has an unusable state uid ${String(bs.uid)}; keeping ${uid}` +
           ' (its warm-start history will not match)')
  }

  // The centre of mass, written directly. Never `setOrigin` from the desc's position: that
  // conversion is not bit-exact for an off-centre polygon (T002).
  if (finite(bs.cx) && finite(bs.cy)) {
    s.cx[i] = bs.cx
    s.cy[i] = bs.cy
  }
  if (finite(bs.angle)) s.angle[i] = bs.angle
  if (finite(bs.vx) && finite(bs.vy)) {
    s.vx[i] = bs.vx
    s.vy[i] = bs.vy
  }
  if (finite(bs.w)) s.w[i] = bs.w
  if (finite(bs.sleepTimer) && bs.sleepTimer >= 0) s.sleepTimer[i] = bs.sleepTimer
  if (bs.asleep === true) s.flags[i] |= BodyFlag.Asleep
  else s.flags[i] &= ~BodyFlag.Asleep

  // The resolved material numbers, which a `setMaterial` action may have changed since the desc
  // was authored. A non-positive or non-finite density is dropped rather than stored, because
  // `recomputeMass` throws on one deliberately — reaching that throw would mean a path bypassed
  // sanitisation (`factory/state/TRAPS.md`).
  if (finite(bs.restitution) && bs.restitution >= 0) s.restitution[i] = Math.min(bs.restitution, 1)
  if (finite(bs.friction) && bs.friction >= 0) s.friction[i] = bs.friction
  if (finite(bs.density) && bs.density > 0 && s.density[i] !== bs.density) {
    s.density[i] = bs.density
    try {
      recomputeMass(s, i)
    } catch (err) {
      report(`body "${s.id[i]}" state density ${bs.density} rejected: ` +
             (err instanceof Error ? err.message : String(err)))
    }
  }
  return uid
}

function applyJointState(st: WorldState, k: number, raw: JointRuntimeState | undefined): void {
  if (!isObject(raw)) return
  const js = st.js
  if (finite(raw.jAxial)) js.jAxial[k] = raw.jAxial
  if (finite(raw.jPointY)) js.jPointY[k] = raw.jPointY
  if (finite(raw.jMotor)) js.jMotor[k] = raw.jMotor
  if (finite(raw.jLower)) js.jLower[k] = raw.jLower
  if (finite(raw.jUpper)) js.jUpper[k] = raw.jUpper
  // The distance axis. Both halves or neither: half a unit vector is not a direction, and the
  // other half would then be `pushJoint`'s default `(0, 1)`. It is overwritten on the next
  // `prepareJoints` for any joint whose anchors are further apart than 1e-9, so this only has an
  // observable effect for the zero-length case it exists for.
  if (finite(raw.ux) && finite(raw.uy)) {
    js.ux[k] = raw.ux
    js.uy[k] = raw.uy
  }
}

/**
 * The touching and sensing sets, as flat uid pairs. A pair naming a uid that is not in the world
 * is dropped silently: it is not a defect in the file, it is what a scene edited between a save
 * and a load looks like, and keeping it would hold a `contactEnd` for a body that cannot fire it.
 *
 * Without these sets a loaded world re-fires `contactBegin` for every existing contact, so
 * `07-domino-rules` re-scores on load and the two worlds diverge in *score* rather than in
 * position (ADR-011).
 */
function restorePairs(st: WorldState, flat: unknown, into: Set<number>): void {
  if (!Array.isArray(flat)) return
  for (let n = 0; n + 1 < flat.length; n += 2) {
    const ua = flat[n], ub = flat[n + 1]
    if (!index(ua, WORLD.maxUid) || !index(ub, WORLD.maxUid) || ua === ub) continue
    if (st.uidIndex.get(ua) === undefined || st.uidIndex.get(ub) === undefined) continue
    into.add(pairKey(ua, ub))
  }
}

/**
 * The warm-start cache. Every entry is rebuilt as a fresh object before it reaches the solver:
 * `importWarmStart` does copy its argument entries today, but nothing tests that it does (D026),
 * and if it ever aliased them instead, the solver would be mutating the parsed scene JSON's own
 * objects every sub-step — silently corrupting a `Scene` the caller still holds. Not depending on
 * the import side's discipline costs one object literal.
 *
 * Out-of-range uids and fids are dropped here rather than passed on, because `warmStartKey`
 * throws on them by design and nothing may escape `loadScene`.
 */
function restoreWarmStart(st: WorldState, raw: unknown, report: check.Report): void {
  if (!Array.isArray(raw)) return
  const entries: WarmStartEntry[] = []
  let dropped = 0
  for (const e of raw) {
    if (!isObject(e) || !index(e.ua, WORLD.maxUid) || !index(e.ub, WORLD.maxUid) ||
        !index(e.fid, WORLD.maxFid) || !finite(e.jn) || !finite(e.jt)) {
      dropped++
      continue
    }
    entries.push({ ua: e.ua, ub: e.ub, fid: e.fid, jn: e.jn, jt: e.jt })
  }
  if (dropped > 0) report(`${dropped} warm-start entries were unusable and were dropped`)
  importWarmStart(st.cache, entries)
}
