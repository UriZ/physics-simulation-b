# Contract — joints: distance (rigid and soft) and revolute (motor and limits)

Two joint kinds, one store, solved inside the solver's iteration loop. The hard part is not the
constraint algebra — it is that §2 gives anchors in **world coordinates as of the moment the
joint is created**, which means what is stored and what `serialize()` emits are different things.

## Exports

```ts
// src/core/joints/store.ts
export const JointKind = { Distance: 0, Revolute: 1 } as const

export interface JointStore {
  count: number
  kind: Int32Array
  a: Int32Array; b: Int32Array           // body indices; b = -1 means the world anchor
  id: string[]                            // §2 handle id
  lax: Float64Array; lay: Float64Array   // anchor in A's local frame (relative to A's centroid)
  lbx: Float64Array; lby: Float64Array   // anchor in B's local frame, or the world point if b=-1
  length: Float64Array                   // distance joints: rest length
  stiffness: Float64Array                // Hz; 0 means rigid
  damping: Float64Array                  // ratio; 1 is critical
  refAngle: Float64Array                 // revolute: angleA - angleB at creation
  motorSpeed: Float64Array               // revolute: rad/s of A relative to B, CCW positive
  maxMotorTorque: Float64Array           // N*m; 0 means the motor is off
  lowerLimit: Float64Array; upperLimit: Float64Array
  flags: Uint8Array                      // JointFlag
  // accumulated impulses, warm-started across sub-steps
  jAxial: Float64Array                   // distance: along the axis. revolute: point x
  jPointY: Float64Array                  // revolute: point y
  jMotor: Float64Array
  jLower: Float64Array; jUpper: Float64Array
}
export const JointFlag = { HasLimits: 1, HasMotor: 2, Soft: 4 } as const

export function createJointStore(capacity?: number): JointStore
/** Converts the §2 world-space anchors to local anchors using the bodies' CURRENT transforms.
 *  Returns the new index. Throws RangeError if a named body is absent. */
export function pushJoint(js: JointStore, s: BodyStore, desc: JointDesc, id: string): number
export function removeJointAt(js: JointStore, k: number): void          // order-preserving
export function remapBodyIndices(js: JointStore, removedIndex: number): void
export function jointToDesc(js: JointStore, s: BodyStore, k: number): SceneJoint

// src/core/joints/solve.ts
export function prepareJoints(js: JointStore, s: BodyStore, h: number): void
export function warmStartJoints(js: JointStore, s: BodyStore): void
export function solveJointVelocities(js: JointStore, s: BodyStore, h: number,
                                     list: Int32Array, from: number, count: number): void
export function solveJointPositions(js: JointStore, s: BodyStore,
                                    list: Int32Array, from: number, count: number): number
```

## Invariants

- A joint with `b === -1` constrains A to a fixed world point; the world end has infinite mass
  and is never moved.
- `pushJoint` stores local anchors only. Re-reading them through `jointToDesc` after the bodies
  have moved yields *different* world anchors — the joint follows the bodies, which is the point.
- Distance joint, rigid (`stiffness === 0`): after the position pass the anchor distance is
  within `SOLVER.linearSlop` of `length` for a converged solve. Soft
  (`stiffness > 0`): it oscillates at approximately `stiffness` Hz with the given damping ratio,
  and the oscillation decays for `damping > 0`. A rigid joint is not a soft joint with a large
  stiffness; it is a separate code path with full bias.
- `length` defaults to the distance between the two world anchors at creation time, so a
  pendulum built from two points is at rest length on step 0.
- Revolute: the anchor points of A and B coincide to within `SOLVER.linearSlop` after a
  converged solve, independent of the motor and the limits.
- Motor torque is clamped so `|jMotor| <= maxMotorTorque * h` every sub-step. With
  `maxMotorTorque === 0` the motor contributes exactly zero impulse.
- Limits: the relative angle `(angleA - angleB - refAngle)` stays within
  `[lowerLimit, upperLimit]` to within `0.01 rad` for a converged solve, and the limit impulses
  are one-sided (`jLower >= 0`, `jUpper <= 0`).
- Determinism: joints are solved in the order given by the island's `joints` list (ascending
  store index). Accumulated impulses are warm-started and are part of the serialised state.
- No joint ever produces `NaN`: a zero-length distance constraint uses the stored axis from the
  previous sub-step rather than normalising a zero vector, and two coincident revolute anchors
  are fine because the revolute constraint does not normalise anything.

## Conventions

- **Anchors in, anchors out.** §2 `JointDesc.anchorA`/`anchorB`/`anchor` are **world
  coordinates at creation time**. They are converted once, at `pushJoint`, with
  `toLocal(anchor, originOf(s, i), angle[i])` and then expressed relative to the body's
  centroid, matching `BodyStore.cx/cy`. Omitted anchors default to the body's current origin;
  for `b: null` an omitted `anchorB` defaults to A's world anchor at creation (giving
  `length 0` unless `length` is supplied).
- **What `serialize()` emits.** `jointToDesc` emits the §2 desc with `anchorA`/`anchorB`/`anchor`
  recomputed from the current transforms — correct for a human reading the file — **plus** the
  extension fields `localA`, `localB` and `refAngle` (see `SceneJoint` in
  `factory/contracts/world.md`). `loadScene` prefers the extension fields when present, because
  the world → local → world float round-trip is not bit-exact and §3 demands exactness. A
  hand-authored scene has no extension fields and takes the world-anchor path.
- `motorSpeed` and `limits` describe **A relative to B**, positive counter-clockwise (§2).
  Sign errors here are invisible until a motor runs the wrong way, so state the sign in a test.
- `stiffness` is in **Hz** and `damping` is a ratio where 1 is critical (§2). Use exactly this
  soft-constraint conversion, computed once per joint in `prepareJoints` at the fixed sub-step
  `h`, so nobody invents a second one:
  `omega = 2*PI*stiffness`, `a1 = 2*damping + h*omega`, `a2 = h*omega*a1`, `a3 = 1/(1 + a2)`,
  `biasRate = omega/a1`, `massScale = a2*a3`, `impulseScale = a3`. The per-iteration impulse is
  `-massScale * effMass * (cDot + biasRate * c) - impulseScale * jAxial`, where `c` is the
  constraint error in metres. `damping` defaults to 0 and `stiffness` omitted means rigid.
- Body index remapping: after `removeBodyAt(i)` the world calls `remapBodyIndices(js, i)`, which
  decrements every stored index above `i` and deletes joints that referenced `i`. Deleting a
  joint fires no event (§2 has no `jointRemoved`).

## Ownership

- `src/core/joints/**`
- `test/core/joints/**`

## Dependencies

- `factory/contracts/foundation.md`
- `factory/contracts/bodies.md`

## Out of scope

- The mouse drag constraint: the UI builds it from a `revolute`-style joint through the §2 API,
  so no new joint kind is needed (`ui-dev`'s brief, not this contract).
- Weld, prismatic, pulley, gear, rope joints and breakable joints (MAY tier, declined by
  ADR-001).
- Island assignment of joints (`factory/contracts/islands.md`) and the iteration loop that calls
  `solveJointVelocities` (`factory/contracts/solver.md`).
