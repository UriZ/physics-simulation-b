# Contract — broadphase: AABBs and candidate pairs

Turns `count` bodies into a sorted list of candidate index pairs. Stateless by design (ADR-005):
it keeps nothing between steps, so there is no acceleration structure to serialise and no history
that could make two identical worlds disagree.

## Exports

```ts
// src/core/broadphase/aabbs.ts
export interface AabbArrays {
  minX: Float64Array; minY: Float64Array; maxX: Float64Array; maxY: Float64Array
  capacity: number
}
export function createAabbArrays(capacity?: number): AabbArrays
export function computeAabbs(s: BodyStore, h: number, out: AabbArrays): void

// src/core/broadphase/sap.ts
export interface PairList {
  count: number
  a: Int32Array            // body index, a[k] < b[k]
  b: Int32Array
}
export function createPairList(capacity?: number): PairList
export function findPairs(s: BodyStore, aabbs: AabbArrays, out: PairList): void

// src/core/broadphase/tuning.ts
export const BROAD = {
  margin: 0.01,            // metres of static fattening on every side
  sweepFactor: 1.0,        // fraction of v*h added to the swept extent (ADR-010)
  maxPairs: 1 << 16,
} as const
```

## Invariants

- `findPairs` output is **sorted ascending by `(a, b)`** and contains no duplicates. This
  ordering is the engine's contact order (ADR-004), so a reordering here changes simulation
  results and is a defect even if the pair *set* is right.
- The pair set is a pure function of `(aabbs, flags)`. Calling `findPairs` twice with the same
  inputs gives identical output, and no internal state survives the call.
- Every pair with overlapping fattened AABBs is reported, except pairs excluded below. False
  positives are allowed (the narrowphase rejects them); false negatives are a tunnelling bug.
- Excluded pairs, checked in this order: both static; both asleep; a body paired with itself.
  **Sensor pairs are included** — sensors need overlap detection (`factory/contracts/world.md`
  removes them from contact response, not from detection).
- `computeAabbs(s, h, out)` yields an AABB that contains the body's shape at its current
  transform *and* at the transform it would reach after `h` seconds of its current linear
  velocity, plus `BROAD.margin`. Conservative over-approximation only.
- A body whose fattened AABB spans more than `1e7` metres (an escaped or exploding body) still
  produces finite bounds; `computeAabbs` must never emit `NaN` or `Infinity`.

## Conventions

- Axis-aligned bounds are in **world space, +Y up**, so `minY < maxY` always.
- The sweep axis is **X**. Sort key is `(minX[i], i)`, so the ordering is total even when two
  bodies share an exact `minX`. Use an explicit insertion sort or a comparator-stable sort on a
  scratch `Int32Array` of indices — never `Array.prototype.sort` on objects, and never a sort
  whose tie-break is unspecified.
- Sweep then prune on Y: for each `i` in sort order, walk forward while
  `minX[j] <= maxX[i]`, reject on the Y interval, then emit `(min(i,j), max(i,j))`. Emitting in
  this order does **not** give `(a,b)` ascending, so sort the emitted pairs by the packed key
  `a * count + b` (or sort indices by `(a,b)`) before returning. The sort is part of the
  contract, not an optimisation.
- Sleeping bodies keep their AABBs computed and keep participating in pair finding, because a new
  pair with an awake body is exactly how a sleeping island gets woken.
- Rotation is handled by bounding the *rotated* shape (`shapeAabb`), not by padding with
  `boundingRadius`, except that angular motion within the step is covered by `BROAD.margin`.

## Ownership

- `src/core/broadphase/**`
- `test/core/broadphase/**`

## Dependencies

- `factory/contracts/foundation.md`
- `factory/contracts/bodies.md`

## Out of scope

- Any manifold, normal, depth or contact point: that is `factory/contracts/collide.md`.
- Persistent/incremental SAP, grids, BVH. An incremental implementation is permitted later only
  if it produces a bit-identical pair list in the same order (ADR-005 explains why the stateless
  version was chosen).
- Island construction: this module produces pairs, not connectivity
  (`factory/contracts/islands.md`).
- Collision layers and masks (MAY tier). Hook: one `Uint16Array` pair of `layer`/`mask` consulted
  inside the exclusion test above.
- One-way platforms (stretch): the filter belongs in `factory/contracts/solver.md`, not here,
  because it depends on the contact normal.
