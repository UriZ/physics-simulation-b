# Contract — world: the §2 façade, the step pipeline, events, serialisation

The only module that knows about all the others. It owns the §2 public surface, the fixed-step
pipeline order, id allocation, the event bus and `serialize`/`loadScene`. Everything numeric
lives elsewhere; what lives here is **order**, and order is what determinism is made of.

## Exports

```ts
// src/core/index.ts — the §2 surface and nothing surprising. Checked by the api gate.
export type { Vec2, ShapeDesc, BodyDesc, BodyState, Region, FieldDesc, JointDesc, RuleAction,
  RuleDesc, EventName, SimEvent, WorldOptions, WorldStats, World, Material, MaterialTable } from './types'
export type { Scene, SceneWorld, SceneJoint, SceneState } from './world/scene-types'
export function createWorld(options?: WorldOptions): World
export function loadScene(scene: Scene, options?: WorldOptions): World

// src/core/world/scene-types.ts — SPEC §3 plus the extension that makes the round-trip exact.
export interface SceneWorld { gravity?: Vec2; fixedTimeStep?: number; seed?: number }
export type SceneJoint = JointDesc & { id?: string; localA?: Vec2; localB?: Vec2; refAngle?: number }
export interface Scene {
  version: 1; name?: string; world?: SceneWorld; materials?: MaterialTable
  bodies?: BodyDesc[]; fields?: FieldDesc[]; joints?: SceneJoint[]; rules?: RuleDesc[]
  state?: SceneState          // absent in hand-authored scenes; always present from serialize()
}
export interface BodyRuntimeState { uid: number; cx: number; cy: number; angle: number
  vx: number; vy: number; w: number; asleep: boolean; sleepTimer: number
  density: number; restitution: number; friction: number }   // last three: setMaterial may change them
export interface JointRuntimeState { jAxial: number; jPointY: number; jMotor: number; jLower: number; jUpper: number }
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

// src/core/events/bus.ts
export interface EventBus {          // flush() dispatches in queue order, then clears
  on(event: EventName, cb: (e: SimEvent) => void): () => void   // returns an idempotent unsub
  queue(e: SimEvent): void; flush(): void; clear(): void
}
export function createEventBus(): EventBus

// src/core/world/world.ts
export function createWorldImpl(options?: WorldOptions): WorldInternal
export interface WorldInternal extends World {
  diagnostics(): string[]       // extension: unresolved materials, duplicate ids, dropped time
}
```

## Invariants

- `bodies()` returns one `BodyState` per live body in **body-store index order**, which is
  creation order, which is `serialize()` order, which is `loadScene()` insertion order. The
  cycle closes; that is what makes the §3 round-trip bit-exact.
- `step()` with no argument runs **exactly one** fixed sub-step. `step(dt)` runs
  `floor((accumulator + dt) / h)` sub-steps, capped at 8, remainder kept in `accumulator`;
  dropped time is recorded in `diagnostics()`. `dt <= 0` or non-finite runs zero sub-steps and
  leaves the accumulator untouched (ADR-003).
- `stats().steps` counts fixed sub-steps, not `step()` calls. `stats().stepTimeMs` comes from
  the injected `options.clock`, is `0` when none is injected, and never influences state
  (§1.4 bans a real clock in the core).
- A `serialize()` → `loadScene()` round-trip gives a world whose `bodies()`, `score()` and
  subsequent stepping are **bit-identical** to the original's. That requires every mutable
  number in `SceneState`: COM, velocities, sleep flags and timers, warm-start impulses, joint
  impulses, joint local anchors, rule timers, the contact and sensor touching sets, the PRNG
  state, the accumulator, the step count and all five id counters.
- Event callbacks run only inside `flush()`, never mid-solve. A callback that mutates the world
  takes effect in the next sub-step; a callback that throws is caught, recorded in
  `diagnostics()`, and the remaining callbacks still run (§7.3 — nothing escapes `step()`).
- `addBody` assigns the id, returns it and queues `bodyAdded`. `removeBody` and `remove` are
  silent no-ops for an unknown id; `remove(handleId)` searches field, then joint, then rule.

## Conventions

- **The fixed sub-step pipeline, in this exact order.** This is contract, not implementation
  detail, because any reordering changes results:
  1. `clearForces`  2. `integrateVelocities(gravity, h)` (awake dynamic only)  3. `applyFields(h)`
  4. `computeAabbs(h)`, `findPairs`
  5. narrowphase over the pair list **in order** → manifolds, partitioned into **sensor**
     manifolds (either body has `BodyFlag.Sensor`) and **contact** manifolds; drop a contact
     pair in which neither body is awake-and-dynamic
  6. wake pass: a contact manifold with exactly one sleeping side wakes that side
  7. `buildIslands` over the contact and joint endpoints
  8. `prepareContacts`, `prepareJoints`, `warmStartContacts`, `warmStartJoints`
  9. `SOLVER.velocityIterations` × (joint velocities, then contact velocities) per island
  10. `integratePositions(h)`  11. `SOLVER.positionIterations` × (joint, then contact positions)
  12. `storeImpulses`, `pruneWarmStartCache`  13. `updateSleep(h)`
  14. diff the touching and sensing sets against the previous sub-step → queue `contactBegin` /
      `contactEnd` / `sensorEnter` / `sensorExit` in contact-array order. A contact pair counts
      as **touching** only when `sep <= 0` on some point or its normal impulse is non-zero —
      a speculative contact (ADR-010) is not a touch and must not fire `contactBegin` early
  15. `evaluateContactRules`, then `evaluateIntervalRules`
  16. apply the destroy/spawn queue in order → `bodyRemoved` / `bodyAdded`  17. `steps++`, `flush()`
- **Sensors are excluded at step 5 and nowhere else.** They are broadphased and narrowphased,
  never islanded, never solved — including when the other body is not a sensor. A sensor
  manifold reaching the solver is a defect here, not there.
- **`SimEvent.normal` points from `a` to `b`**, and `SimEvent.a` is the body at the manifold's
  lower index, matching `factory/contracts/collide.md`. `impulse` is the summed normal impulse
  magnitude over the manifold's points and appears only on `contactBegin`.
- **Id allocation** (ADR-008): bodies `b0, b1, …`; fields `f<n>`, joints `j<n>`, rules `r<n>`.
  A supplied id is used verbatim unless taken, in which case `#2`, `#3`, … is appended, the
  actual id is returned and the collision goes into `diagnostics()`. Counters are monotonic,
  never reused, and serialised.
- **`serialize()` emits §3 for authoring fidelity plus `state` for exactness.** Body entries
  re-emit the original `BodyDesc` (a box stays a box) with `position` set to the current origin;
  `state.bodies[i]` carries the exact doubles, which `loadScene` prefers when present.
- `loadScene` never throws on bad input: a wrong `version`, a non-array `bodies` or an
  unparseable desc means skip that entry, record it in `diagnostics()`, load the rest (§7.3).
- `WorldOptions` defaults exactly: `gravity {x:0, y:-9.81}`, `fixedTimeStep 1/60`, `seed 0`.

## Ownership

- `src/core/types.ts`
- `src/core/index.ts`
- `src/core/world/**`
- `src/core/events/**`
- `test/core/world/**`

### Orchestrator amendment, 2026-12-04 (after T002)

`src/core/types.ts` is now owned here, not by `foundation.md`. T002 created it with every §2
type except `World`, which it could not declare because `serialize(): Scene` needs `Scene` from
this contract. The implementer of this contract must **append** to the existing file:

```ts
import type { Scene } from './world/scene-types'
// then the §2 World interface, verbatim, with serialize(): Scene
```

Do not rewrite the file and do not duplicate `Scene` — `factory/gates/fixtures/api.conformance.ts`
imports both `Scene` and `World` from `src/core/index`, so both must be re-exported there.

### Orchestrator amendment 2, 2026-12-04 — sub-stepping (T021)

A sub-step is now internally **`n` micro-steps**, where `n` is derived per step by
`src/core/world/substep.ts` from the fastest awake body against the smallest relevant extent
(`TUNING.tunnelSafeFraction = 0.25`, `maxMicroSteps = 16`). This was needed for §4's
anti-tunnelling SHOULD: speculative contacts alone covered only 0.04 m of approach, which is
2.4 m/s of per-sub-step travel.

Two corrections to the text above:

- The invariant *"`step()` with no argument runs exactly one fixed sub-step"* remains true of
  everything observable — `stats().steps`, `state.steps`, one `flush()` per `step()` — but a
  sub-step is no longer atomic internally.
- The Conventions pipeline list should be read as **"the order below is one *micro*-step"**.

`n` is a pure function of world state (§1.4), and the §3 round-trip stays bit-exact: all 11
`runtime-probe` checks pass. Cost measured at +10% solver time at 200 and 300 bodies.

## Dependencies

Every other contract. In DAG terms this is the single sink:
`factory/contracts/foundation.md`, `factory/contracts/bodies.md`,
`factory/contracts/broadphase.md`, `factory/contracts/collide.md`,
`factory/contracts/islands.md`, `factory/contracts/joints.md`,
`factory/contracts/solver.md`, `factory/contracts/fields.md`, `factory/contracts/rules.md`.

## Out of scope

- Any numeric physics. A constant here other than the §2 defaults and the sub-step cap is in the
  wrong file.
- Rendering, the `window.__sim` hook, the scene *files* (`ui-dev`, `scene-author`).
- Time scaling (stretch). Hook: scale `dt` on entry to `step()`; `h` stays fixed, so time
  scaling is an accumulator trick and never a variable sub-step.
- Undo/redo and rewind: the UI snapshots with `serialize()`; the core keeps no history.
