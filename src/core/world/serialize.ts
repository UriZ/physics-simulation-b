/**
 * `serialize()`: SPEC §3 for authoring fidelity, plus the `state` block for exactness (ADR-011).
 *
 * The one thing to get right here is which number goes in which half, and it is not a style
 * question. The descs carry the author's intent — a box stays `{kind:'box'}` and never becomes a
 * 4-point polygon, a `material` name survives even when it resolved to nothing — and the `state`
 * block carries the exact doubles the engine is actually running on.
 *
 * **`cx, cy` are written directly and the centre of mass is never re-derived from
 * `BodyState.position`.** T002 measured that the origin ⇄ COM conversion loses up to an ULP for a
 * polygon whose point list is not centred on its own centroid (2.3% of random triples), and the
 * information is genuinely lost rather than recoverable — so a `serialize()` that re-derived it
 * would shift such a body on every save/load and the §3 round-trip would stop being exact.
 *
 * Forgetting the warm-start cache, the joint impulses, the sleep timers or the touching sets
 * passes a naive round-trip test — positions match at t0 — and diverges a hundred steps later,
 * which is exactly what `factory/gates/fixtures/runtime-probe.ts` measures.
 */
import type { BodyDesc, MaterialTable, RuleDesc } from '../types'
import { originOf } from '../bodies/state'
import { BodyFlag } from '../bodies/flags'
import { jointToDesc } from '../joints/store'
import { exportWarmStart } from '../solver/warmstart'
import type {
  BodyRuntimeState, JointRuntimeState, Scene, SceneField, SceneJoint, SceneState,
} from './scene-types'
import type { WorldState } from './state'
import { keyUidA, keyUidB } from './state'

/**
 * A structural deep copy. `serialize()` must not hand the caller a reference into a store — the
 * §3 output is a value, and a caller that mutated a returned `FieldDesc` would otherwise change
 * the running simulation. Written out rather than done with `JSON.parse(JSON.stringify(...))`
 * because that silently turns a non-finite number into `null`, and this is the one place such a
 * number must stay visible rather than becoming a different scene (D002).
 */
function cloneDeep<T>(v: T): T {
  if (Array.isArray(v)) return v.map(cloneDeep) as unknown as T
  if (v !== null && typeof v === 'object') {
    const out: Record<string, unknown> = {}
    for (const k of Object.keys(v as Record<string, unknown>)) {
      out[k] = cloneDeep((v as Record<string, unknown>)[k])
    }
    return out as T
  }
  return v
}

/**
 * One body's §3 desc, with the *current* pose, so a scene saved mid-flight reloads in the right
 * place even with the `state` block stripped — the path a human editing the file takes.
 * `position` is the body origin (§2), which is what `originOf` returns.
 *
 * The keys are written in §2 declaration order rather than copied from the stored desc, and an
 * optional field is emitted only when it differs from the §2 default. That makes the output
 * **canonical**: two worlds in the same state serialise to the same bytes whatever order their
 * descs were authored in, so a save → load → save comparison is a byte comparison. Nothing is
 * lost by not cloning the stored desc, because `validate.ts` has already reduced it to exactly
 * these fields.
 */
function bodyToDesc(st: WorldState, i: number): BodyDesc {
  const s = st.s
  const authored = s.desc[i]
  const desc: BodyDesc = {
    shape: cloneDeep(authored.shape),
    position: originOf(s, i),
    id: s.id[i],
    angle: s.angle[i],
    velocity: { x: s.vx[i], y: s.vy[i] },
    angularVelocity: s.w[i],
  }
  if ((s.flags[i] & BodyFlag.Static) !== 0) desc.static = true
  if (authored.material !== undefined) desc.material = authored.material
  if (authored.density !== undefined) desc.density = authored.density
  if (authored.restitution !== undefined) desc.restitution = authored.restitution
  if (authored.friction !== undefined) desc.friction = authored.friction
  if ((s.flags[i] & BodyFlag.Sensor) !== 0) desc.sensor = true
  if (s.tags[i].length > 0) desc.tags = s.tags[i].slice()
  return desc
}

export function serializeWorld(st: WorldState): Scene {
  const s = st.s

  const bodies: BodyDesc[] = []
  const bodyState: BodyRuntimeState[] = []
  for (let i = 0; i < s.count; i++) {
    bodies.push(bodyToDesc(st, i))

    bodyState.push({
      uid: s.uid[i],
      cx: s.cx[i],
      cy: s.cy[i],
      angle: s.angle[i],
      vx: s.vx[i],
      vy: s.vy[i],
      w: s.w[i],
      // The raw bit, not `readBodyState`'s projection: a static body is never *reported* asleep,
      // and reading the projection here would drop a flag the store is holding.
      asleep: (s.flags[i] & BodyFlag.Asleep) !== 0,
      sleepTimer: s.sleepTimer[i],
      // The resolved numbers, which a `setMaterial` rule action may have changed since the desc
      // was authored.
      density: s.density[i],
      restitution: s.restitution[i],
      friction: s.friction[i],
    })
  }

  // Each field carries its handle id, which may have been generated or de-duplicated (ADR-008),
  // for the same reason the rules below do: `remove(handleId)` and the §5 field tool must be able
  // to name a specific field after a reload. Set after the clone so the key lands last, matching
  // the rules block; the id is an *optional* §3 extension, so a hand-authored scene without one
  // still loads.
  const fields: SceneField[] = []
  for (let k = 0; k < st.fs.count; k++) {
    const desc = cloneDeep(st.fs.desc[k]) as SceneField
    desc.id = st.fs.id[k]
    fields.push(desc)
  }

  const joints: SceneJoint[] = []
  const jointState: JointRuntimeState[] = []
  for (let k = 0; k < st.js.count; k++) {
    joints.push(jointToDesc(st.js, s, k))
    jointState.push({
      jAxial: st.js.jAxial[k],
      jPointY: st.js.jPointY[k],
      jMotor: st.js.jMotor[k],
      jLower: st.js.jLower[k],
      jUpper: st.js.jUpper[k],
      // The distance axis, which `prepareJoints` reuses rather than re-derives when the anchors
      // are closer together than 1e-9 — the only state a zero-length distance joint has.
      ux: st.js.ux[k],
      uy: st.js.uy[k],
    })
  }

  const rules: RuleDesc[] = []
  const ruleTimers: number[] = []
  for (let k = 0; k < st.rs.count; k++) {
    const desc = cloneDeep(st.rs.desc[k]) as RuleDesc
    // The handle id, which may have been generated or de-duplicated (ADR-008), so `remove()`
    // keeps working against a reloaded world.
    desc.id = st.rs.id[k]
    rules.push(desc)
    ruleTimers.push(st.rs.timer[k])
  }

  const state: SceneState = {
    steps: st.steps,
    score: st.score,
    accumulator: st.accumulator,
    rng: st.rng.state(),
    nextUid: st.nextUid,
    nextBody: st.nextBody,
    nextField: st.nextField,
    nextJoint: st.nextJoint,
    nextRule: st.nextRule,
    bodies: bodyState,
    joints: jointState,
    ruleTimers,
    touching: flattenPairs(st.touching),
    sensing: flattenPairs(st.sensing),
    warmStart: exportWarmStart(st.cache),
  }

  const scene: Scene = {
    version: 1,
    world: { gravity: { x: st.gravity.x, y: st.gravity.y }, fixedTimeStep: st.h, seed: st.seed },
    bodies,
    fields,
    joints,
    rules,
    state,
  }
  if (st.name !== undefined) scene.name = st.name
  if (st.materials !== undefined) scene.materials = cloneDeep(st.materials) as MaterialTable
  return scene
}

/**
 * The packed pair keys as a flat `[ua, ub, ua, ub, …]` list, ascending. Sorting the keys sorts by
 * `(ua, ub)` — that is what the packing is for — so two worlds in the same state serialise their
 * touching sets identically regardless of the order the contacts arrived in.
 */
function flattenPairs(set: Set<number>): number[] {
  const keys: number[] = []
  for (const key of set) keys.push(key)
  keys.sort((a, b) => a - b)
  const out: number[] = []
  for (const key of keys) {
    out.push(keyUidA(key))
    out.push(keyUidB(key))
  }
  return out
}
