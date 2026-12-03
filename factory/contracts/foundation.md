# Contract — foundation: public types, vector math, PRNG, shapes, mass properties

The bottom of the DAG. Pure functions and type declarations only: no mutable module state, no
per-step logic. Every other contract imports from here and nothing here imports from them.

## Exports

```ts
// src/core/types.ts — a verbatim transcription of SPEC §2. Do not improve it, do not widen it.
// Vec2 ShapeDesc BodyDesc BodyState Region FieldDesc JointDesc RuleAction RuleDesc
// EventName SimEvent WorldOptions WorldStats World        (exact §2 shapes; checked by the
//                                                          api gate against api.conformance.ts)
export interface Material { density?: number; restitution?: number; friction?: number }
export type MaterialTable = Record<string, Material>
// Extension (SPEC §2 allows extra exports). The UI injects a clock; the core has none (§1.4).
export interface WorldOptions { /* §2 fields */ clock?: () => number }

// src/core/math/vec2.ts — pure, allocating; for API boundaries, not inner loops.
export function vec(x: number, y: number): Vec2
export function add(a: Vec2, b: Vec2): Vec2
export function sub(a: Vec2, b: Vec2): Vec2
export function scale(a: Vec2, s: number): Vec2
export function dot(a: Vec2, b: Vec2): number
export function cross(a: Vec2, b: Vec2): number            // a.x*b.y - a.y*b.x
export function length(a: Vec2): number
export function lengthSq(a: Vec2): number
export function normalize(a: Vec2): Vec2                   // zero vector -> {x:0,y:0}
export function perpLeft(a: Vec2): Vec2                    // (-y,  x)
export function perpRight(a: Vec2): Vec2                   // ( y, -x)

// src/core/math/rot.ts — rotation by angle in radians, CCW positive.
export function rotate(p: Vec2, angle: number): Vec2       // R(angle) * p
export function unrotate(p: Vec2, angle: number): Vec2     // R(-angle) * p
export function toWorld(local: Vec2, origin: Vec2, angle: number): Vec2
export function toLocal(world: Vec2, origin: Vec2, angle: number): Vec2
export function normalizeAngle(a: number): number          // wrapped to (-PI, PI]

// src/core/math/aabb.ts
export interface Aabb { minX: number; minY: number; maxX: number; maxY: number }
export function aabbOverlap(a: Aabb, b: Aabb): boolean     // touching counts as overlap
export function aabbContainsPoint(a: Aabb, x: number, y: number): boolean

// src/core/math/rng.ts — the only entropy in the core (§1.4). Integer ops only, so the stream
// is bit-identical on every platform. mulberry32.
export interface Rng { nextU32(): number; nextFloat(): number; state(): number; setState(s: number): void }
export function createRng(seed: number): Rng               // seed coerced with (seed >>> 0)

// src/core/shapes/shape.ts — the internal, normalised shape. One per body.
export interface Shape {
  kind: 'circle' | 'polygon'            // a §2 'box' becomes a 'polygon' here
  radius: number                        // circle radius; 0 for polygons
  vx: Float64Array; vy: Float64Array    // polygon vertices, local frame, CCW, centroid-relative
  nx: Float64Array; ny: Float64Array    // outward unit edge normals, nx[i] for edge i -> i+1
  count: number                         // vertex count; 0 for circles
  boundingRadius: number                // max |vertex| (circle: radius). Used for swept AABBs.
}
export function makeShape(desc: ShapeDesc): Shape          // throws RangeError on a bad desc
export function shapeAabb(s: Shape, cx: number, cy: number, angle: number): Aabb

// src/core/shapes/massprops.ts
export interface MassProps { area: number; cx: number; cy: number; unitInertia: number }
export function massProps(desc: ShapeDesc): MassProps      // cx,cy = centroid in desc coords;
                                                           // unitInertia = I about the centroid
                                                           // for unit density (multiply by density)
```

## Invariants

- `makeShape` is a pure function of its argument: equal descs (by value) give bit-identical
  `Shape` contents, on every call and every machine.
- Polygon vertices come out **counter-clockwise** and **centroid-relative**: `sum(area-weighted
  vertices) == 0` to within 1e-12, and `cross(v[i+1]-v[i], v[i+2]-v[i+1]) >= 0` for every i.
- `nx[i], ny[i]` is a unit vector (`|n| - 1 < 1e-12`) and points out of the polygon.
- `massProps(desc).area > 0` for every accepted desc; a polygon with < 3 or > 64 points, a
  non-convex point list, a zero/negative radius, or a non-finite number is rejected by
  `makeShape` with a `RangeError` and never reaches the simulation. The 64-vertex cap is not
  arbitrary: the solver's warm-start key packs a 6-bit feature index
  (`factory/contracts/collide.md`).
- `normalize` of the zero vector is `{x:0,y:0}` — it never produces NaN. This is relied on by
  the narrowphase for the exactly-concentric circle case.
- `createRng(s)` with the same `s` yields the same stream; `setState(r.state())` restores it
  exactly. `nextFloat()` is in [0, 1).

## Conventions

- **Units** metres, kilograms, seconds, radians. **+Y is up.** Angles are CCW-positive.
- **Polygon winding is counter-clockwise** (SPEC §2). `makeShape` reverses a clockwise point
  list rather than rejecting it, because scene JSON is untrusted input. The outward normal of
  the edge from `p` to `q` is `normalize(q.y - p.y, -(q.x - p.x))` — the *right* perpendicular.
  With CCW winding that points away from the interior; get this backwards and every contact
  normal in the engine inverts.
- **A box becomes a polygon** with vertices in this exact order, before centroid-shifting:
  `(-w/2,-h/2) (w/2,-h/2) (w/2,h/2) (-w/2,h/2)`. It keeps `kind:'box'` in its `BodyDesc`, so
  `serialize()` re-emits a box and never a 4-point polygon.
- **Polygon points are body-local offsets from the body's `position`.** They are not required to
  be centred: `makeShape` shifts them by `-centroid` and the caller (see
  `factory/contracts/bodies.md`) keeps the centroid as the body's `localC`. The shift is derived
  from the point list alone, never from the body's position, which is what makes a
  `serialize()` round-trip bit-exact.
- **Float accumulation order is part of the contract.** `massProps` sums the polygon's triangle
  fan in vertex-index order starting at vertex 0. Never reorder a sum for accuracy.
- Hot loops (narrowphase, solver) must use scalar locals (`ax`, `ay`), not `Vec2` objects. The
  allocating helpers above are for API boundaries, scene loading and tests.
- `isolatedModules` is on: no `const enum`. Use `export const X = { ... } as const`.
  `noUnusedLocals` and `noUnusedParameters` are on too.

## Ownership

- `src/core/math/**`
- `src/core/shapes/**`
- `test/core/foundation/**`

## Dependencies

None. This contract is the root of the DAG. It must import nothing — not even from elsewhere
in `src/core`.

## Out of scope

- **`src/core/types.ts` — ownership transferred to `factory/contracts/world.md`.**
  *Orchestrator amendment, 2026-12-04, after T002.* This contract originally owned the file and
  listed §2's types in its Exports. That could not work: §2's `World` interface declares
  `serialize(): Scene`, and `Scene` is owned by `world.md` — the DAG *sink* — so the file could
  not compile until the last slice, and the slice-1 implementer was forced to omit `World`
  entirely. `types.ts` now belongs to `world.md`, which appends `Scene`, `SceneState` and `World`
  to the file T002 created. The §2 type surface is one coherent block and splitting it across two
  contracts was the mistake.
- Transform caching, SIMD, or object pooling. Correctness and determinism first.
- `Scene`, `SceneState` and material *resolution*: scene types belong to
  `factory/contracts/world.md`, resolution to `factory/contracts/bodies.md`.
- Ray/shape intersection (stretch: raycast API). Hook: add `rayCast(shape, ...)` beside
  `shapeAabb`, same file, when the orchestrator asks.
- Composite shapes (stretch). Hook: `Shape` stays per-body; a composite would become a
  `Shape[]` on the body, not a new `Shape` kind.
