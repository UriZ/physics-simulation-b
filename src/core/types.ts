/**
 * SPEC.md §2 — the public type surface, transcribed verbatim. Field names, optionality and
 * order follow §2 exactly; `factory/gates/fixtures/api.conformance.ts` is the measuring
 * instrument and holds exact-shape assertions on `Vec2`, `BodyState` and `WorldStats`.
 *
 * Two extensions, both sanctioned: `Material`/`MaterialTable` (the scene material table's value
 * type, `factory/contracts/foundation.md`) and `WorldOptions.clock` (ADR-012 — the core never
 * reads a clock itself; callers outside `src/core/` inject one).
 *
 * `World` is NOT declared here yet: §2's `serialize(): Scene` needs `Scene`, which
 * `factory/contracts/world.md` puts in `src/core/world/scene-types.ts` — a file that does not
 * exist at this point in the dependency DAG and is outside T002's boundary. See the T002
 * handoff: the world task adds
 *     import type { Scene } from './world/scene-types'
 *     export interface World { ...§2 methods...; serialize(): Scene; ... }
 * to this file.
 */

import type { Scene } from './world/scene-types'

export interface Vec2 { x: number; y: number }

export type ShapeDesc =
  | { kind: 'circle';  radius: number }
  | { kind: 'box';     width: number; height: number }
  | { kind: 'polygon'; points: Vec2[] }          // convex, counter-clockwise

export interface BodyDesc {
  shape: ShapeDesc
  position: Vec2
  id?: string                 // if omitted, the world assigns one
  angle?: number              // radians, default 0
  velocity?: Vec2             // default zero
  angularVelocity?: number    // default 0
  static?: boolean            // default false; static bodies never move
  material?: string           // key into the scene's `materials` table
  density?: number            // kg/m^2, default 1; overrides the material
  restitution?: number        // 0..1, default 0.2; overrides the material
  friction?: number           // >= 0, default 0.3; overrides the material
  sensor?: boolean            // default false; sensors detect but never collide
  tags?: string[]             // used by interaction rules
}

export interface BodyState {
  id: string
  position: Vec2
  angle: number
  velocity: Vec2
  angularVelocity: number
  mass: number                // Infinity for static bodies
  inertia: number             // Infinity for static bodies
  asleep: boolean
  tags: string[]
}

export type Region =
  | { kind: 'all' }
  | { kind: 'aabb';   min: Vec2; max: Vec2 }
  | { kind: 'circle'; center: Vec2; radius: number }

export type FieldDesc =
  | { kind: 'uniform'; force: Vec2; region?: Region }                     // force per unit mass
  | { kind: 'radial';  center: Vec2; strength: number; region?: Region
      falloff?: 'none' | 'linear' | 'inverseSquare' }                     // +strength attracts
  | { kind: 'drag';    linear: number; angular?: number; region?: Region }

export type JointDesc =
  | { kind: 'distance'; a: string; b: string | null; anchorA?: Vec2; anchorB?: Vec2
      length?: number; stiffness?: number; damping?: number }             // b: null => world
      // stiffness is in Hz (oscillation frequency) and damping is a ratio where 1 is critical.
      // Omitting stiffness means a rigid joint.
  | { kind: 'revolute'; a: string; b: string | null; anchor: Vec2
      motorSpeed?: number; maxMotorTorque?: number; limits?: [number, number] }
      // motorSpeed and limits describe `a` relative to `b`, positive counter-clockwise.
      // Joint anchors are given in world coordinates as of the moment the joint is created.

export type RuleAction =
  | { do: 'destroy';       target: 'a' | 'b' }
  | { do: 'spawn';         body: BodyDesc; at?: 'contact' | 'a' | 'b' }
  | { do: 'applyImpulse';  target: 'a' | 'b'; impulse: Vec2 }
  | { do: 'setMaterial';   target: 'a' | 'b'; material: string }
  | { do: 'score';         amount: number }
  | { do: 'emit';          name: string }

export interface RuleDesc {
  id?: string
  when:
    | { event: 'contact'; a: string; b: string }    // a, b are tags
    | { event: 'sensor';  a: string; b: string }    // a is the sensor's tag
    | { event: 'interval'; everySeconds: number }
  then: RuleAction[]
}

export type EventName =
  | 'contactBegin' | 'contactEnd'
  | 'sensorEnter'  | 'sensorExit'
  | 'ruleFired'    | 'bodyAdded' | 'bodyRemoved' | 'emit'

export interface SimEvent {
  type: EventName
  a?: string                  // body id
  b?: string                  // body id
  point?: Vec2                // contact point, when applicable
  normal?: Vec2               // contact normal, a -> b
  impulse?: number            // normal impulse magnitude, for contactBegin
  name?: string               // for 'emit'
  ruleId?: string             // for 'ruleFired'
}

export interface WorldOptions {
  gravity?: Vec2              // default { x: 0, y: -9.81 }
  fixedTimeStep?: number      // seconds, default 1/60
  seed?: number               // default 0
  clock?: () => number        // extension (ADR-012); default () => 0
}

export interface WorldStats {
  bodyCount: number
  contactCount: number
  steps: number
  stepTimeMs: number          // duration of the most recent step
}

/** The value type of a scene's `materials` table (SPEC §3). Every field is optional: a body
 *  takes its own override first, then the material's field, then the §2 default. */
export interface Material { density?: number; restitution?: number; friction?: number }

export type MaterialTable = Record<string, Material>

/**
 * §2's `World`, appended by the world task rather than written with the rest of this file: it is
 * the one §2 type that cannot be declared without `Scene`, and `Scene` lives at the sink of the
 * dependency DAG (`factory/contracts/world.md`, orchestrator amendment). The import above is a
 * type-only import of a type-only module, so it adds no runtime edge and no cycle.
 */
export interface World {
  addBody(desc: BodyDesc): string
  removeBody(id: string): void
  getBody(id: string): BodyState | undefined
  bodies(): BodyState[]                       // stable, deterministic order
  addField(desc: FieldDesc): string
  addJoint(desc: JointDesc): string
  addRule(desc: RuleDesc): string
  remove(handleId: string): void              // field, joint or rule
  step(dt?: number): void                     // dt omitted => fixedTimeStep
  on(event: EventName, cb: (e: SimEvent) => void): () => void   // returns an unsubscribe fn
  score(): number
  serialize(): Scene
  stats(): WorldStats
}
