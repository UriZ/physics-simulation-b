/**
 * SPEC.md §2 conformance fixture. Owned by the factory, not by any specialist.
 *
 * This file is never executed — it is type-checked. Every declaration below is a transcription
 * of §2. If `src/core/index.ts` renames an export, drops a field, widens a parameter or changes
 * a signature, `tsc --noEmit` on this file fails. That makes the §2 surface a compile-time
 * contract rather than something a reviewer has to eyeball.
 */
/* eslint-disable @typescript-eslint/no-unused-vars */
import type {
  Vec2, ShapeDesc, BodyDesc, BodyState, Region, FieldDesc, JointDesc,
  RuleAction, RuleDesc, EventName, SimEvent, WorldOptions, WorldStats, World, Scene,
} from '../../../src/core/index'
import { createWorld, loadScene } from '../../../src/core/index'

// --- exact-shape assertions -------------------------------------------------------------------
// Mutual assignability: a missing OR extra required member on either side is a compile error.
type Exact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never
const exact = <T>(_v: Exact<T, T>) => {}

const v: Vec2 = { x: 0, y: 0 }
const _vExact: Exact<Vec2, { x: number; y: number }> = true

const _shapes: ShapeDesc[] = [
  { kind: 'circle', radius: 1 },
  { kind: 'box', width: 1, height: 2 },
  { kind: 'polygon', points: [v, v, v] },
]

// Every optional BodyDesc field from §2, with its documented type.
const _body: BodyDesc = {
  shape: { kind: 'circle', radius: 0.5 },
  position: v,
  id: 'b1',
  angle: 0,
  velocity: v,
  angularVelocity: 0,
  static: false,
  material: 'rubber',
  density: 1,
  restitution: 0.2,
  friction: 0.3,
  sensor: false,
  tags: ['x'],
}
// shape + position are required: omitting them must be an error.
// @ts-expect-error shape and position are mandatory
const _bodyMissing: BodyDesc = { id: 'b' }

const _state: Exact<BodyState, {
  id: string; position: Vec2; angle: number; velocity: Vec2; angularVelocity: number
  mass: number; inertia: number; asleep: boolean; tags: string[]
}> = true

const _regions: Region[] = [
  { kind: 'all' },
  { kind: 'aabb', min: v, max: v },
  { kind: 'circle', center: v, radius: 1 },
]

const _fields: FieldDesc[] = [
  { kind: 'uniform', force: v },
  { kind: 'uniform', force: v, region: { kind: 'all' } },
  { kind: 'radial', center: v, strength: 1 },
  { kind: 'radial', center: v, strength: -1, falloff: 'none', region: { kind: 'circle', center: v, radius: 2 } },
  { kind: 'radial', center: v, strength: 1, falloff: 'linear' },
  { kind: 'radial', center: v, strength: 1, falloff: 'inverseSquare' },
  { kind: 'drag', linear: 0.1 },
  { kind: 'drag', linear: 0.1, angular: 0.2, region: { kind: 'aabb', min: v, max: v } },
]

const _joints: JointDesc[] = [
  { kind: 'distance', a: 'x', b: 'y' },
  { kind: 'distance', a: 'x', b: null, anchorA: v, anchorB: v, length: 1, stiffness: 4, damping: 0.5 },
  { kind: 'revolute', a: 'x', b: null, anchor: v },
  { kind: 'revolute', a: 'x', b: 'y', anchor: v, motorSpeed: 1, maxMotorTorque: 10, limits: [-1, 1] },
]

// All six §2 actions must exist with exactly these discriminants and payloads.
const _actions: RuleAction[] = [
  { do: 'destroy', target: 'a' },
  { do: 'destroy', target: 'b' },
  { do: 'spawn', body: _body },
  { do: 'spawn', body: _body, at: 'contact' },
  { do: 'spawn', body: _body, at: 'a' },
  { do: 'spawn', body: _body, at: 'b' },
  { do: 'applyImpulse', target: 'a', impulse: v },
  { do: 'setMaterial', target: 'b', material: 'ice' },
  { do: 'score', amount: 5 },
  { do: 'emit', name: 'ping' },
]

const _rules: RuleDesc[] = [
  { when: { event: 'contact', a: 'ball', b: 'wall' }, then: _actions },
  { id: 'r1', when: { event: 'sensor', a: 'zone', b: 'ball' }, then: [{ do: 'score', amount: 1 }] },
  { when: { event: 'interval', everySeconds: 0.5 }, then: [{ do: 'emit', name: 'tick' }] },
]

const _events: EventName[] = [
  'contactBegin', 'contactEnd', 'sensorEnter', 'sensorExit',
  'ruleFired', 'bodyAdded', 'bodyRemoved', 'emit',
]
// The union must be closed: an unknown name is an error.
// @ts-expect-error 'nope' is not an EventName
const _badEvent: EventName = 'nope'

const _simEvent: SimEvent = {
  type: 'contactBegin', a: 'x', b: 'y', point: v, normal: v, impulse: 1, name: 'n', ruleId: 'r',
}
const _simEventMinimal: SimEvent = { type: 'emit' }

const _opts: WorldOptions = { gravity: v, fixedTimeStep: 1 / 60, seed: 0 }
const _optsEmpty: WorldOptions = {}

const _stats: Exact<WorldStats, {
  bodyCount: number; contactCount: number; steps: number; stepTimeMs: number
}> = true

// --- World method signatures ------------------------------------------------------------------
declare const w: World
const _addBody: (d: BodyDesc) => string = w.addBody.bind(w)
const _removeBody: (id: string) => void = w.removeBody.bind(w)
const _getBody: (id: string) => BodyState | undefined = w.getBody.bind(w)
const _bodies: () => BodyState[] = w.bodies.bind(w)
const _addField: (d: FieldDesc) => string = w.addField.bind(w)
const _addJoint: (d: JointDesc) => string = w.addJoint.bind(w)
const _addRule: (d: RuleDesc) => string = w.addRule.bind(w)
const _remove: (handleId: string) => void = w.remove.bind(w)
const _step: (dt?: number) => void = w.step.bind(w)
const _on: (e: EventName, cb: (e: SimEvent) => void) => (() => void) = w.on.bind(w)
const _score: () => number = w.score.bind(w)
const _serialize: () => Scene = w.serialize.bind(w)
const _statsFn: () => WorldStats = w.stats.bind(w)

const _createWorld: (options?: WorldOptions) => World = createWorld
const _loadScene: (scene: Scene, options?: WorldOptions) => World = loadScene

// --- Scene shape (§3) -------------------------------------------------------------------------
const _scene: Scene = {
  version: 1,
  name: 'stack',
  world: { gravity: { x: 0, y: -9.81 }, fixedTimeStep: 1 / 60, seed: 0 },
  materials: { rubber: { density: 1.2, restitution: 0.85, friction: 0.5 } },
  bodies: [_body],
  fields: _fields,
  joints: _joints,
  rules: _rules,
}

export const CONFORMANCE_OK = true
