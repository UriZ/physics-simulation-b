# ADR-009 — Storage layout: struct-of-arrays, order-preserving removal

**Status**: accepted · **Author**: core-architect · **Date**: 2026-12-04 · **Task**: T001

## Context

§5 MUST requires 60 fps with 200 interacting dynamic bodies, and `08-stress-300` runs 300.
§1.4 bans iteration over unordered collections in the step path. ADR-001 and the core-architect
role both push towards flat, index-addressed arrays. The remaining real decision is what
*removal* does, because that is where layout and determinism meet.

## Decision

**Struct-of-arrays in `Float64Array`/`Int32Array`/`Uint8Array`, index-addressed, grown by
doubling.** One array per attribute (`cx`, `cy`, `angle`, `vx`, …) rather than an array of body
objects. Reference-typed per-body data (`Shape`, `BodyDesc`, `tags`, `id`) sits in plain parallel
arrays at the same index. `byId: Map<string, number>` exists for lookup and is never iterated.

**Removal is an order-preserving splice.** `removeBodyAt(i)` shifts every array's tail down by
one and rebuilds `byId`. Swap-with-last is explicitly forbidden.

Consequences of that, which every implementer must honour: body indices are stable only until a
*lower* index is removed, so nothing may cache an index across a removal. Joints hold indices
and are remapped (`remapBodyIndices`); the warm-start cache and the touching sets are keyed by
uid, not index, so they need no remapping.

## Alternatives rejected

- **Swap-with-last removal**, the usual choice, O(1) instead of O(n). Rejected because it
  reorders the body array, and index order is `bodies()` order is `serialize()` order
  (ADR-004). After a swap-remove, a round-tripped world would load its bodies in a different
  order than the world it came from, solve its contacts in a different order, and diverge. The
  O(n) shift happens on body removal only — a rule destroying a domino, a user pressing delete —
  never per step.
- **Free list with slot reuse.** Keeps indices stable and deterministic, but a reused slot puts
  a newly created body in the middle of the iteration order, so creation order and index order
  diverge and the round-trip argument above collapses.
- **Array of body objects.** Far more pleasant to write and the layout the UI would prefer.
  Rejected on the 300-body budget and on determinism hygiene: an object graph invites
  `Object.entries` iteration in exactly the places §1.4 forbids it.
- **Tombstones with periodic compaction.** Deterministic only if compaction is deterministic,
  and it introduces a second, rarer code path for index invalidation — the worst kind of bug to
  find later.

## Consequences

- `BodyState` is a projection built on demand, so `bodies()` allocates one object per body per
  call. That is the UI's cost, not the step path's; the step path never touches `BodyState`.
- Growth by doubling means every typed array can be reallocated on `addBody`. No module may
  hold a reference to a typed array across an `addBody` — always read `store.cx` fresh.
- The oracle gets a cheap, strong test: after any sequence of adds and removes,
  `uid[i] < uid[i+1]` for every i.
