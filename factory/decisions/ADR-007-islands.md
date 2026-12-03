# ADR-007 — Island construction

**Status**: accepted · **Author**: core-architect · **Date**: 2026-12-04 · **Task**: T001

## Context

§4 SHOULD lists island-based solving, and ADR-001 commits to it. Two independent needs: the
Gauss-Seidel solver converges better on small coupled groups than on one undifferentiated list,
and sleeping is only sound at island granularity (ADR-006).

## Decision

**Rebuilt every sub-step by union-find over dynamic bodies.**

- Edges are non-sensor contacts and joints. Both endpoints must be dynamic to union; a static
  body is never a member and never links two islands.
- Islands are numbered by **ascending lowest member body index**; members, contacts and joints
  are listed ascending within an island (ADR-004).
- Each island carries its body, contact and joint index ranges; the solver iterates islands in
  order and solves each island's constraints in the island's order.
- Union-find with path compression and union-by-index (lower index becomes the root) — not
  union-by-rank, because the root choice must not depend on traversal history.

## Alternatives rejected

- **Persistent islands maintained incrementally** across steps. Standard in mature engines and
  strictly more state: it would have to be serialised and would make the round-trip depend on
  the *history* of how an island formed, not just its current shape. At 300 bodies the rebuild
  is a few thousand array operations.
- **No islands, one global constraint list.** Permitted by the SPEC (islands are a SHOULD) and
  it loses per-island sleeping, which ADR-006 needs. Also measurably worse convergence on the
  ten-box stack, because the solver spends iterations on bodies that are already settled.
- **Static bodies as island members.** Would merge every body resting on the same ground plane
  into one giant island that can never sleep until the last body stops. Excluding them is not
  an optimisation, it is the difference between sleeping working and not.

## Consequences

- A body's island id is valid only within the sub-step that built it; nothing may cache it.
- Island counts are a useful debug number: `physics-dev` should expose them through
  `diagnostics()` or the stats path for the §5 overlay.
- The oracle can assert the partition directly (every dynamic body in exactly one island, every
  contact listed once, numbering monotone in lowest member index) without touching the solver.
