# Contract — fields: uniform, radial and drag, each restrictable to a region

Small, self-contained, and the only module that writes to the body force accumulators besides
gravity. One pass per sub-step, before the solver.

## Exports

```ts
// src/core/fields/store.ts
export interface FieldStore {
  count: number
  id: string[]                  // §2 handle id
  desc: FieldDesc[]             // the desc as supplied; serialize re-emits it verbatim
}
export function createFieldStore(): FieldStore
export function pushField(fs: FieldStore, desc: FieldDesc, id: string): number
export function removeFieldAt(fs: FieldStore, k: number): void   // order-preserving

// src/core/fields/apply.ts
/** Applies every field to every eligible body, in field insertion order, then body index
 *  order. Writes velocities directly (fields are accelerations, not forces — see Conventions). */
export function applyFields(fs: FieldStore, s: BodyStore, h: number): void

// src/core/fields/region.ts
export function regionContains(region: Region | undefined, x: number, y: number): boolean

// src/core/fields/tuning.ts
export const FIELD = {
  minRadius: 1e-3,        // metres; radial falloff distance floor, stops a 1/0 at the centre
  maxDragFactor: 1.0,     // drag can remove at most all of the velocity in one sub-step
} as const
```

## Invariants

- `regionContains(undefined, x, y)` is `true`: an omitted region means the whole world, as does
  `{kind:'all'}`.
- A field is applied to a body iff the body is dynamic, awake, and `regionContains(region, ...)`
  holds for the body's **centre of mass**. Static and sleeping bodies are never affected.
- Fields never wake a sleeping body (`factory/contracts/islands.md` states why).
- `applyFields` never produces a non-finite velocity. Specifically: a radial field at exactly
  its own centre uses `FIELD.minRadius`, and a drag field with a huge `linear` is clamped so the
  velocity reaches zero rather than reversing.
- Applying the same `FieldStore` to the same `BodyStore` twice gives bit-identical results; the
  iteration order (field insertion order outer, body index inner) is fixed and is part of the
  contract because float addition is not associative.
- A sensor body *is* affected by fields — a sensor is excluded from contact response only.

## Conventions

- **`uniform.force` is a force per unit mass** (§2), i.e. an acceleration in m/s². Apply it as
  `vx += force.x * h`, with no mass term. This is deliberate: a uniform field is a second
  gravity, and multiplying by mass then by `invMass` would be both slower and, for a static
  body, `Infinity * 0 = NaN`.
- **`radial.strength > 0` attracts** (§2) — the acceleration points from the body towards
  `center`. Magnitude by `falloff`, with `r = max(distance, FIELD.minRadius)`:
  - `'none'` (the default when `falloff` is omitted) → `strength`
  - `'linear'` → `strength / r`
  - `'inverseSquare'` → `strength / (r * r)`
  Scene `06-attractor.json` uses `inverseSquare`; the orbit period it produces is the check that
  the sign and the falloff are both right.
- **`drag` is a linear damping rate in 1/s**, not a force: `vx *= 1 - min(linear * h,
  FIELD.maxDragFactor)` and `w *= 1 - min((angular ?? 0) * h, FIELD.maxDragFactor)`. Multiplying
  rather than subtracting means drag cannot push a body backwards at a large `linear * h`.
  A negative `linear` is clamped to 0 rather than becoming an accelerator.
- **Gravity is not a field.** `WorldOptions.gravity` is applied by
  `integrateVelocities` (`factory/contracts/bodies.md`); the default `{0, -9.81}` must not appear
  in the field store, or a `serialize()` round-trip would gain a spurious field entry and then
  double gravity.
- Region tests use the centre of mass, not the AABB, so a large body is either fully in or fully
  out. This is the cheap and predictable choice; partial-overlap weighting is out of scope.
- `pushField` stores the desc by reference-free copy (structured clone by hand, no `JSON.parse`
  of a stringify in the step path) so a caller mutating its desc afterwards cannot change the
  simulation.

## Ownership

- `src/core/fields/**`
- `test/core/fields/**`

## Dependencies

- `factory/contracts/foundation.md`
- `factory/contracts/bodies.md`

## Out of scope

- Gravity (`factory/contracts/bodies.md`) and handle-id allocation
  (`factory/contracts/world.md`).
- Buoyancy / fluid regions (stretch, ADR-001). Hook: a fourth `FieldDesc` kind
  `{kind:'buoyancy', surfaceY, density, drag, region?}` handled in the same `applyFields` switch;
  it needs submerged-area integration, which is why it is not in the committed scope.
- Explosion fields and wind noise (MAY tier). An explosion is a one-shot radial field; if it
  lands, it lands as a field kind here, not as a new system.
