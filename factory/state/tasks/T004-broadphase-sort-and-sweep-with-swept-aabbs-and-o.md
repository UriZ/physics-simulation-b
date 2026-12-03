---
id: T004
title: Broadphase: sort-and-sweep with swept AABBs and ordered pairs
stage: core-unit
owner: physics-dev
status: ready
attempt: 1
base: 34c2b7cb097cbfcc57983368af6b1d89315ddca0
budget: 3
allowed:
  - src/core/broadphase/**
  - test/core/broadphase/**
forbidden: []
depends_on:
  - T002
contracts:
  - factory/contracts/broadphase.md
---

## Brief

Implement `factory/contracts/broadphase.md`: pair generation. Read
`factory/decisions/ADR-005-broadphase.md` and `ADR-010-anti-tunnelling.md` — the swept AABB is
the anti-tunnelling half of this module and is a committed §4 SHOULD, not optional.

### The thing this module gets wrong

**Pair order is part of the result, not an implementation detail.** The sweep emits pairs in
`minX` order, which is *not* ascending `(a, b)`. If you skip the re-sort, the contact solve order
depends on body positions, and two worlds that are logically identical — same bodies, same
state, built in a different order — diverge. That makes a determinism oracle fail intermittently,
which is the single most expensive kind of bug to chase. The re-sort is contract.

### Specifics

- Emit each pair once, with `a < b` by body index.
- Swept AABBs: expand by the body's motion over the sub-step plus `margin`. A small fast body
  must produce a pair with a thin wall it would cross within one step — that is the §4 SHOULD
  anti-tunnelling requirement's first half, and the solver's `sep/h` bias is the second.
- Static–static pairs are waste; exclude them. Sleeping–sleeping pairs too, but **not**
  awake–sleeping, or a moving body cannot wake a sleeper.
- Sensors generate pairs normally. They are excluded from *response*, in the world pipeline, not
  here (`factory/state/TRAPS.md`).
- Stay allocation-free across steps: reuse buffers, grow by doubling.

### Tests

The one that matters most, and the architect asked for it specifically: **a brute-force O(n²)
reference implementation in the test file, asserting pair-list equality including order**, over
several randomised-but-seeded body layouts. Set equality is not enough — order is the thing that
breaks determinism. Use the foundation PRNG, never `Math.random()`.

Also: a body pair that only overlaps once swept (proving the sweep works), the
awake-wakes-sleeper pair being emitted, static-static being excluded, and behaviour at exactly
touching AABBs (`aabbOverlap` counts touching as overlap — be consistent with it).

## Acceptance

- [ ] `node factory/gates/gate.mjs core-unit --task T004` exits 0
- [ ] Every export in the contract exists with its exact signature
- [ ] A brute-force O(n²) reference test asserts pair equality **including order** over at least
      6 seeded layouts of mixed static/dynamic/sleeping bodies
- [ ] A test proves a fast small body pairs with a thin wall it would tunnel through in one step
- [ ] Static–static excluded, sleeping–sleeping excluded, awake–sleeping included — each tested
- [ ] No allocation per step after warm-up; say in your handoff how you verified that
