---
id: T016
title: Stability pass: normal-then-friction, relax pass, iteration counts, stack settle
stage: stability
owner: solver-surgeon
status: ready
attempt: 1
base: 9506855aa94a1096bafb7e2e26e5129e89e9967a
budget: 3
allowed:
  - src/core/solver/**
  - src/core/islands/tuning.ts
  - src/core/joints/solve.ts
  - test/core/solver/**
  - test/core/joints/harness.ts
  - test/core/islands/sleep.test.ts
forbidden: []
depends_on:
  - T009
contracts:
  - factory/contracts/solver.md
  - factory/contracts/islands.md
---

## Brief

Your first task, and it is entered from measurements rather than from a feature — which is how
this role is supposed to work. T009 built the solver, refused to tune it, and handed over a page
of numbers. Read **T009's whole `## Numbers` and `## Requests` sections** in
`factory/state/tasks/T009-contact-solver-sequential-impulses-friction-warm.md`, then
`factory/decisions/ADR-013-solver-order-and-restitution-energy.md`, then
`factory/contracts/solver.md` (amended per that ADR), then `factory/state/TRAPS.md`.

You are not diagnosing from scratch. T009 did the measuring; your job is the three structural
changes it correctly declined to make unasked, and then the one constant that is genuinely a
tuning decision.

### 1. Normal first, then friction (structural, decided in ADR-013)

Currently friction is solved before the normal pass, per the original contract. T009 measured the
consequence: `|jt| <= friction * jn` holds at application time, but the normal pass that follows in
the same sweep lowers `jn` afterwards, so the stored pair can sit **7.9e-5 relative** outside the
final cone. §4 MUST requires Coulomb friction, and an invariant that is only approximately
satisfiable by an iteration-count-dependent amount is a bad foundation.

Switch the order. This makes the cone invariant exact, because `jn` is final when `jt` is clamped
against it. Box2D 2.4 and 3.x both do it this way. Measure the cone excursion after the change and
report it — I expect exactly `0`, and if it is not, that is a finding.

### 2. The relax pass (structural, §4 SHOULD, already wired)

`solver.md` specifies it and T009 wired `useBias: false` to drop both targets correctly —
**nothing calls it**. Box2D 3.x's soft-step scheme is solve-with-bias → relax-without-bias →
apply-restitution, specifically so the positional bias does not contaminate the restitution
impulse. Implement it.

The target it addresses: T009 measured that `e <= 0.7` comes to rest with `vy` **exactly** 0, while
`e >= 0.75` never stops — a limit cycle at an apex of 2.8–7.8 cm, 16.9 cm at `e = 0.9`, because
near the threshold height the per-bounce integrator gain exceeds the restitution loss. A ball that
bounces forever at 5 cm reads as a bug, and `05-newtons-cradle` is specified at restitution 1.0.

**Report where the crossover moves.** It will not reach `e = 1.0`, and ADR-013 explains why that is
accepted rather than chased: the residual growth is the integrator's, bounded in closed form, and
measured 0.31% below that bound. Do **not** re-order gravity integration to chase it.

### 3. The velocity-iteration count (the actual tuning decision)

T009's table, which is the most useful thing in the handoff because it tells you this is a
one-variable problem:

| `velocityIterations` | first sleep | deepest overlap | top box (placed 9.5) |
|---|---|---|---|
| 8 (shipped) | sub-step 584 (9.73 s) | 0.00435 | 9.4818 |
| 12 | 396 (6.60 s) | 0.00236 | 9.4880 |
| 16 | 284 (4.73 s) | 0.00196 | 9.4916 |
| 24 | 146 (**2.43 s**) | 0.00118 | 9.4948 |
| 32 | 91 (1.52 s) | 0.00076 | 9.4964 |

And: **`positionIterations` makes no difference at all** — 2, 3, 4 and 8 all give first sleep at
sub-step 584 and overlap 0.00435±0.00001. Do not spend time there.

The constraint you must balance against settle time is `08-stress-300`: §5 MUST is 60 fps with 200
interacting dynamic bodies, and the solver dominates the frame (T004 measured broadphase at 0.8%
of a 16.6 ms frame at 300 bodies). **Measure step time at 200 and 300 bodies for each candidate
count** and pick the highest that holds the budget with margin. Report the table. If 24 does not
fit the budget, say so and pick what does — a stack that settles in 4 s inside budget beats one
that settles in 2 s and drops frames, and that is a judgement I want from you with numbers
attached, not a target to hit.

Re-run the relax pass *after* the iteration change; they interact.

### 4. The three duplicated constants

T009 asks that `MAX_LINEAR_CORRECTION` and `MAX_ANGULAR_CORRECTION` in `src/core/joints/solve.ts`
and `LINEAR_SLOP` in `test/core/joints/harness.ts` be folded into `SOLVER.*`. All three values are
already identical, `test/core/solver/tuning.test.ts` compares them by reading both files, so the
fold-in is mechanical and the test goes red if anyone later retunes one side only. Do it.

### One baseline number you must NOT inherit as stated

T009's handoff gives the ten-box steady-state deepest overlap as "0.0042–0.0046 m". The T009 gate
re-measured it over sub-steps 60–600: it is **0.004792 m**, peaking at sub-step 77. That is
**4.2% of headroom** under the `linearSlop` that `test/core/solver/stack.test.ts:62` asserts
against — not the ~10% the quoted range implies. Use 0.004792 as your before-figure, and note that
you have much less room than the handoff suggests if a change makes the stack slightly worse.

### A tolerance you will probably trip, flagged before you do

The T011 gate measured that the pendulum period bound in `test/core/joints/distance.test.ts`
(tightened to 0.02% by T011) has **asymmetric headroom**: 4.65x above the measured 0.0043% error,
but only **1.6x below the nearest regression at 0.032%**. A legitimate iteration-count retune can
plausibly move the period by more than that.

If it does: **that is not permission to loosen the bound.** Report the measured new period error in
your handoff and request the adjustment under `## Requests`, addressed to the
`invariant-engineer`, with the number. You may not edit that file — it is not in your boundary and
it would be the exact failure your role definition exists to prevent. I will route it.

### The hard rules for your role, restated because they bind tighter here than anywhere

- **You may not edit `test/oracle/**`.** It does not exist yet (T014), so in practice: you may not
  weaken any existing test to make a number look better. If you believe a test is wrong, write it
  under `## Requests` and stop. You are the one agent with both the motive and the means to make
  the tests lie, and that is why this rule exists.
- **`test/core/islands/sleep.test.ts` is in your boundary for exactly one purpose**: changing
  `it.skip` to `it` on the ten-box settle test, once a stack actually settles within its stated
  window. T006 left the body in place for this. You may **not** alter the test body, its step
  count, or its tolerances — only the skip. The gatekeeper will diff it, and any other change
  there is a FAIL.
- **Measure before and after, one variable at a time, and put the table in your handoff.** "Tried
  a few things, it works now" is a failed handoff for this role specifically.
- **Mutate only in scratch copies outside the repo.** Never the working tree — a `git add -A` of
  mine once swept a specialist's in-tree mutation into HEAD as live shipped code.
- Every constant you set stays a named, commented entry in `tuning.ts` with the measurement that
  chose it in the comment. No bare numbers in the solve loop.

## Acceptance

- [ ] `node factory/gates/gate.mjs stability --task T016` exits 0
- [ ] Constraint order is normal-then-friction; the measured cone excursion is reported and is `0`
      (or the non-zero value is explained)
- [ ] The relax pass is implemented and called; the restitution settle/limit-cycle crossover is
      re-measured and reported
- [ ] `velocityIterations` chosen with a reported step-time table at 200 **and** 300 bodies, and a
      stated judgement about the §5 60 fps budget
- [ ] A before/after table in the handoff covering: deepest stack overlap, first-sleep sub-step,
      top-box height, lateral excursion, and step time at 200/300 bodies
- [ ] The ten-box settle test un-skipped **if and only if** it genuinely passes unmodified; if it
      does not, it stays skipped and your handoff says what is still wrong with numbers
- [ ] The three duplicated constants folded into `SOLVER.*`; `tuning.test.ts` still passes
- [ ] No existing test weakened — no tolerance loosened, no step count raised, no assertion
      deleted. State explicitly in your handoff that you did not.
- [ ] 427 tests still green (the count will rise as T011/T009 land; state before/after)
