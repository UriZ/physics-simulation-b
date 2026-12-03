# Contract — bodies: storage, identity, material resolution, integration

The body store is the one piece of mutable state every other system reads. It is a struct-of-
arrays (ADR-009), index-addressed, and its index order **is** the deterministic iteration order
the rest of the engine relies on (ADR-004).

## Exports

```ts
// src/core/bodies/store.ts
export const BodyFlag = { Static: 1, Sensor: 2, Asleep: 4, NeverSleep: 8 } as const

export interface BodyStore {
  count: number
  capacity: number
  uid: Int32Array                  // monotonic creation ordinal, never reused
  id: string[]                     // §2 body id, unique within the world
  cx: Float64Array; cy: Float64Array        // world position of the centre of mass
  angle: Float64Array
  vx: Float64Array; vy: Float64Array        // linear velocity of the centre of mass
  w: Float64Array                           // angular velocity, CCW positive
  fx: Float64Array; fy: Float64Array        // force accumulator, cleared every sub-step
  torque: Float64Array
  mass: Float64Array; inertia: Float64Array            // Infinity for static bodies
  invMass: Float64Array; invInertia: Float64Array      // 0 for static bodies
  localCx: Float64Array; localCy: Float64Array         // centroid in the body's local frame
  density: Float64Array; restitution: Float64Array; friction: Float64Array
  flags: Uint8Array
  sleepTimer: Float64Array         // seconds spent below the sleep thresholds
  shape: Shape[]
  desc: BodyDesc[]                 // the desc as supplied, for serialize fidelity
  tags: string[][]
  byId: Map<string, number>        // lookup only — never iterated
}

export function createBodyStore(capacity?: number): BodyStore   // default 256, grows by doubling
export function pushBody(s: BodyStore, desc: BodyDesc, id: string, uid: number,
                         mat: ResolvedMaterial): number         // returns the new index
export function removeBodyAt(s: BodyStore, i: number): void     // order-preserving, see Invariants
export function indexOf(s: BodyStore, id: string): number       // -1 when absent
export function isStatic(s: BodyStore, i: number): boolean
export function isSensor(s: BodyStore, i: number): boolean
export function isAsleep(s: BodyStore, i: number): boolean

// src/core/bodies/state.ts
export function readBodyState(s: BodyStore, i: number): BodyState   // §2 projection
export function originOf(s: BodyStore, i: number): Vec2             // c - R(angle)*localC
export function setOrigin(s: BodyStore, i: number, p: Vec2): void   // c = p + R(angle)*localC

// src/core/bodies/material.ts
export interface ResolvedMaterial { density: number; restitution: number; friction: number
                                    missing: string | null }
export function resolveMaterial(desc: BodyDesc, table: MaterialTable | undefined): ResolvedMaterial
export function recomputeMass(s: BodyStore, i: number): void   // from shape + density + static flag

// src/core/bodies/integrate.ts
export function integrateVelocities(s: BodyStore, gravity: Vec2, h: number): void
export function integratePositions(s: BodyStore, h: number): void
export function clearForces(s: BodyStore): void
export function applyImpulseAt(s: BodyStore, i: number, ix: number, iy: number,
                               px: number, py: number): void   // p = world point of application
```

## Invariants

- `pushBody` appends: the new body's index is `count - 1`, and for every surviving body
  `uid[i] < uid[i+1]`. **Index order is creation order, always, in every world** — including one
  produced by `loadScene`. `removeBodyAt` therefore shifts the tail down by one (an order-
  preserving splice) and rebuilds `byId`; swap-with-last is forbidden because it would reorder
  `bodies()` and break the §3 round-trip.
- Index-held references elsewhere (contacts, warm-start cache, joints, islands) are invalid after
  any `removeBodyAt`. The world must rebuild or remap them in the same sub-step; nothing may
  cache a body index across a removal.
- For a static body: `mass === Infinity`, `inertia === Infinity`, `invMass === 0`,
  `invInertia === 0`, and `integrateVelocities`/`integratePositions` leave it untouched.
- For a dynamic body: `mass > 0 && Number.isFinite(mass)`, `invMass === 1/mass` and
  `inertia > 0`. `mass` is authoritative for reporting, `invMass` for the step path.
- `readBodyState(s, i).position` equals `originOf(s, i)`; for circles and boxes
  (`localC === (0,0)`) it is bit-identical to `cx, cy`.
- `integrateVelocities` applies gravity as an acceleration: `vx += gx*h`, never `fx/mass*h`
  for gravity, so a heavy and a light body fall identically.
- After `clearForces`, every `fx`, `fy`, `torque` is exactly `0`.
- `applyImpulseAt` on a static or sleeping body is a no-op on the *static* body and must not
  produce `NaN`; waking is the caller's job (`factory/contracts/islands.md`).

## Conventions

- **`Infinity` mass vs zero inverse mass.** The §2 surface reports `Infinity`; the step path must
  only ever use `invMass`/`invInertia`, which are `0`. Never write `mass * x` in the step path:
  with a static body that is `Infinity * 0 === NaN`, and one `NaN` poisons the whole world in a
  single step. There is no exception to this rule.
- **Material resolution order**, per field, first match wins:
  1. the per-body override (`desc.density`, `desc.restitution`, `desc.friction`),
  2. the named material's field, if `desc.material` names an entry in the table,
  3. the §2 default: `density 1`, `restitution 0.2`, `friction 0.3`.
  Resolution is per field, so a body may take `friction` from its material and `restitution`
  from its own override.
- **A missing material never throws and never logs.** Scene JSON is untrusted and §7.3 forbids
  console noise. `resolveMaterial` returns the defaults and sets `missing` to the unresolved
  name; the world collects those into `diagnostics()` (`factory/contracts/world.md`).
  `desc.material` is preserved verbatim so `serialize()` round-trips the author's intent.
- **Density is per-area** (kg/m², §2): `mass = density * area`, `inertia = density * unitInertia`
  about the centre of mass. `static: true` overrides both to `Infinity` whatever the density is.
- **The body's `position` is its origin, not its centre of mass.** Authoritative state is the COM
  (`cx, cy`); the origin is derived. They differ only for a polygon whose point list is not
  centred on its own centroid.
- **Sensors are ordinary bodies here.** `BodyFlag.Sensor` is set and nothing else changes: they
  have mass, they integrate, they fall. Exclusion from contact response happens in the pipeline
  (`factory/contracts/world.md`), not in this module.
- `sleepTimer` and `BodyFlag.Asleep` are *stored* here and *decided* in
  `factory/contracts/islands.md`. This module never sets or clears `Asleep` on its own.

## Ownership

- `src/core/bodies/**`
- `test/core/bodies/**`

## Dependencies

- `factory/contracts/foundation.md`

## Out of scope

- Broadphase AABBs (`factory/contracts/broadphase.md`) — this store holds no AABB arrays.
- Sleep policy, island membership, waking rules (`factory/contracts/islands.md`).
- Id *allocation* and uid assignment: the world allocates and passes them in (ADR-008).
- Composite bodies (stretch). Hook: `shape: Shape[]` per index plus a per-shape local transform;
  the rest of this contract is unchanged because mass properties already sum.
