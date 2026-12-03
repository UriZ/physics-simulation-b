# ADR-004 — Determinism: the PRNG and every named ordering

**Status**: accepted · **Author**: core-architect · **Date**: 2026-12-04 · **Task**: T001

## Context

§1.4: no `Math.random`, no `Date.now`, no iteration over unordered collections in the step path,
and the same scene plus the same number of steps must be bit-identical across runs and machines.
Our solver is Gauss-Seidel (ADR-002), so the *result* depends on the order constraints are
solved in. "Deterministic" therefore cannot be a review finding; every ordering has to be named
in advance or two implementers will pick different ones and both will be defensible.

## Decision

**The PRNG**: mulberry32 over a single `Uint32Array(1)`, seeded `(options.seed ?? 0) >>> 0`.
Integer operations only, so the stream is identical on every platform. It is the only entropy
source in the core, its state is serialised, and nothing in the committed scope actually consumes
it — it exists so that the first feature that needs randomness cannot reach for `Math.random`.

**The orderings.** Each of these is contract, enforced by the oracle, not left to taste:

| What | Order |
|---|---|
| body iteration | body-store index, ascending; index order *is* creation order |
| `bodies()` output | the same, so the §2 "stable, deterministic order" is creation order |
| broadphase pairs | ascending `(a, b)` with `a < b`, re-sorted after the sweep |
| narrowphase | pair-list order |
| contact solve | `ContactArray` index order, which inherits pair order; points `0` then `1` |
| island numbering | ascending lowest member body index |
| island members / contacts / joints | ascending index within the island |
| joint solve | joint-store index order within an island |
| field application | field-store insertion order (outer), body index (inner) |
| rule evaluation | rule-store index (outer), triggering event in contact order (inner), `then` order |
| event dispatch | queue order within a sub-step; subscribers in subscription order |
| warm-start serialisation | ascending `(ua, ub, fid)` |

**Float discipline**: sums are accumulated in the index order above and never reordered for
accuracy. `Map` and `Set` are permitted for *lookup* only — iterating one in the step path is a
defect even when it happens to work, because insertion order then leaks into the result.
No `Object.keys` over a scene's material table inside the step path.

## Alternatives rejected

- **Sorting contacts by a geometric key** (e.g. by contact point) for order-independence. More
  robust against upstream ordering bugs, but it adds a sort of 300+ contacts per step and hides
  exactly the bug it protects against.
- **Fixed-point arithmetic.** The only way to be bit-identical across *compilers*; vastly
  overkill for one JS engine on one target browser, and it would make every tolerance in the
  contracts a different kind of number.
- **`Math.fround`/Kahan summation.** Changes the values without making them more reproducible.

## Consequences

- `removeBodyAt` must preserve index order (ADR-009), because `bodies()` order is creation order
  and the round-trip depends on it.
- Any later parallelism (workers, SIMD) breaks Gauss-Seidel ordering and is therefore off the
  table without a new ADR.
- The oracle's determinism test is `Object.is` on raw doubles of two independently built worlds,
  and a second test on a `serialize()` round-trip. Both are expected to pass exactly, not within
  a tolerance.
