# Contract — collide: narrowphase and contact manifolds

Pure geometry. Given two shapes and two transforms, produce a manifold. This module reads no
body state beyond what it is handed and mutates nothing, so every function in it is directly
unit-testable by the invariant-engineer without a world.

## Exports

```ts
// src/core/collide/manifold.ts
export interface Manifold {
  a: number                 // body index of A; the caller guarantees a < b
  b: number
  nx: number; ny: number    // unit contact normal, pointing FROM A TOWARDS B
  count: number             // 0, 1 or 2
  px: Float64Array          // length 2: world contact points
  py: Float64Array
  sep: Float64Array         // length 2: signed separation along the normal, see Conventions
  fid: Int32Array           // length 2: feature id, for warm-start matching
}
export function createManifold(): Manifold
export function resetManifold(m: Manifold): void     // count = 0, leaves buffers allocated

// src/core/collide/narrowphase.ts
export function collideCircleCircle(sa: Shape, ax: number, ay: number,
                                    sb: Shape, bx: number, by: number, m: Manifold): boolean
export function collidePolygonCircle(sa: Shape, ax: number, ay: number, aang: number,
                                     sb: Shape, bx: number, by: number, m: Manifold): boolean
export function collideCirclePolygon(sa: Shape, ax: number, ay: number,
                                     sb: Shape, bx: number, by: number, bang: number,
                                     m: Manifold): boolean
export function collidePolygonPolygon(sa: Shape, ax: number, ay: number, aang: number,
                                      sb: Shape, bx: number, by: number, bang: number,
                                      m: Manifold): boolean
/** Dispatches on shape kind, fills m.a/m.b, and returns false when further apart than
 *  COLLIDE.speculativeMargin. Positions are the bodies' centres of mass. */
export function collidePair(s: BodyStore, ia: number, ib: number, m: Manifold): boolean

// src/core/collide/tuning.ts
export const COLLIDE = {
  speculativeMargin: 0.04,   // metres; manifolds are produced up to this separation (ADR-010)
  linearSlop: 0.005,         // metres of allowed overlap; shared with the solver
  polygonRadius: 0.0,        // no shape skin
} as const
```

## Invariants

- **`(nx, ny)` is a unit vector pointing from A to B** — the direction that would push B away
  from A. `|n| - 1 < 1e-9`. This is the direction §2 `SimEvent.normal` reports (`a -> b`), so no
  flip happens anywhere downstream.
- `count === 1` for circle–circle and circle–polygon, and `1` or `2` for polygon–polygon
  (vertex–face or face–face). Never more than 2, never 0 with a `true` return.
- `sep[k] <= COLLIDE.speculativeMargin` for every returned point, and the function returns
  `false` when every candidate separation exceeds the margin.
- `collidePair(s, ia, ib, m)` and `collidePair(s, ib, ia, m)` describe the same geometry: the
  normal flips sign and the roles swap. The caller always passes `ia < ib`, so the stored
  manifold is canonical.
- Determinism: the manifold is a pure function of the shapes and the six transform numbers.
  No tolerance may depend on iteration count, time, or previous frames.
- `fid[k]` is stable across steps for a persisting feature pair and distinct for the two points
  of a 2-point manifold. Exact packing, required because the solver's warm-start key depends on
  the bound: `fid = (refIsB ? 1 << 12 : 0) | ((refFeature & 63) << 6) | (incidentFeature & 63)`,
  so `0 <= fid < 2**13`. Build it from feature indices only — never from a counter, a hash of
  floats, or array order.
- No function here allocates on a hot path: all output goes into the caller's `Manifold`.
- Degenerate inputs produce `false`, never `NaN`: exactly concentric circles, a contact point
  exactly on a vertex, a zero-length edge normal (rejected at `makeShape` time).

## Conventions

- **Separation is signed, negative when overlapping.** `sep[k] < 0` means the shapes interpenetrate
  by `-sep[k]` metres; `sep[k] > 0` means they are apart and the contact is *speculative*
  (ADR-010). "Penetration depth", when it appears in debug output or a defect report, means
  `-sep[k]`. The engine stores separation and only separation; there is no second field with the
  opposite sign anywhere, because that is how two modules end up disagreeing about the sign.
- Contact points are in **world space** and lie on the surface of A, mid-way along the normal
  between the two surfaces. Both points of a 2-point manifold share one normal.
- Polygon–polygon uses SAT over both bodies' edge normals, picks the reference face by greatest
  separation (biased towards keeping A's face when the two are within `0.1 * linearSlop`, to stop
  the reference face flapping between frames and destroying warm starting), then clips the
  incident edge against the reference face's side planes.
- Circle–polygon returns the polygon's outward normal for a face region and the
  vertex-to-centre direction for a vertex region, then orients it A→B.
- `collidePair` takes centre-of-mass positions, which is what `BodyStore.cx/cy` holds. The
  shape's vertices are already centroid-relative (`factory/contracts/foundation.md`), so no
  origin correction is needed here.

## Ownership

- `src/core/collide/**`
- `test/core/collide/**`

## Dependencies

- `factory/contracts/foundation.md`
- `factory/contracts/bodies.md`

## Out of scope

- Deciding *which* pairs to test (`factory/contracts/broadphase.md`) and what to do with a
  manifold (`factory/contracts/solver.md`).
- Sensor semantics: a sensor manifold is geometrically identical to any other; the pipeline
  routes it (`factory/contracts/world.md`).
- Warm-start storage and impulse values: the `Manifold` carries no impulses, only geometry.
- Raycast (MAY tier). Hook: `src/core/collide/raycast.ts`, same manifold-free style.
- Time-of-impact / conservative advancement. ADR-010 chose speculative contacts instead.
