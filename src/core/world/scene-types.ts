/**
 * SPEC.md §3's scene file, plus the one extension that makes the round-trip exact (ADR-011).
 *
 * §3 fixes the authored keys and then demands something they cannot express: `serialize()` →
 * `loadScene()` must reproduce the *exact* simulation state. A `BodyDesc` has no sleep timer, a
 * `JointDesc` has world anchors rather than the local ones the store holds, and a warm-started
 * solver's accumulated impulses appear nowhere. So `serialize()` emits §3 for authoring fidelity
 * and one optional `state` block for exactness; `loadScene` prefers `state` when it is there and
 * derives everything from the descs when it is not. A hand-authored benchmark scene has no
 * `state` block and must keep loading, which is why every field of it is optional input.
 *
 * Every number in `SceneState` is here because leaving it out breaks something measurable:
 * ADR-011 lists the five failures one by one. The rule is mechanical — any new mutable number in
 * the engine belongs in `SceneState` in the same commit, or the round-trip test goes red.
 */
import type {
  BodyDesc, FieldDesc, JointDesc, MaterialTable, RuleDesc, Vec2,
} from '../types'
import type { WarmStartEntry } from '../solver/warmstart'

export interface SceneWorld { gravity?: Vec2; fixedTimeStep?: number; seed?: number }

/**
 * A §2 `JointDesc` plus the extensions `serialize()` writes and `loadScene` prefers. The world
 * anchors in the desc are recomputed from the *current* transforms for a human reader, which is
 * lossy as a round-trip; `localA`/`localB`/`refAngle` carry the store's exact state beside them.
 *
 * `localB` is the stored pair verbatim, so for `b: null` it is a **world point**, not a local
 * offset (`src/core/joints/store.ts`).
 */
export type SceneJoint = JointDesc & { id?: string; localA?: Vec2; localB?: Vec2; refAngle?: number }

/**
 * A §2 `FieldDesc` plus its handle id, the same extension `SceneJoint` carries for the same
 * reason: §2 gives `FieldDesc` no `id`, so a serialized field could not be named and
 * `remove(handleId)` could not target one after a scene reload. The §5 field-placement tool needs
 * that, and the alternative — addressing field *k* as `f{k}` — is an undocumented coupling to
 * `allocId`'s ordering inside `populate` that a reorder would break silently (T015 handoff).
 *
 * **Optional**, because the eight hand-authored benchmark scenes carry none and must keep loading.
 * `serialize()` always emits it.
 */
export type SceneField = FieldDesc & { id?: string }

export interface Scene {
  version: 1
  name?: string
  world?: SceneWorld
  materials?: MaterialTable
  bodies?: BodyDesc[]
  fields?: SceneField[]
  joints?: SceneJoint[]
  rules?: RuleDesc[]
  /** Absent in hand-authored scenes; always present from `serialize()`. */
  state?: SceneState
}

/**
 * Per body: the centre of mass rather than the desc's `position`, because the origin ⇄ COM
 * conversion is not bit-exact for an off-centre polygon (T002 measured one ULP on 2.3% of random
 * triples), so re-deriving the COM from `position` on load would shift such a body.
 *
 * The last three are the *resolved* material numbers, which a `setMaterial` rule action may have
 * changed since the desc was authored.
 */
export interface BodyRuntimeState {
  uid: number; cx: number; cy: number; angle: number
  vx: number; vy: number; w: number; asleep: boolean; sleepTimer: number
  density: number; restitution: number; friction: number
}

/**
 * The five accumulated impulse columns, plus the distance joint's persisted axis.
 *
 * `ux`/`uy` are here because `prepareJoints` re-derives the axis from the current anchors only
 * when their separation exceeds `MIN_AXIS_LENGTH` (1e-9) and otherwise *reuses the stored one*.
 * For every ordinary joint the restored value is therefore overwritten on the next sub-step and
 * carrying it is inert; for a zero-length distance joint created with coincident anchors it is
 * the only record of which way the constraint points, and without it that one case round-trips
 * inexactly (T012 handoff).
 */
export interface JointRuntimeState {
  jAxial: number; jPointY: number; jMotor: number; jLower: number; jUpper: number
  ux: number; uy: number
}

export interface SceneState {
  steps: number; score: number; accumulator: number; rng: number
  nextUid: number; nextBody: number; nextField: number; nextJoint: number; nextRule: number
  bodies: BodyRuntimeState[]    // parallel to scene.bodies, same index order
  joints: JointRuntimeState[]   // parallel to scene.joints
  ruleTimers: number[]          // parallel to scene.rules
  touching: number[]            // flat uid pairs currently in contact
  sensing: number[]             // flat uid pairs currently overlapping a sensor
  warmStart: WarmStartEntry[]   // sorted by (ua, ub, fid)
}
