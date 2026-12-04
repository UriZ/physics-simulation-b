---
id: T021
title: Fix D032 anti-tunnelling at the speeds §4 is about
stage: stability
owner: solver-surgeon
status: ready
attempt: 1
base: 367a5b75d5a98c42c101148ca2d15adf23fb5d97
budget: 3
allowed:
  - src/core/solver/**
  - src/core/world/**
  - src/core/collide/tuning.ts
  - src/core/broadphase/tuning.ts
  - test/core/solver/**
forbidden: []
depends_on:
  - T014
  - T018
contracts:
  - factory/contracts/solver.md
  - factory/contracts/world.md
---

## Brief

**§4's anti-tunnelling SHOULD does not work**, and the oracle now records that as a failure rather
than a gap. Read `factory/state/DEFECTS.md` **D032** in full, then `test/oracle/tunnelling.test.ts`
(the two `it.fails` blocks are the repro), then `factory/decisions/ADR-010-anti-tunnelling.md`,
then `factory/contracts/solver.md` and `world.md` (each has orchestrator amendments at the end).

### What was measured

A 0.1 m-radius circle, `restitution: 0, friction: 0`, fired along +X into a static
`{ kind: 'box', width: 0.1, height: 10 }`, gravity off, 400 sub-steps, **60 start offsets per
speed** because phase decides the outcome and a single offset proves nothing:

| wall | crossing width | one-step speed | first speed that tunnels | at 18 m/s | at 30 m/s |
|---|---|---|---|---|---|
| 0.1 m | 0.20 m | 12.0 m/s | **9 m/s** (4 of 60 phases) | 36/60 | 26/60 |

So it fails *below* the speed at which the body crosses the obstacle in a single step — which means
this is not only the obvious one-step-skip problem.

### Why ADR-010's approach is insufficient, and what the spec permits instead

ADR-010 chose **speculative contacts** plus a **swept broadphase AABB**. The broadphase half works:
the swept AABB finds the pair. The narrowphase half cannot, and the arithmetic is the whole story —
`COLLIDE.speculativeMargin` is **0.04 m**, so a speculative manifold covers 4 cm of approach, while
one sub-step of travel at 30 m/s is **0.5 m**. The margin is an order of magnitude short of the
distance it would need to cover, and raising it to 0.5 m would make every resting contact
speculative and is not an option.

ADR-010 explicitly accepted that *angular* tunnelling is out of scope and required it be reported
rather than claimed. It did **not** anticipate the linear case failing at 9 m/s.

**§4 SHOULD names three acceptable mechanisms: "continuous collision, speculative contacts, or
sub-stepping."** Only one of the three is implemented. **Adaptive sub-stepping is the mechanism I
would reach for** — and it is why `src/core/world/**` is in your boundary, since the sub-step
driver and `MAX_SUBSTEPS` live there, not in the solver. Sketch: before a step, take the largest
`|v| * h` across awake dynamic bodies against the smallest relevant shape extent, and if the ratio
exceeds a threshold, run more, shorter sub-steps for that step. That is a pipeline change, so:

- **Determinism is non-negotiable (§1.4).** The sub-step count must be a deterministic function of
  world state, never of wall-clock or iteration order, and the §3 round-trip must stay bit-exact —
  which means the accumulator and any derived sub-step state must round-trip. All 11
  `runtime-probe` checks must still pass.
- **Measure the cost.** More sub-steps is more solver work. Report step time at 200 and 300 bodies
  before and after; this machine **is** the §5 target hardware (Intel i9-9880H, MacBookPro16,1), so
  report raw and **do not derate** — T016 derated on a wrong assumption and its gate undid it.
- If adaptive sub-stepping cannot hold the §5 budget, **say so with the numbers and stop.** A
  documented `partial` on a SHOULD beats a MUST-breaking frame budget, and that trade is mine to
  make, not yours — bring me the table.

### If you cannot fix it

That is an acceptable outcome, stated honestly. What is **not** acceptable is widening a tolerance,
narrowing the test's speed range, or deleting a phase from the sweep. The two `it.fails` blocks
encode §4 as written; the gatekeeper will diff them.

### Everything else must not regress

Re-measure and report: the ten-box stack (overlap **0.001042 m**, first sleep sub-step **134**,
lateral **0.0299 m**), the `e = 1` two-sided closed-form energy bound, the restitution crossover
(**0.78** documented, though D033 says it measures 0.760–0.765 — check which is right while you are
here), and the full 883-test suite.

Also in scope if cheap, since you are in these files: **D034** says the pseudo-position pass is
bit-identically inert for every resting and stacked configuration. That is either a real
redundancy worth removing or a sign the position pass is not doing what it was written to do.
Investigate; do not force a conclusion.

## Acceptance

- [ ] `node factory/gates/gate.mjs stability --task T021` exits 0
- [ ] `test/oracle/tunnelling.test.ts`'s two `it.fails` blocks either pass as plain `it` (fixed) or
      remain `it.fails` with a measured explanation of why the §5 budget forbids the fix
- [ ] Thresholds, speed ranges and phase counts in that oracle **unchanged** — stated explicitly
- [ ] If sub-stepping landed: determinism and the §3 round-trip still bit-exact, all 11 probe
      checks green, and the sub-step count a pure function of world state
- [ ] Step time at 200 and 300 bodies, before and after, raw and un-derated, with a judgement on
      the §5 60 fps MUST
- [ ] Stack, restitution and energy figures re-measured and not regressed
- [ ] D033 resolved (is the crossover 0.78 or 0.76?) and D034 investigated or explicitly deferred
- [ ] 883 tests still green; no test weakened — state explicitly that you did not
