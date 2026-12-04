---
id: T011
title: Close coverage gaps D008-D012 in collide and broadphase tests
stage: core-unit
owner: invariant-engineer
status: ready
attempt: 1
base: 5c7455d653e9b4d307647e1ddec8de2014899f5d
budget: 2
allowed:
  - test/core/collide/**
  - test/core/broadphase/**
  - src/core/broadphase/**
  - test/core/rules/**
  - test/core/fields/**
forbidden: []
depends_on:
  - T003
  - T004
contracts:
  - factory/contracts/collide.md
  - factory/contracts/broadphase.md
---

## Brief

Close the coverage gaps two gatekeeper mutation sweeps found in `collide` and `broadphase`. This
is your first task on this project and it is deliberately a pure-oracle one: **every implemented
module here is correct, and your job is to pin the properties the tests currently fail to pin.**

Read `factory/state/DEFECTS.md` entries **D008, D009, D010, D011, D012, D015, D016** in full.
Each diagnosis is confirmed, with the exact mutant and the measured divergence, so you should not
need to re-diagnose. Read `factory/contracts/collide.md` and `broadphase.md` for the properties
being claimed.

### Why these exist, which is also your role's whole justification

In all three major cases the implementation is right and a *forbidden* alternative passes the
entire suite:

- **D008** — `collide.md` says `fid` must never be built "from a counter, a hash of floats, or
  array order". Building the incident half from the output slot counter passes all 53 tests,
  because every `fid`-asserting test is a configuration where `ie = 0, ie2 = 1` and the counter
  coincides. Warm starting matches on `fid` across steps; built from array order it resets
  whenever clipping emits points in a different order and a stack jitters with nothing pointing
  back to the narrowphase. **Fix: assert the incident vertex index at a configuration where
  `ie != 0`.**
- **D011** — `aabbs.test.ts` pins the inlined polygon AABB arithmetic against `shapeAabb` over 40
  rotated **boxes**. A box's vertex set is symmetric under both coordinate sign flips, so negating
  the wrong rotation row is bit-identical for every box while giving wrong bounds for an
  asymmetric polygon — false negatives, which ADR-005 calls a correctness bug. **Fix: add six
  rotations of one asymmetric triangle (`[(-0.5,-0.2), (0.9,-0.2), (0.1,1.3)]`) to the existing
  loop.** The gate verified this kills the mutant and passes on real code.
- **D009** — every `collidePair` test is either deeply overlapping or 40 m apart, so the
  speculative band is untested at the pair level, and ADR-010's whole anti-tunnelling approach
  rests on that band existing. Two r=0.5 circles at `(0,0)` and `(1.02,0)` give
  `collidePair = true, sep = 0.02` today and `false` with the margin dropped. **One assertion.**

Then the minor ones: **D010** (two reject-path claims true of the code but untested — the existing
assertion checks a *fresh* manifold, where it is vacuous), **D015** (the pendulum period tolerance
is 1% against a measured 0.0043% error — a tolerance 200x the real error cannot detect a
regression; tighten to 0.1%), **D016** (three joint mutants survive; the important missing case is
a body with non-zero `localC` — an off-centre polygon — anchoring a joint, which is the only
configuration where the centroid-relative-vs-origin-relative anchor distinction is observable).

### The one implementation change you are allowed

**D012** is a real guard, not a test gap, and `src/core/broadphase/**` is in your boundary for it
alone. The stale-AABB `RangeError` only fires when `aabbs.capacity < s.count`, and since capacity
defaults to 256 and doubles, the normal case has spare capacity and nothing throws: bodies pushed
without recomputing leave rows at `[0,0,0,0]`, a degenerate point box at the origin, emitting
false-positive pairs with body 0 and able to miss every real pair those bodies have. Add a
generation counter on the body store compared in `findPairs` — **or**, if that would require
touching `src/core/bodies/` (outside your boundary), implement whatever guard you can from inside
`broadphase` and request the rest. Do not widen your own boundary.

### Hard rules for you specifically

- **Every test you add must be verified to bite.** Apply the mutation it targets, confirm red,
  revert. State each one in your handoff. A coverage fix that does not kill its mutant is worse
  than none, because it reads as coverage — which is precisely how D008 and D011 came to exist.
- **Do not change `src/core/collide/**` at all.** It is not in your boundary. If you believe the
  implementation is wrong rather than the test, file a defect and stop.
- **Tolerances need a stated reason.** D015 exists because a tolerance was chosen loosely. Every
  bound you write or tighten gets a comment saying what it is derived from.
- 257 tests are currently green and must stay green, with nothing weakened.

Note for later: your role's main deliverable — `test/oracle/`, the cross-module physics oracle —
comes after the world pipeline exists. This task is narrower on purpose.

### Added after this task was created: five more gaps, from the T007 and T008 gates

Same shape as the others — the implementation is correct, a forbidden or wrong alternative passes
the suite. Read **D017, D018, D019, D020, D021** in `factory/state/DEFECTS.md`.

- **D017 is the important one of the five** and it is *physically* observable: reversing the
  within-rule action loop passes all 41 rules tests, but a `[setMaterial, applyImpulse]` rule gives
  `vx = 1` in `then` order and `vx = 4` reversed, because `setMaterial` changes `invMass` before the
  impulse reads it. `ADR-004` names three ordering levels and only two are pinned. The T008 gate
  wrote both probe tests already — a direct `[emit 'one', emit 'two']` ordering check and the
  physical `setMaterial`/`applyImpulse` pair.
- **D020 is the subtlest.** The test named "is a no-op for a non-finite `h`" passes *without* the
  guard it exists to check, because its only field is `uniform`, whose own finiteness guard catches
  the NaN downstream. The `h` guard is drag's only protection. This is the D003 class again: a test
  passing for a reason unrelated to its claim. Add `drag` and `radial` descs to its loop.
- **D019**: one test — `{kind:'drag', linear: 0, angular: 2}` must change `w` and leave `vx`
  untouched. Nothing currently exercises angular-only drag.
- **D018**: pin the `if (step <= 0)` guard. **D021**: pin `regionContains`'s deliberate `true`
  fallback for an unrecognised region kind, so a refactor cannot flip it for free.

## Acceptance

- [ ] `node factory/gates/gate.mjs core-unit --task T011` exits 0
- [ ] D008: an assertion pinning the incident vertex index at a configuration where `ie != 0`,
      verified to kill the counter mutant
- [ ] D009: the pair-level speculative band asserted, verified to kill the dropped-margin mutant
- [ ] D010: both reject-path claims pinned non-vacuously (not on a fresh manifold)
- [ ] D011: at least one asymmetric polygon in the AABB bit-identity loop, verified to kill the
      negated-rotation-row mutant
- [ ] D012: a guard that fires in the *normal* capacity case, or a filed request explaining what
      could not be done from inside the boundary
- [ ] D015: pendulum tolerance tightened to 0.1% with the derivation commented
- [ ] D016: an off-centre-polygon joint anchor test, plus the revolute limit under heavy load
- [ ] **Every added test verified to bite, each one named in the handoff with its mutant**
- [ ] D017: both ordering tests, including the physical `[setMaterial, applyImpulse]` case
- [ ] D018, D019, D020, D021 each pinned, each verified to kill its mutant
- [ ] `src/core/collide/**`, `src/core/rules/**` and `src/core/fields/**` untouched — this task is
      test-only except for the D012 guard in `src/core/broadphase/`
- [ ] full suite green; before/after counts stated
