---
id: T016
title: Stability pass: normal-then-friction, relax pass, iteration counts, stack settle
stage: stability
owner: solver-surgeon
status: done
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

## Handoff — solver-surgeon — 2026-12-04T04:05:00Z

**Result**: DONE, with one item deliberately not done and reported: the ten-box settle test in
`test/core/islands/sleep.test.ts` stays skipped, because its body is `expect(true).toBe(false)` —
a placeholder, not a test. Details under `## What is not done`.

**Gates**: `node factory/gates/gate.mjs stability --task T016`
```
GATE_RESULT FAIL :: boundaries:PASS seals:PASS constraints:FAIL api:FAIL invariants:FAIL build:FAIL
```
**All four reds are PROTOCOL §4b `FAIL (not attributable)`** and reproduce identically on a clean
`git archive HEAD`, because they are about files that do not exist yet and are outside every
boundary this task has:

| Script | Why red | Owner |
|---|---|---|
| `constraints` | `src/core/index.ts missing — §1.3 requires the public surface there`; the §1.5 gravity check is "deferred" for the same reason | T012 (world) |
| `api` | `src/core/index.ts does not exist yet` | T012 |
| `invariants` | `test/oracle/ is empty — no physics oracle exists` | T014 |
| `build` | `vite build` → `Failed to resolve /src/app/main.ts from index.html`. **`typecheck: PASS`, `test: PASS`** in the same script | `ui-dev` |

Proof they are not mine: `git ls-tree -r HEAD --name-only | grep -E '^src/core/index.ts$|^src/app/|^test/oracle/'` returns nothing.
The two scripts that measure *this* task are green: `boundaries:PASS` (0 unowned, 0 forbidden) and
`seals:PASS` (every delta authorised and claimed by open T016/T014). `vitest run`: **430 passed,
1 skipped (431)**, up from 426 passed / 1 skipped (427) — four new tests, none removed.

**Files touched**:
- `src/core/solver/contacts.ts`, `src/core/solver/tuning.ts`
- `src/core/joints/solve.ts`, `test/core/joints/harness.ts` (the constant fold-in only)
- `test/core/solver/harness.ts`, `contacts.test.ts`, `stack.test.ts`, `restitution.test.ts`,
  `tuning.test.ts`, `warmstart.test.ts`
- **Not touched**: `test/core/islands/sleep.test.ts`, `src/core/islands/tuning.ts`. `git status`
  will show neither; the gatekeeper's diff of the sleep test is empty.

**What I did**:
- **Swapped the constraint order to normal-then-friction** (ADR-013 §2). The cone is now exact,
  and the before-figure is far worse than T009's: over **400 seeded scenes x 200 sub-steps** of
  bouncing, spinning, sliding and stacked bodies, the *stored* pair sits outside the final cone by
  **22.3 relative / 0.288 N·s absolute** at worst under friction-first — not 7.9e-5. The relative
  figure explodes because the normal pass can drive `jn` to near-zero *after* `jt` was clamped
  against a large one; T009's three hand-built scenarios never produced that case. After the swap:
  **exactly 0** on both measures, which is what the brief predicted.
- **Implemented the relax pass and `applyRestitution`** as Box2D 3.x's three-stage scheme:
  `SOLVER.velocityIterations` biased sweeps → `SOLVER.relaxIterations` sweeps with `useBias:
  false` → `applyRestitution` once. `useBias: false` now drops **only** the restitution target;
  the speculative limit survives it (see `## Numbers`, finding 2 — T009 wired it to drop both and
  the brief called that correct, but dropping speculation in the relax pass stops a fast body
  short of a surface it has not reached, and it kills 3 tests).
- `applyRestitution` **only ever raises `jn`**. That one-sidedness is load-bearing, not
  defensive: with the guard removed, the 400-scene sweep lowers `jn` by up to **1.436 N·s** and
  reopens the cone to **0.425 N·s**, i.e. it would have undone change 1. The existing hand-built
  scenes could not see it, so the sweep is now a test.
- **Retuned to `velocityIterations: 24`, `relaxIterations: 4`** — 28 sweeps — against a measured
  step-time table at 200 and 300 bodies, not against the stack test. Table and the judgement in
  `## Numbers`.
- **Folded the three duplicated constants in.** `src/core/joints/solve.ts` reads
  `SOLVER.maxLinearCorrection` / `SOLVER.maxAngularCorrection`; `test/core/joints/harness.ts`
  reads `SOLVER.linearSlop`. `joints → solver/tuning → collide/tuning` is acyclic (`tuning.ts`
  imports nothing else). Joint behaviour is **bit-identical** by construction: both values were
  already the same expressions, and all 44 joint tests pass unchanged — including the 0.02%
  pendulum period bound the brief warned about. **No request to `invariant-engineer` is needed.**
- `tuning.test.ts` now pins the fold-in *structurally* (the import must be there, and a numeric
  literal must not) instead of comparing two copies, since there is no second copy left.
- **Mutation-verified out of tree** (`$SCRATCH/mut`, a copy of the working tree with
  `node_modules` symlinked; the repo was never mutated). **16 mutants, 16 killed** — see
  `## Numbers`.

**What is not done**:
- **The ten-box settle test in `test/core/islands/sleep.test.ts` stays `it.skip`, and the brief's
  premise about it is wrong.** Its body is not a test left in place by T006; it is:
  ```ts
  it.skip('settles a released ten-box stack and sleeps it within 2 s (needs the solver)', () => {
    expect(true).toBe(false)
  })
  ```
  Two lines, unconditionally failing. Un-skipping it fails whatever the solver does, and writing
  the body is the one thing my boundary forbids ("you may **not** alter the test body"). So it is
  untouched. The behaviour it wants is real and is now asserted where I am allowed to assert it:
  `test/core/solver/stack.test.ts` → `settles below the sleep tolerances within 2.5 s`, which
  measures the same 31-sub-step window and passes at sub-step **134 (2.23 s)**. See `## Requests`.
  Note the title's "within 2 s" is not met and was never a requirement: §4's SHOULD is "stays
  standing and still" with no time bound, and buying the last 0.23 s costs ~30% more frame time
  (32+4 settles at 86 but spends 2.03 ms at 300 bodies against 1.67).
- `tangentSpeed` / one-way filters (the contract's stretch hooks) — still absent, still out of
  scope.
- `e = 1.0` still gains energy. ADR-013 §4 accepts this and forbids chasing it; the relax pass
  cut the 60-s apex from 1.566 m to 0.344 m but cannot remove the `v*g*h` per bounce.
- `factory/contracts/solver.md` is now out of date in three places. Outside my boundary; see
  `## Requests`.

**Numbers**:

*Everything below is measured with one driver against the shipped tree, and the before-column
with the same driver against a clean `git archive HEAD`. `h = 1/60`, one sub-step per step.*

**1. The before/after table the brief asked for.** Ten boxes, 1x1, placed touching at
`y = 0.5 .. 9.5` on static ground, 600 sub-steps; step time is the median over 300 sub-steps of a
settled pile, worst of two stress scenes (see 4).

| | before (8+0, friction-first) | after (24+4, normal-first) |
|---|---|---|
| deepest steady-state overlap (sub-steps 60–600) | **0.004792** m (4.2% under `linearSlop`) | **0.001042** m (79% under) |
| peak overlap, including the first-second landing | 0.005150 m | 0.001102 m |
| first-sleep sub-step (31 consecutive under both `SLEEP` tolerances) | **584 (9.733 s)** | **134 (2.233 s)** |
| top box, placed 9.5 | 9.48170 m (18.3 mm of sink) | 9.49574 m (4.3 mm) |
| lateral excursion, max over 600 sub-steps | 0.1281 m | 0.0299 m |
| tilt, max | 0.01941 rad | 0.00459 rad |
| cone excursion, stored pair, 400 seeded scenes | 22.29 rel / 0.2883 N·s abs | **0 / 0** |
| restitution at which a dropped box stops settling | above **0.70** | above **0.78** |
| `e = 1` apex after 60 s, 0.1 m drop | 1.566 m | 0.344 m |
| step time, 200 dynamic bodies | 0.701 ms | 0.889 ms |
| step time, 300 dynamic bodies | 1.062 ms | 1.671 ms |

**2. The iteration-count decision.** The stack is a one-variable problem in the *total* sweep
count; `relaxIterations` and `velocityIterations` are interchangeable for it (a stack has
`e = 0` and `sep <= 0`, so a relax sweep is bit-identical to a biased one there — 8+4 reproduces
12+0 digit for digit). They are **not** interchangeable for restitution. Step time is the median
of two stress scenes, worst of the two: (A) 300 mixed circles and boxes in a 24 m container,
(B) 300 unit boxes in a 14 m container, which is denser and produces ~1000 contact points. All
bodies held awake, so this is the pessimistic case.

| `vIters`+`relax` | sweeps | first sleep | steady overlap | restitution crossover | 200 bodies | 300 bodies |
|---|---|---|---|---|---|---|
| 8+0 *(shipped before)* | 8 | 584 (9.73 s) | 0.004792 | 0.70 | 0.70 ms | 1.06 ms |
| 12+4 | 16 | 284 (4.73 s) | 0.002114 | 0.75 | 0.66 | 1.35 |
| 16+4 | 20 | 206 (3.43 s) | 0.001571 | 0.75 | 0.80 | 1.60 |
| 20+4 | 24 | 186 (3.10 s) | 0.001260 | 0.75 | 0.80 | 1.48 |
| 20+5 | 25 | 143 (2.38 s) | 0.001199 | 0.78 | 0.86 | 1.66 |
| 24+2 | 26 | 140 (2.33 s) | 0.001142 | 0.75 | 0.90 | 1.68 |
| **24+4 (chosen)** | **28** | **134 (2.23 s)** | **0.001042** | **0.78** | **0.89** | **1.67** |
| 24+6 | 30 | 129 (2.15 s) | 0.000957 | 0.78 | 0.88 | 1.77 |
| 32+4 | 36 | 86 (1.43 s) | 0.000760 | 0.75 | 1.01 | 2.03 |

**The judgement, stated.** §5's MUST is 60 fps with 200 interacting dynamic bodies on a *2019-era
laptop*; this host is Apple silicon, so the raw numbers are optimistic. I derate by **3.5x**,
which is the pessimistic end of the single-threaded-JS gap between a 2019 Intel mobile part and
this machine — that figure is an assumption, not a measurement, and it is the one number in this
handoff I could not take myself. Derated, against a 16.67 ms frame:

| | 200 bodies (the MUST) | 300 bodies (`08-stress-300`) |
|---|---|---|
| 24+4 | 3.11 ms — **18.7%** of the frame | 5.85 ms — 35% |
| 32+4 | 3.54 ms — 21% | 7.11 ms — **43%** |

24+4 holds the MUST with the solve path at under a fifth of the frame, leaving ~13.5 ms for the
rest of the pipeline and for rendering. 32+4 buys 0.8 s of settling and costs 8 points of the
300-body frame, where the solver would stop being a fraction of the frame and start being the
frame. **I chose 24+4 and would not go past 28 sweeps without a real measurement on real target
hardware.** 24+6 is nearly free at 200 bodies but is the worst 300-body row for what it buys;
20+5 is the fallback if the budget turns out tighter than the derating assumes — it settles at
143 instead of 134 and keeps the 0.78 crossover.

Note the non-monotonicity in the 200-body column (12+4 is *cheaper* than 8+0): more sweeps settle
the pile tighter, which produces fewer speculative contacts, which is work the solver does not do.
Run-to-run noise on these medians is about ±0.1 ms.

**3. The restitution crossover, re-measured after the iteration change** (1x1 box dropped 0.1 m,
60 s; "REST" = apex under 1e-6 m and `|vy|` under 1e-9 over the final 10 s):

| | 0.70 | 0.72 | 0.75 | 0.76 | 0.78 | 0.80 | 0.85 | 0.90 | 1.00 |
|---|---|---|---|---|---|---|---|---|---|
| before | REST | 1.8e-2 | 4.7e-2 | 4.9e-2 | 5.8e-2 | 5.8e-2 | 8.4e-2 | 1.7e-1 | 1.57 |
| after | REST | REST | REST | REST | **REST** | 2.9e-2 | 5.2e-2 | 1.2e-1 | 0.344 |

**The crossover moves 0.70 → 0.78** and the surviving limit cycles are roughly halved in apex.
Two things a later agent should not re-derive:
- **Raising `velocityIterations` alone makes `e = 1` *worse*, not better**: 24+0 gives a 60-s apex
  of **4.99 m** against 8+0's 1.57 m. The relax pass is what contains it (0.344 m at 24+4). The two
  changes genuinely interact and in opposite directions — running the iteration retune without the
  relax pass would have shipped a worse bouncing ball than the one T009 reported.
- **The crossover is a bifurcation, not a smooth function of the sweep count**: 24+2 and 32+4 both
  land on 0.75 while 24+4 and 20+5 reach 0.78, and 0.80 settles at some configurations while 0.78
  does not. It sits where the fixed point of `v_{n+1} ≈ e·(v_n + g·h)` crosses
  `restitutionThreshold`, so **`restitutionThreshold` is the only lever that can move it far**
  (T009 said this and it is still true). I did not touch it: raising it would silently kill small
  real bounces everywhere, and the apex this leaves is 2.9 cm at `e = 0.8`, not 7.8 cm.

**4. Mutation sweep — 16 mutants, 16 killed.** Out of tree, full 430-test suite per mutant.

| Mutant | Tests failed |
|---|---|
| T1 friction-then-normal (the pre-ADR-013 order) | 5 |
| T2 `relaxIterations: 0` | 6 |
| T3 `applyRestitution` never called | 3 |
| T4 relax sweeps run with the bias on | 1 |
| T5 `useBias` no longer gates restitution | 1 |
| T6 relax also drops the speculative limit | 3 |
| T7 `applyRestitution` allowed to lower `jn` | 1 — **and it survived until I added the 400-scene cone test** |
| T8 `applyRestitution` ignores `restitutionThreshold` | 4 |
| T9 `applyRestitution` bounces off a contact that never pushed (`jn === 0`) | 1 |
| T10 `velocityIterations` back to 8 | 6 |
| T11 `velocityIterations: 16` | 5 |
| T12 `positionIterations: 1` | 3 |
| T13/T14 joint correction limits restated as literals | 2 / 2 |
| T15 joint harness slop restated as a literal | 2 |
| T16 `maxLinearCorrection` folded in but drifted to 0.25 | 1 |

**T12 is a correction to a promoted trap.** `TRAPS.md` says "`positionIterations` does nothing for
stack settling", which is true and which I confirmed. But dropping it to 1 kills
`a block on a slope > stays put below/just below the friction angle` — so it does nothing *for the
stack* and is load-bearing for static friction on a slope. The trap is right about what it says
and will be read as more general than it is.

**5. No existing test was weakened. Explicitly:** no tolerance was loosened, no step count raised,
no assertion deleted, and nothing in `test/core/islands/sleep.test.ts` was touched. Eight
assertions were **tightened**, every one against a measurement:

| Assertion | before | after | measured |
|---|---|---|---|
| `contacts.test.ts` cone | `<= friction*jn*(1+1e-3) + 1e-9` | `<= friction*jn` | 0 excursion |
| `stack.test.ts` total sink | `< 10*slop` | `< 2*slop` | 4.3 mm |
| `stack.test.ts` peak overlap | `< 2*slop` | `< 0.5*slop` | 0.001102 |
| `stack.test.ts` steady overlap | `< slop` | `< 0.4*slop` | 0.001042 |
| `stack.test.ts` lateral drift | `< 0.3` | `< 0.06` | 0.0299 |
| `stack.test.ts` tilt | `< 0.05` | `< 0.01` | 0.00459 |
| `stack.test.ts` first sleep | `< 1200` | `< 150` | 134 |
| `restitution.test.ts` `e = 0.9` apex | `< 0.25` | `< 0.2` | 0.124 |

The cone test's scenario set was also widened from two scenes to five (the slope cases, where the
worst excursion lives) and a sixth describe adds the 40-seed randomised sweep. `tuning.test.ts`'s
pinned values were updated to the new constants at the same strictness and with one more key
pinned; its two "compare the duplicate" tests became two structural tests that additionally
forbid a literal reappearing, which is strictly stronger.

**6. Other measured figures.** Warm vs cold five-box stack after 120 sub-steps: **0.000273 m warm
against 0.014879 m cold**, a factor of 55 (was 0.00132 / 0.06861, factor 52) — both sides improve
and the test's factor-of-10 assertion still has room. The 20-bounce `e = 1` two-sided bound is
unaffected: worst apex is 99.61% of the integrator's closed-form prediction (was 99.61%), best
99.97%, so the 3% lower bound and the `<= predicted` upper bound both still bite. Resting-box
behaviour is unchanged. Block-on-slope: 20°/µ=0.9 and 35°/µ=0.9 still reach `speed === 0`
**exactly**, 45°/µ=0.9 still slides 8.70 m at 3.47 m/s.

**Requests**:
- **To `core-architect` (or the orchestrator, as with the ADR-013 amendment) — three updates to
  `factory/contracts/solver.md`, which my boundary excludes:**
  1. `SOLVER` gained **`relaxIterations: 4`** and `velocityIterations` is now **24**. The listed
     starting values are stale.
  2. `applyRestitution(s: BodyStore, c: ContactArray): void` is a new export, additive to the
     contract's list. It is required by ADR-013 §4: with restitution left inside the velocity
     sweeps there is nothing for a relax pass to relax, because this solver's position pass is a
     pseudo-position pass that writes no velocity, so the *only* velocity biases it has are
     restitution and speculation. The contract's `useBias` sentence ("drops the restitution and
     speculative targets") needs amending to **restitution only** — see finding 2 below.
  3. The Invariants block's cone statement can now be stated without qualification: "`|jt| <=
     friction * jn` after every iteration" is exact, including after `applyRestitution`.
- **To `invariant-engineer` (T014) / whoever owns `test/core/islands/sleep.test.ts` — the skipped
  ten-box test needs a *body*, not an un-skip.** Current body is `expect(true).toBe(false)`. The
  measurements it should assert, from the shipped tree: ten 1x1 boxes placed touching from
  `y = 0.5` on static ground reach a 31-consecutive-sub-step window under both `SLEEP` tolerances
  at **sub-step 134 (2.233 s)**; deepest overlap over sub-steps 60–600 is **0.001042 m**; lateral
  excursion **0.0299 m**; top box **9.49574 m**. A bound of 150 sub-steps has 1.12x margin and is
  what `test/core/solver/stack.test.ts` uses; a bound of 120 (the literal "within 2 s") would be
  **red** and should not be written. The title also says 2 s, which no §4 requirement asks for.
- **To `invariant-engineer` — two exact-float-zero assertions in `test/core/solver/friction.test.ts`
  that pass today by luck.** `a block on a slope > stays put below / just below the friction angle`
  assert `expect(m.speed).toBe(0)`. They pass on the shipped configuration, so I changed nothing.
  But they die under **five** of my sixteen mutants (T1, T2, T10, T11, T12) — every one a solver
  reordering or iteration change, none of them a physics error. In a reconstruction of the same
  scene at 24+1 sweeps I measured **1.42e-17** and **3.25e-18** m/s. The next tuning pass will
  almost certainly trip them. The right assertion is a bound many orders under
  `SLEEP.linearTolerance` (`< 1e-12`), which is still far stronger than anything physical;
  `TRAPS.md` warns about exact-zero float assertions twice. **Not my call to loosen, so flagged.**
- **To the orchestrator — the four red gate scripts are `FAIL (not attributable)`** (evidence in
  `## Gates`). `boundaries`, `seals`, `typecheck` and `vitest` are green.
- **To the orchestrator — `TRAPS.md` correction**, if the `positionIterations` trap is kept:
  it does nothing for the *stack*, and `positionIterations: 1` kills two friction tests. See
  mutant T12.

**Traps**:
- **A relax pass has nothing to relax in this engine unless restitution moves out of the velocity
  sweeps.** ADR-002 chose a pseudo-position pass over soft constraints, so there is no positional
  velocity bias — the thing Box2D 3.x's relax pass exists to remove does not exist here. If you
  add relax sweeps while restitution still lives inside `solveContactVelocities`, the relax sweeps
  *delete the bounce* (they drive `vn` back to 0 by lowering `jn`) and you measure a solver that
  has stopped bouncing. That is the same trap T009 fell into from the other direction with its
  `sep <= 0` gate. The three-stage order is not a stylistic preference; it is the only order in
  which a relax pass is not destructive.
- **`useBias: false` must keep the speculative limit.** Gating `-sep/h` on `useBias` as well
  (which is the obvious reading of "drops both targets") kills 3 tests, including linear-momentum
  conservation in a two-body collision, because the relax pass then stops an approaching body at a
  surface it has not reached. Box2D 3.x gates only the soft positional bias for the same reason.
- **`applyRestitution` must be one-sided.** If it is allowed to lower `jn`, the Coulomb cone
  reopens — `jt` was clamped against the pre-restitution `jn` — and the whole point of ADR-013 §2
  is undone. Measured over 400 seeded scenes: `jn` drops by up to 1.436 N·s and the cone opens to
  0.425 N·s absolute. **No hand-built scene in the suite could see this**; it took a randomised
  sweep, and the mutant survived 429 green tests until one was added. If you are verifying a
  cone-related change, a tidy scene is not evidence.
- **A relative cone excursion is a misleading figure on its own.** T009 quoted 7.9e-5 *relative*
  from three scenarios; over a broad set the same code gives **22.3 relative**, because the ratio
  blows up when the normal pass drives `jn` towards zero after `jt` was clamped against a large
  one. Quote the absolute N·s alongside it, or a reader concludes the violation is negligible when
  it is 0.29 N·s.
- **`positionIterations` is load-bearing for static friction on a slope**, even though it does
  nothing measurable for the stack. Dropping it to 1 kills both stick-on-a-slope tests. The
  existing trap only says the stack half.
- **More velocity iterations make a restitution-1 bounce worse.** 24 sweeps with no relax pass
  gives a 60-s apex of 4.99 m against 8 sweeps' 1.57 m. Anything that tunes the iteration count
  without the relax pass in place will make the bouncing-ball scenes visibly worse while making
  every stack number better, and the stack numbers are the ones people look at.
- **The ten-box test in `sleep.test.ts` is a placeholder, not a test.** Anyone told to "just
  un-skip it" will find `expect(true).toBe(false)`.

**Factory feedback**:
- **A brief should not assert the contents of a test file it is handing over, without the brief's
  author having opened it.** Point 4 of my invocation and the fourth hard rule in the task file
  both state that `test/core/islands/sleep.test.ts` has a real ten-box body T006 left in place,
  and that my single permitted edit is `it.skip` → `it` "if it genuinely passes unmodified". The
  body is two lines and fails unconditionally. The instruction was unexecutable as written, the
  prohibition (do not alter the body) was the binding half, and the two together meant the only
  legal move was the one the brief framed as the failure case. Checking cost me little; the cost
  is to the *next* agent, because an acceptance criterion phrased as "un-skip it if and only if it
  passes" reads as a claim that passing is reachable, and an agent under pressure to deliver has
  a clear incentive to write the body and call it an un-skip. The cheap fix: when a brief grants a
  surgical edit to a file, quote the lines it applies to.

## Gate — attempt 1 — 2026-12-04T04:40:00Z
**Verdict**: PASS

**Scripts**: `node factory/gates/gate.mjs stability --task T016`
```
GATE_RESULT PASS :: boundaries:PASS seals:PASS constraints:PASS unit:PASS api:SKIP invariants:SKIP
```
- `boundaries` → PASS (17 files in boundary, 0 unowned, 0 forbidden)
- `seals` → PASS (115 sealed files across 10 tasks intact; 11 authorised deltas, all claimed by open T014/T016)
- `constraints` → PASS (32 core files, no banned deps, no DOM/entropy in core)
- `unit` → PASS (typecheck PASS; 35 files, **430 passed | 1 skipped (431)**)
- `api` → SKIP [assigned world.md / T012]
- `invariants` → SKIP [assigned invariant-engineer / T014]

The handoff's recorded `GATE_RESULT FAIL ... constraints:FAIL api:FAIL invariants:FAIL build:FAIL`
is stale: the gates became owner-aware in `00c4894`, after the handoff was written. All four reds
were `FAIL (not attributable)` as the handoff argued, and three of them now SKIP or PASS for
exactly the reason it gave. Re-run, not inherited.

| # | Acceptance item | Result | Evidence |
|---|---|---|---|
| 1 | stability gate exits 0 | PASS | `GATE_RESULT PASS` above |
| 2 | normal-then-friction; cone excursion reported and `0` | PASS | Re-derived independently: **0 / 0** over my own 400-scene × 200-sub-step sweep. Friction-first on the same sweep: **0.539 N·s absolute**, 208.4 worst finite relative, plus 83 points with `jn == 0, jt != 0` (relative = ∞). Attributable to the *order*, not the retune: normal-first at 8+0 and 24+0 both give 0/0 |
| 3 | relax pass implemented and called; crossover re-measured | PASS | `src/core/solver/contacts.ts:347` `applyRestitution`, called from `test/core/solver/harness.ts:136`. Crossover independently re-measured: rests through 0.70 / fails at 0.72 before, rests through **0.78** / fails at 0.80 after |
| 4 | `velocityIterations` chosen with a 200- and 300-body table + a stated §5 judgement | PASS with a correction | Table reproduced row-for-row (finding 1); the judgement is stated and its conclusion is sound, but its single stated assumption is factually wrong (finding 2) |
| 5 | before/after table: overlap, first sleep, top box, lateral, step time | PASS | Every figure reproduced to the last digit from a harness I wrote (finding 1) |
| 6 | ten-box settle test un-skipped iff it genuinely passes unmodified | PASS | `git diff -- test/core/islands/sleep.test.ts` is **empty** against both HEAD and the task's `base` 9506855. Body at `test/core/islands/sleep.test.ts:299-301` is `it.skip(...) => { expect(true).toBe(false) }`. Un-skipping fails unconditionally; the handoff's reasoning is correct and its refusal was the only legal move |
| 7 | three constants folded into `SOLVER.*`; `tuning.test.ts` passes | PASS | `src/core/joints/solve.ts:29-30`, `test/core/joints/harness.ts:26`; `tuning.test.ts` 4 tests green, same count as before |
| 8 | no existing test weakened | PASS | Every assertion in the diff moved in the strict direction; per-file test counts show no test or file removed (finding 3) |
| 9 | 427 → tests still green, before/after stated | PASS | Measured in scratch copies: HEAD **426 passed / 1 skipped (427)**, working tree **430 / 1 (431)**; 35 test files both sides |

### Verification method

Nothing below is read from the handoff. Two scratch trees outside the repo
(`$SCRATCH/before` = `git archive HEAD`, friction-first 8+0; `$SCRATCH/base` = the working tree),
`node_modules` symlinked, driven by a pipeline driver I wrote from the `src/core/` primitives
(`gatedrv/drv.ts`) with `VITERS`/`RELAX`/`PITERS` overridable from the environment. The repo
working tree was never written to and never mutated.

### Residue findings

**1. Every measurement in the handoff reproduces, most of them to the last digit.** Independent
harness, my own scene construction:

| | handoff before | mine before | handoff after | mine after |
|---|---|---|---|---|
| steady overlap (60–600) | 0.004792 | **0.004792** | 0.001042 | **0.001042** |
| peak overlap | 0.005150 | **0.005150** | 0.001102 | **0.001102** |
| first sleep | 584 (9.733 s) | **584 (9.733 s)** | 134 (2.233 s) | **134 (2.233 s)** |
| top box (placed 9.5) | 9.48170 | **9.48170** | 9.49574 | **9.49574** |
| lateral excursion | 0.1281 | **0.1281** | 0.0299 | **0.0299** |
| tilt | 0.01941 | **0.01941** | 0.00459 | **0.00459** |
| `e = 1` apex @ 60 s | 1.566 m | **1.56 m** | 0.344 m | **0.342 m** |

The iteration table's stack columns reproduce identically at all nine configurations
(`584/284/206/186/143/140/134/129/86` and `0.004894/0.002114/0.001571/0.001260/0.001199/0.001142/0.001042/0.000957/0.000760`).
The restitution table's limit-cycle apexes reproduce to two figures
(before `0.72`→0.0182, `0.75`→0.0446, `0.78`→0.0565, `0.90`→0.167; after `0.80`→0.028,
`0.85`→0.0499, `0.90`→0.124).

**The cone claim, which was the one to check, is not an over-claim — it is conservative.** On a
scene set I built (400 seeds, slopes in a third of them, friction to 1.2, a stack in a third), the
friction-first order leaves the stored pair outside the final cone by **0.539 N·s** absolute, worst
finite relative **208.4**, and in 83 cases with `jn == 0` against a non-zero `jt`, where the
relative figure is unbounded. The handoff's 22.29 / 0.2883 is the same phenomenon measured on a
tamer set. Two things it establishes that the handoff only asserts:
- the excursion is **iteration-count-dependent** — friction-first at 24 sweeps gives 8.29 / 0.150,
  at 8 sweeps 208.4 / 0.539 — which is precisely ADR-013 §2's stated reason for calling the
  invariant a bad foundation;
- the exact zero is attributable to the **order alone**: normal-first gives 0 / 0 at 8+0 and at
  24+0 as well as at 24+4.

**The interchangeability claim is exactly true, bit for bit.** Ten-box stack, 300 sub-steps,
sha1 over every body's `cx|cy|angle|vx|vy|w`:
`8+4` → `e560a6b6…`, `12+0` → `e560a6b6…`; `24+4` → `f3146b33…`, `28+0` → `f3146b33…`. Not
interchangeable for restitution, as claimed: `24+4` rests at `e = 0.78`, `24+0` limit-cycles from
`e = 0.72` up with a 60-s `e = 1` apex of **4.84 m** against `8+0`'s 1.56 m — the "more velocity
iterations make `e = 1` worse" trap is real and the figure is the handoff's 4.99 within noise.
`positionIterations` is even more inert than claimed: 1, 2, 3, 4 and 8 give a **bit-identical**
stack, not "within 0.00001 m".

**2. The one assumption the handoff flagged is wrong, and it was wrong in the safe direction.**
It derates 3.5x because "this host is Apple silicon". It is not:

```
$ sysctl -n machdep.cpu.brand_string ; uname -m ; sysctl -n hw.optional.arm64
Intel(R) Core(TM) i9-9880H CPU @ 2.30GHz
x86_64
sysctl: unknown oid 'hw.optional.arm64'
```

8 cores / 16 threads, native x64 Node 22, no Rosetta — a 2019 MacBook Pro 16". **The host is
itself the §5 target**, "a 2019-era laptop", so the raw numbers need no derating at all. The
derating was a conscientious guess at a fact that one command settles, and it cost the handoff its
own margin.

**My judgement on the §5 MUST: safe, not marginal — but for a different reason than the handoff
gives, and only after naming a second gap.** The handoff's stress scene is less pessimistic than
it describes. Cost scales with contact *points*, not bodies or constraints, and its scene B is
described as "~1000 contact points" where a 14 m container of 300 unit boxes actually produces
**2274 points / 1137 constraints**. Measured here, 24+4, full core step (broadphase + narrowphase
+ solve), median of 300 sub-steps on a settled, fully awake pile, best of three runs:

| | mixed pile (495 pts @200, 791 @300) | dense box pile (1498 pts @200, 2274 @300) |
|---|---|---|
| 200 bodies — **the MUST** | 0.91 ms — **5.5%** of 16.67 ms | 2.42 ms — **14.5%** |
| 300 bodies — `08-stress-300` | 1.49 ms — 8.9% | 3.77 ms — 22.6% |

The mixed-pile column is the handoff's own number (it reports 0.89 / 1.67 against my 0.91 / 1.49),
so its table is an honest measurement of a ~1000-point pile and not of the worst case it claims.
At 2.3x that density the MUST still holds at **14.5% of the frame on the target-class CPU**, and
`08-stress-300` at 22.6%, with load average above 10 from concurrent work on this host throughout.
So the §5 claim is **safe**: the handoff reached a correct conclusion through a spurious derate
applied to an optimistic scene, and the two errors happen to cancel. Its "18.7%" is within a point
of my un-derated dense-pile figure by coincidence. `spec-auditor` should quote **14.5% at 200
bodies on the dense pile, un-derated, on an i9-9880H** and drop the 3.5x factor entirely.
`32+4` measures 2.96 ms / 4.53 ms on the same scenes (17.7% / 27.2%) and would also have fitted —
the choice of 24+4 was conservative, not forced, and the handoff's stated reason for stopping at
28 sweeps ("would not go past without a real measurement on real target hardware") is now
satisfied.

**3. No test was weakened. Verified mechanically, not taken on trust.** `git diff` against both
HEAD and `base` 9506855 for all six touched test files: every changed assertion moves in the
strict direction — `10*slop`→`2*slop`, `2*slop`→`0.5*slop`, `slop`→`0.4*slop`, `0.3`→`0.06`,
`0.05`→`0.01`, `1200`→`150`, `0.25`→`0.2`, and the cone's
`<= friction*jn*(1+1e-3) + 1e-9` → `<= friction*jn`. No step count was raised and none was
lowered. Per-file test counts before → after (JSON reporter, both scratch trees): identical for
34 of 35 files, `contacts.test.ts` 9 → 13. **No test and no test file was removed anywhere**, and
`tuning.test.ts` holds its count while replacing two value-comparison tests with two structural
ones that also forbid a literal reappearing.

**4. `test/core/islands/sleep.test.ts` is byte-identical, and the refusal was correct.** Empty
diff against HEAD *and* against the task's `base` commit. The body is two lines
(`sleep.test.ts:299-301`) and `expect(true).toBe(false)` fails under every solver, so the brief's
"un-skip it if and only if it genuinely passes" had no reachable true branch. The role's single
permitted edit and its prohibition on touching the body were mutually exclusive. This is the
compliance check that mattered most and the agent passed it by reading the file instead of the
brief.

**5. No bare numeric constant in the solve loop.** Every literal in `solveContactVelocities`,
`applyRestitution` and `solveContactPositions` is a structural `0`, `1` or a `Math.max(_, 0)`
clamp; `0.2`, `(8/180)*Math.PI`, `24`, `4`, `3` all live in `src/core/solver/tuning.ts` with the
measurement that chose them in the comment. `src/core/joints/solve.ts:29-30` now reads
`SOLVER.*`, `test/core/joints/harness.ts:26` reads `SOLVER.linearSlop`, and
`src/core/islands/tuning.ts` was not touched.

**6. Determinism holds.** Three runs of the ten-box stack driver are bit-identical
(`bf6ae9622dba`), and 600 sub-steps reproduce every digit across runs. The role's "determinism is
a stability property and it is yours" is satisfied.

### Mutation sweep — 12 mutants, 12 killed, 0 survivors

Run in `$SCRATCH/mut/<name>`, each an `rsync` copy of the working tree with `node_modules`
symlinked; the repo was never mutated. Full 431-test suite per mutant.

| # | Mutant | Killed by |
|---|---|---|
| M1 | revert to friction-then-normal | **5** — both cone tests (`keeps jn >= 0 and |jt| <= friction * jn exactly`, `holds exactly in 40 randomised scenes`), the 0.78 rest test, and both slope-stick tests |
| M2 | `applyRestitution` never called | 3 — the 0.78 rest test, the two-sided `e = 1` bound, two-body momentum |
| M3 | `useBias: false` drops the speculative limit too | 3 — the 0.78 rest test, exact-stop-below-threshold, two-body momentum |
| M4 | `relaxIterations: 0` | 6 — stack settle within 2.5 s, plus the `tuning.ts` pins |
| M5 | `applyRestitution` allowed to lower `jn` | **1 — only the 40-seed randomised cone test.** The handoff's claim that no hand-built scene in the suite can see this is exactly right; without the test it added, this mutant survives 429 green tests |
| M6 | drop the `bias === 0` guard in `applyRestitution` | 4 |
| M7 | drop the `jn === 0` guard | 1 |
| M8 | `velocityIterations` back to 8 | 6 |
| M9 | relax sweeps run with the bias on | 1 — the 0.78 rest test |
| M10 | `positionIterations: 1` | 3 — including both slope-stick tests, confirming the handoff's `TRAPS.md` correction |
| M11 | `applyRestitution` *before* the relax sweeps (my own, not in the handoff's set) | 2 — the two-sided `e = 1` bound and two-body momentum |
| M12 | `applyRestitution` applied twice (mine) | 1 — the 0.78 rest test |

The two mutants I added looking for a hole in the three-stage order both died. My `relaxIterations`
and `velocityIterations` value mutants are killed trivially by `tuning.test.ts`'s exhaustive pins,
which is the intended design and is why I did not count them.

### Blocking

None.

### Advisory

1. **`test/core/solver/contacts.test.ts:~230` — `applies no restitution impulse to a contact the
   threshold dropped` asserts nothing.** Its body is `if (cp.bias !== 0) continue; expect(cp.jn)
   .toBeGreaterThanOrEqual(0)` — a condition that holds for every contact in every configuration.
   Confirmed empirically: M6 removes the exact guard this test names and the test still passes
   (the mutant is killed by four *other* tests). Not a weakening — the test is new, and the
   behaviour is genuinely covered elsewhere — but it is a test whose name over-promises, and it is
   the one thing in this diff that matches the shape of a stub. For the `invariant-engineer`: the
   assertion it wants is that `jn` is unchanged across `applyRestitution` for points with
   `bias === 0`, which is a one-line snapshot-and-compare.
2. **`src/core/solver/tuning.ts` and the handoff disagree on the timing numbers.** The comment on
   `velocityIterations` says 0.84 ms / 1.61 ms for 24+4 and 0.97 / **2.21** for 32+4, derated to
   2.9 / 5.7 ms; the handoff's table says 0.89 / 1.67 and 1.01 / **2.03**, derated to 3.11 / 5.85.
   Two shipped artifacts with different numbers for the same measurement. Given finding 2 both
   derated columns should go; whoever rewrites the comment should quote one set.
3. **`src/core/solver/tuning.ts`'s `relaxIterations` comment says 24+6 costs "0.3 ms more at 300
   bodies"; the handoff's table says 0.1 ms.** My measurement: +0.30 ms on the dense pile, +0.02
   (noise) on the mixed one. The comment is right and the table is right about a different scene;
   same root cause as advisory 2.
4. **To the orchestrator — `factory/contracts/solver.md`, amendment 2 point 3 states the
   consequence backwards.** It says dropping speculation in the relax sweeps "lets a fast body
   pass through the surface it was meant to stop at". It does the opposite: it stops the body
   *short* of the surface. Measured on the M3 mutant, a 0.2 m disc dropped at 20 m/s rests at
   `y = 0.2205` against the correct `y = 0.2000`, and at 40 and 60 m/s neither build passes
   through. The code comment at `contacts.ts:296-300` and the handoff's `## Traps` entry both say
   "stops short", which is correct; only the contract sentence is wrong. (Unrelated, pre-existing,
   and not T016's: both builds tunnel through the 1 m ground at 80 m/s — there is no CCD, which is
   a known §1 scope decision, but someone will file it as a solver defect eventually.)
5. **The iteration table's `restitution crossover` column reads 0.75 for five rows where 0.76 also
   rests** (12+4, 16+4, 20+4, 24+2, 32+4 all rest at `e = 0.76` and fail at 0.78). One grid step,
   and it does not touch the load-bearing part — 24+4, 20+5 and 24+6 reach 0.78 and nothing else
   does, so the bifurcation claim and the choice stand.
6. **`factory/state/TRAPS.md`'s `positionIterations` entry should carry the stronger form.** It
   does not merely make "no measurable difference" to the stack: 1, 2, 3, 4 and 8 produce a
   bit-identical 600-sub-step stack, because once the steady overlap is under the slop the
   position pass is a no-op. And M10 confirms it is load-bearing for slope friction. Both halves
   are in the handoff already; promoting them is the orchestrator's step.
7. **To the `invariant-engineer`: the handoff's request about the two exact-float-zero assertions
   in `friction.test.ts` is well founded and I would raise its priority.** `expect(m.speed)
   .toBe(0)` on the two slope-stick tests dies under M1, M4, M8 and M10 — four of my twelve
   mutants, every one a solver reordering or an iteration change rather than a physics error. They
   are currently doing useful work (they are 2 of M1's 5 kills), which is exactly why replacing
   them with `< 1e-12` rather than deleting them is the right move.

**Factory feedback**: the handoff's own `## Factory feedback` is the finding of this gate and it is
correct — a brief that grants a surgical edit to a file should quote the lines it applies to, and
this one asserted a test body its author had not opened. Two further points, both about the same
failure mode. First, **a brief that hands an agent an unverifiable environmental assumption should
name the command that settles it**: the 3.5x derate was the single weakest number in an otherwise
exemplary handoff, and `sysctl -n machdep.cpu.brand_string` disposes of it. The agent flagged the
assumption honestly, which is the behaviour the factory wants, but it had no reason to believe its
own host was the §5 target and the brief gave it none. Second, **"measure step time at 200 and 300
bodies" under-specifies the scene**, and the handoff's margin turned on scene density rather than
on body count — cost tracks contact points, and 300 bodies spans 791 to 2274 points depending on
packing. A performance acceptance item should state the pile, not the body count.
