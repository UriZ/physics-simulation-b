# ADR-005 — Broadphase: stateless sort-and-sweep on X

**Status**: accepted · **Author**: core-architect · **Date**: 2026-12-04 · **Task**: T001

## Context

§4 MUST requires a broadphase, algorithm our choice. §5 MUST requires 60 fps with 200 dynamic
bodies, and `08-stress-300.json` pours 300 bodies into a container. The constraint that actually
decides this is §1.4 plus §3: whatever structure we use must either be stateless or be part of
the serialised state, because `serialize()` → `loadScene()` must step identically afterwards.

## Decision

**Rebuild-every-step sort-and-sweep on the X axis.** Each sub-step: compute fattened swept AABBs
for all bodies, sort body indices by `(minX, index)`, sweep forward emitting pairs whose X
intervals overlap and whose Y intervals also overlap, then sort the emitted pairs ascending by
`(a, b)`. Nothing survives the call.

Exclusions, in order: both static, both asleep, self-pairs. Sensor pairs are kept — sensors need
detection and are excluded from *response* later (see `factory/contracts/world.md`).

## Alternatives rejected

- **Uniform grid / spatial hash.** Fastest to write and genuinely good for the stress scene, but
  it needs a cell size tuned to body size (the scenes mix 0.3 m circles with 30 m ground planes)
  and the natural implementation iterates a hash map of cells, which is an ordering hazard
  (ADR-004). Deterministic variants exist; none is simpler than a sort.
- **Incremental / persistent SAP** (Box2D's old `b2BroadPhase`). Near-O(n) per step by keeping
  the sorted axis between frames. Rejected because the kept order is history-dependent: a world
  loaded from `serialize()` would have a freshly sorted axis and could emit pairs in a different
  order than the world it was saved from, which ADR-004 makes a correctness bug, not a perf
  detail. Permitted later only if it provably emits the identical sorted pair list.
- **Dynamic AABB tree (BVH).** The right answer at 10,000 bodies and the wrong answer here: tree
  shape depends on insertion history, so it is state, and it would have to be serialised or
  rebuilt — at which point a sort is cheaper.

## Consequences

- O(n log n) per sub-step plus the sweep. At 300 bodies that is a few thousand comparisons, far
  below the budget; the solver dominates. Measured numbers belong in the `physics-dev` handoff.
- The pair list is a pure function of the AABBs, so the invariant-engineer can test the
  broadphase against a brute-force O(n²) reference and demand set *and* order equality.
- Anti-tunnelling leans on this: the AABB is swept by `v * h` before fattening (ADR-010).
- Collision layers/masks (MAY tier) land as one extra test in the exclusion list.
