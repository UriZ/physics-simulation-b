---
id: T014
title: Physics oracle suite: determinism, conservation, round-trip, settle, roll
stage: oracle
owner: invariant-engineer
status: ready
attempt: 1
base: 6705f1e24c8cd5897d40cfd15a0fb841faf20317
budget: 3
allowed:
  - test/oracle/**
  - test/core/solver/**
  - test/core/islands/sleep.test.ts
forbidden: []
depends_on:
  - T012
contracts: []
---

## Brief

Build `test/oracle/` — the executable physics oracle. This is your role's main deliverable and the
`invariants` gate runs it on every later handoff.

Read `SPEC.md` §1.4, §2, §3 and §4, then `src/core/index.ts`, then `factory/state/TRAPS.md` (long
now, and most of it is directly relevant to writing tests that do not fail for non-physics
reasons), then `factory/state/DEFECTS.md`.

Write against the **public §2 API only**. Do not import internals. The oracle's value is that it
tests what the engine promises, not how it is built — and it must keep passing when
`solver-surgeon` retunes constants underneath it.

### Each file is one property, with a stated tolerance and a stated reason for that tolerance

A tolerance you cannot justify is a bug you are hiding. D015 exists because a tolerance was 200×
the measured error and therefore could not detect a regression.

Required properties:

- **Determinism / bit-identity (§1.4)** — two worlds from the same scene, N steps, every field of
  every body compared with `Object.is` on raw doubles, not `toBeCloseTo`. Also: N steps in one go
  vs N separate calls; and the same world built by `addBody` in a different *call* order but the
  same declared order. Catch `-0` vs `0` deliberately — see `TRAPS.md`, axis-aligned normals
  produce `-0` and `Object.is` distinguishes it.
- **Serialise round-trip (§3)** — `loadScene(w.serialize())` bit-identical at t0 **and** after 300
  further steps. Velocities, sleep state and score explicitly. This is the requirement most likely
  to be subtly broken.
- **Conservation** — free fall against the closed form; momentum conserved in a two-body collision
  with no gravity or friction; angular momentum about the contact point for a rolling disc.
- **Restitution energy — read `factory/decisions/ADR-013` before writing this one.** An earlier
  version of this brief asked that "energy in a restitution-1.0 bounce must not grow". That is
  **unachievable** under semi-implicit Euler and asking for it would have produced either a false
  failure or a quietly loosened tolerance. T009 measured apex growth 3.1145 → 5.8613 m over 20
  bounces at `e = 1` and proved it is the *integrator's* gain, not the solver's: gravity is
  integrated before the restitution reference is captured, so an `e = 1` bounce returns `v + g*h`,
  gaining `v*g*h + (g*h)²/2` of specific energy per bounce. Measured apex 20 came in 0.31% *below*
  that closed form at every bounce.
  So assert the two properties that are both true and strong: **(a)** energy growth is bounded by
  the closed-form per-bounce recurrence **from both sides** — strictly stronger than "must not
  grow", since it also catches a solver that loses energy — and **(b)** `e <= 0.7` comes to rest
  with velocity exactly `0`. T009 measured the settle/limit-cycle crossover between `e = 0.70` and
  `e = 0.75`; if `solver-surgeon`'s relax pass (T016) moves it, update the bound and say so.
- **No sinking, no jitter (§4)** — a resting box's penetration stays under the declared slop and
  its per-step position delta falls below a hard bound. Assert the bound, not "looks stable".
- **Rolling, not sliding (§4)** — a disc on a slope above `atan(μ)` rolls (compare `ω·r` against
  contact-point velocity); below the friction angle it stays put. Make it a property over ~12
  angles, not one example. This single test catches most friction sign and torque-arm errors.
- **Stack settle** — ten boxes: every body asleep or below a velocity floor within a stated number
  of steps, no body's x drifting past a stated bound. **If this fails, that is a `solver-surgeon`
  defect, not a tolerance to loosen.**
- **Sleep integrity (D007)** — *no body is ever asleep with non-zero velocity*, asserted globally
  over a long multi-body run. This is the oracle I promised instead of an in-module guard, because
  it catches the bug wherever it originates rather than hiding a pipeline fault.
- **Sensors, rules, events, joints** — every `EventName` fires with a correct payload; all six
  `RuleAction`s have an effect observable through the public API; rigid vs soft distance joints
  behave differently and both converge; revolute motor reaches speed and limits hold.
- **Anti-tunnelling** — a small fast body against a thin wall at a speed that would cross it in one
  step must not pass through. Note the known limitation in `TRAPS.md`: there is no *angular*
  sweeping, so do not assert a spinning thin plank cannot tunnel — assert the linear case and
  record the gap.
- **API conformance (§2)** — the exported surface name by name, and that the module imports
  cleanly in bare Node with no DOM.

### Three warm-start properties routed to you from the T009 gate

`test/core/solver/**` is in your boundary for these alone. Read **D024, D025, D026**. All three are
cases where the implementation is correct and a forbidden alternative passes all 426 tests.

- **D024 is the important one and it belongs in `test/oracle/` as a physics property, not just a
  unit test**, because it is observable through the public API: warm starting must survive a body
  being removed. T009's acceptance criterion said warm starting "matches on `(uid, uid, fid)`,
  never body index" and only the *write* side was pinned — switching the **read** in
  `prepareContacts` to body indices passes everything, and a five-box stack with a lower-indexed
  body removed beneath it goes from 0.00136 m to 0.02791 m deepest overlap over 120 sub-steps,
  5.6x `linearSlop`. Bodies are removed by the `destroy` rule action, by the UI delete, and in
  `07-domino-rules`, so this is live. Write it as: build a stack, let it settle, `removeBody` one
  underneath, assert the deepest overlap over the next 120 steps stays under a stated bound.
- **D025**: `warmStartKey`'s injectivity test samples a 7x6x6 grid and therefore cannot detect a
  wrong field scale — two wrong scales both survive because their colliding partners are not in
  the sample. The packing is also exactly saturated (`MAX_UID * UID_B_SCALE = 2**32 =
  UID_A_SCALE`), so one more uid bit silently aliases two contacts onto one accumulator. Replace
  sampling with a **structural** assertion on the scale relationship.
- **D026**: `importWarmStart` storing the caller's object rather than a copy survives. It matters
  at `loadScene` — a world importing from parsed scene JSON would have the solver mutating the
  scene's own objects every sub-step. Add the mirror of the existing export-copy assertion.

### Two test bodies routed to you from the T016 stability pass

`solver-surgeon` found both and was explicitly forbidden from fixing either — it may not author or
weaken a test that measures its own work. Both are in your boundary.

**1. The skipped ten-box settle test needs a *body*, not an un-skip.**
`test/core/islands/sleep.test.ts`'s skipped test currently contains `expect(true).toBe(false)` — a
placeholder. T006 wrote it that way deliberately so it could not rot into a false green, and T016
correctly refused to un-skip a test that would simply fail. Write the real one. Measured values
from the shipped tree, after the stability pass:

- ten 1x1 boxes placed touching from `y = 0.5` on static ground reach a 31-consecutive-sub-step
  window under both `SLEEP` tolerances at **sub-step 134 (2.233 s)**
- deepest overlap over sub-steps 60–600: **0.001042 m** (79% under `linearSlop`)
- lateral excursion: **0.0299 m** · tilt: **0.00459 rad** · top box: **9.49574 m** (placed 9.5)

T016's guidance, which I am passing on as-is: **a bound of 150 sub-steps has 1.12x margin** and
matches what `test/core/solver/stack.test.ts` uses; **a bound of 120 — the literal "within 2 s" in
the test's own title — would be red and must not be written.** The title says 2 s and no §4
requirement asks for that; rename it rather than writing a bound you know fails.

**2. Two exact-float-zero assertions in `test/core/solver/friction.test.ts` pass by luck.**
The "stays put below / just below the friction angle" tests assert `expect(m.speed).toBe(0)`. They
hold on the shipped configuration, so T016 changed nothing — but they die under **five of its
sixteen** mutants, every one a solver reordering or iteration change rather than a physics error.
Reconstructed at 24+1 sweeps the speeds measure **1.42e-17** and **3.25e-18** m/s. The next tuning
pass will trip them. Replace with a bound many orders under `SLEEP.linearTolerance` (`< 1e-12`),
which is still far stronger than anything physical. `TRAPS.md` warns about exact-zero float
assertions twice; this is the instance.

### Added mid-task: a penetration bound that will bite you (D029)

`scene-author` measured that a **rolling** circle at 4.58 m/s rests at **0.016982 m** of overlap —
3.4x `COLLIDE.linearSlop` — where `02-stack`'s resting boxes sag at most 4.24 mm. Nobody knows why
yet; `solver-surgeon` is investigating under T018.

So: **a penetration-bound oracle written against `linearSlop` alone will fail on a fast rolling
body.** Either write a separate, justified bound for that case and say in a comment that it is
3.4x slop and currently unexplained, or wait for T018's answer. Do **not** quietly widen the single
bound to 3.4x slop to cover both — that would hide the resting-box property, which is the one §4
actually requires ("neither visible sinking nor jitter").

### Rules specific to you

- **Prove each oracle can fail.** Break the thing it tests — flip a sign, zero a term — in a
  scratch copy **outside the repo**, confirm red, revert. Say in your handoff which oracles you
  verified this way. A test that cannot fail reads as coverage and is worse than nothing; D004,
  D008 and D011 all exist because that verification was skipped.
- **Never mutate the working tree.** A `git add -A` of mine once swept an in-tree mutation into
  HEAD as shipped code. Scratch copies only.
- **You do not fix the implementation.** A red oracle becomes a `factory/state/DEFECTS.md` entry
  with a minimal repro command, the measured number, the expected number and a severity. Keeping
  that separation is what stops tests being tuned until they pass.
- **Budget: the whole suite under 30 seconds** — the gate runs it on every handoff. Use the minimum
  step count that shows the property.

## Acceptance

- [ ] `node factory/gates/gate.mjs oracle --task T014` exits 0
- [ ] Every property above has a file; each tolerance has a comment stating its derivation
- [ ] Determinism and round-trip use raw-double comparison (`Object.is`), never `toBeCloseTo`
- [ ] Roll-vs-slide is a property over multiple angles, not a single example
- [ ] The D007 sleep-integrity invariant is asserted globally
- [ ] Each oracle verified able to fail, by mutation in a scratch copy outside the repo; the list
      is in your handoff
- [ ] Suite runs in under 30 s; state the measured time
- [ ] D024 written as a public-API oracle (stack + removal + overlap bound), D025 as a structural
      key-scale assertion, D026 as the import-copy mirror — each verified to kill its mutant
- [ ] The ten-box settle test has a real body with a justified bound (not 120 sub-steps), and is
      un-skipped and passing
- [ ] The two `toBe(0)` friction assertions replaced with justified bounds, with the measured
      1.42e-17 / 3.25e-18 figures in the comment
- [ ] Any failure is filed as a defect with a repro, not worked around

## Handoff — invariant-engineer — 2026-12-04T05:50:00Z
**Result**: DONE
**Gates**: `GATE_RESULT PASS :: boundaries:PASS seals:PASS constraints:PASS invariants:PASS build:PASS`
**Files touched**:
- `test/oracle/harness.ts` (new) + 14 new `test/oracle/*.test.ts`
- `test/core/islands/sleep.test.ts` (the skipped ten-box test replaced with a real body + one more)
- `test/core/solver/friction.test.ts` (the two `toBe(0)` assertions)
- `test/core/solver/warmstart.test.ts` (D025 structural, D026 import-copy mirror)
- `factory/state/DEFECTS.md` (D032, D033, D034 filed)

**What I did**:
- Built `test/oracle/` as 14 files, one property each, **94 tests**, against the §2 surface only.
  Two tuning objects are imported where the engine's own declared tolerance *is* the
  specification; nothing else from `src/core/**` is touched. Every tolerance has its derivation
  and the regression it is meant to catch in a comment beside it.
- Deliberately disjoint from `runtime-probe.ts`: it already covers 200-step bit-identity and the
  90/120 round-trip, so the oracle goes past it — 900 sub-steps, four round-trip moments including
  one with the pile asleep, 300 further sub-steps, plus three failure modes the probe's scene
  cannot reach (a different `step()` call shape, a different construction call order, a partially
  matured sleep timer).
- **Restitution written per ADR-013, not per the older brief.** Two-sided closed-form bound on the
  per-bounce apex recurrence, plus "`e <= 0.70` settles to exactly zero". The test body is a
  **disc**: a box at `e = 1` tumbles (measured `omega = 14.5 rad/s` after 20 bounces) and its apex
  sequence has no honest tolerance.
- **D024 written as a public-API physics property** — overlap derived from `bodies()` alone, four
  tests including the `destroy`-rule path and a round-trip after the removal. D025 as a structural
  assertion on the scale relationship with the bounds *recovered from `warmStartKey`* by
  differencing rather than restated. D026 both as the unit mirror and as its §2 consequence.
- Replaced the skipped ten-box settle test with a real body running the whole sub-step plus
  `updateSleep`, bound **150** sub-steps (measured 134), renamed so its title no longer says 2 s.
  Replaced the two `expect(m.speed).toBe(0)` friction assertions with `< 1e-12`.
- **Mutation-verified all 35 mutants in a scratch copy outside the repo** (table below). Three
  survivors on the first pass were real gaps in my suite and are now fixed and re-killed.
- Filed **D032** (anti-tunnelling fails at the speeds §4 is about — a red oracle, kept as two
  executing `it.fails`), **D033** (the documented 0.78 restitution crossover is 0.760-0.765),
  **D034** (the position pass is bit-identically inert for every resting/stacked configuration).
  I fixed none of them.

**Numbers**:
- Oracle suite: **94 tests in 15 files, 2.4-2.9 s** wall (`real 3.2-3.5 s` including vitest
  start-up), measured twice on an idle i9-9880H. Budget was 30 s. The `invariants` gate reports
  5.5 s including its own `npx` start-up. The most expensive file is `tunnelling.test.ts` at 1.6 s
  (it runs 60 phases per speed); everything else is under 600 ms.
- Ten-box stack through §2: every box asleep at sub-step **134** (2.233 s); peak overlap
  **0.000990 m**, steady **0.000740 m** (15% of `linearSlop`), lateral **0.0299 m**, tilt
  **0.00459 rad**, top box **9.49576 m** from a placed 9.5. Identical through the solver harness.
- D024, ten boxes, spare body removed at sub-step 60, worst overlap over the next 120:
  **7.396e-4 m** shipped against **1.109e-2 m** with the read side keyed by index — 15x, and
  2.22x `linearSlop`. Ratio against the overlap just before the removal: 1.05 vs 15.8.
- Free fall vs the semi-implicit Euler closed form `y_n = h(n v0 + g h n(n+1)/2)`: worst
  **8.5e-14 m** over 300 sub-steps. Against the *continuous* form: 0.47% — that gap is the
  integrator and is asserted to be present, so a future integrator change fails loudly.
- Two-body momentum drift with no gravity or friction: **exactly 0** over 200 sub-steps.
- Rolling disc: `alpha` within **0.20%** of `2 g sin(a) / 3 r` at 60, 120 and 240 sub-steps; slip
  ratio **0.0063-0.0068** across all twelve angles from 27.5 to 56 degrees (spread factor 1.08).
- `e = 1` disc: per-bounce apex / recurrence ratio in **[0.99863, 1.00338]** over 15 bounces.
- Resting box: peak penetration **1.07e-11 m**, per-sub-step motion **exactly 0** after sub-step
  60, asleep at 31.
- Deep-overlap recovery (two boxes spawned 0.3 m overlapped, gravity off): 0.17985 / 0.02658 /
  0.00501 / 0.00500 m at 1 / 5 / 20 / 240 sub-steps. With `positionIterations: 0`: **0.30000 at
  every sample**. At 10x slop: 0.05000.
- Rigid distance joint: **2.22e-16 m** worst length deviation over 900 sub-steps, unchanged under
  a 10x gravity load with a 50x density bob. Soft at 2 Hz: 0.1047 m (damping 0), 0.0675 m
  (damping 1); late-window band 0.01042 / 0.00861 / 0.00568 m at damping 0 / 0.3 / 1.
- Revolute motor reaches `angularVelocity === 3` to the bit; limit overshoot **0** driven by a
  motor and **3.06e-6 rad** when a falling arm lands on the stop.
- Interval rules fire on sub-steps **16, 31, 46, …** — period exactly 15, first one one sub-step
  "late" for the same float-accumulation reason sleeping lands on 31 rather than 30.

**Mutation verification** — 35 mutants, each applied to a copy of the tree in
`$SCRATCH/mut` (never the repo), run with `--no-cache`, then reverted. **34 killed.**

| # | mutation | killed by |
|---|---|---|
| M01 | `Math.random() * 1e-12` added in `integrateVelocities` | determinism (4 tests) |
| M02 | `WORLD.maxSubSteps` 8 → 4 | determinism (`step(8h)`) |
| M03 | a `-0` emitted into `BodyState.velocity.x` | determinism (2 tests) |
| M04 | `serialize()` drops the warm-start cache | round-trip (6) |
| M05 | `serialize()` drops the sleep timers | round-trip (3) — **gap found and fixed** |
| M06 | `serialize()` drops the touching set | round-trip (1) — **gap found and fixed** |
| M07 | D026: `importWarmStart` stores the caller's object | warmstart unit (1) |
| M08 | gravity integrated at `0.999h` | conservation (1) |
| M09 | contact impulses apply no torque to B | conservation + rolling (4) |
| M10 | B receives 1% more impulse than A gives | conservation (3) |
| M11 | restitution target zeroed | restitution (4) |
| M12 | restitution 5% hot | restitution (4) |
| M13 | `restitutionThreshold` 0.5 → 0.01 | restitution (3) |
| M14 | `positionIterations` 3 → 0 | resting (2) — **gap found and fixed** |
| M15 | `linearSlop` 10x | resting (2) — **gap found and fixed** |
| M16 | `velocityIterations` 24 → 4 | stack settle (3) |
| M17 | D007: sleeping no longer zeroes `vx` | sleep integrity + islands unit (5) |
| M18 | `timeToSleep` → 1e9 (nothing sleeps) | sleep/stack/resting (9) — the anti-vacuity guard |
| M19 | **D024**: warm-start READ keyed by body index | warm-start-removal (all 4) |
| M20 | warm starting disabled | warm-start + stack (7) |
| M21 | **D025**: `UID_B_SCALE` 2^13 → 2^14 | warmstart unit (1) |
| M22 | **D025**: `MAX_UID` 2^19 → 2^20 | warmstart unit (2) |
| M23 | `contactBegin` on manifold existence | events (1) — **gap found and fixed** |
| M24 | sensors solved as contacts | events (3) |
| M25 | `setMaterial` action a no-op | rules (1) |
| M26 | `destroy` action a no-op | rules + warm-start (2) |
| M27 | `stiffness` ignored (soft becomes rigid) | joints (3) |
| M28 | revolute limit constraint skipped | joints (2) |
| M29 | motor impulse not warm-started | **SURVIVED my oracle** — see below |
| M30 | `speculativeMargin` → 0 | tunnelling (1) |
| M31 | `BROAD.sweepFactor` → 0 | tunnelling (1) |
| M32 | friction cone halved | friction unit (2) — the replaced `toBe(0)` assertions |
| M33 | friction cone removed | friction unit + rolling (6) |
| M34 | `bodies()` in reverse order | api conformance + determinism (1) |
| M35 | default gravity −9.81 → −9.8 | api conformance (1) |

**M29 is the one survivor and I am reporting it rather than papering over it.** Dropping
`js.jMotor[k]` from the joint warm-start changes nothing observable through §2 at the shipped
iteration count — the motor still reaches its commanded speed and the limits still hold, because
the constraint re-converges within one sub-step. It **is** killed by
`test/core/joints/revolute.test.ts` (3 failures), which is outside my boundary and is the right
place for it: it is a convergence-rate property, not a §2 promise. I did not weaken my oracle to
reach it.

**The four gaps mutation testing found in my own suite**, because the lesson generalises:
1. **M05 / M06** — the §3 round-trip was comparing §2 state, and both the sleep *timer* and the
   *touching set* are invisible there. A timer-less copy is bit-identical until the moment the
   original falls asleep (measured: sub-step 31 vs 51), and a touching-less copy only diverges in
   **score**, via re-fired `contactBegin` re-triggering contact rules. Both now have a dedicated
   test; both needed a specific moment (timer: save mid-timer at sub-step 20; touching: save while
   the pile is still **awake** — a sleeping pile produces no manifolds, so the mutant survives
   against a settled one).
2. **M14 / M15** — see D034. Every bound in the first `resting.test.ts` was a multiple of
   `SOLVER.linearSlop`, which cannot detect a change to `linearSlop`, and no resting or stacked
   body ever penetrates far enough for the position pass to act at all (bit-identical with
   `positionIterations: 0`). Fixed with deeply-overlapped bodies and **absolute metre** bounds.
3. **M23** — `contactBegin` on manifold existence survived a crate dropped from 1.5 m, because at
   0.09 m per sub-step it is already overlapping when the first manifold appears. The speculative
   band is only visible with a small gap and a slow approach: 0.015 m released from rest fires at
   sub-step 3 with impulse 0.081 shipped, and at sub-step 1 with impulse **0** mutated.

**What is not done**:
- D032, D033 and D034 are filed, not fixed — that separation is the role.
- D032's two `it.fails` tests mean the §4 anti-tunnelling SHOULD is **recorded as failing, not
  satisfied**. They are executing tests, so fixing D032 turns them red; the comment says to delete
  the `.fails` at that point. I chose `it.fails` over `it.skip` deliberately: a skip lets the fix
  land unnoticed, which is how the T006 placeholder nearly rotted.
- No **angular** tunnelling assertion, per ADR-010 and the brief. The spinning-plank test asserts
  only finiteness and that the obstacle does not move; the gap is recorded, not tested.
- `test/core/joints/**` and `test/core/world/**` are outside my boundary, so M29's home and the
  D031 items stay where they are.

**Requests**:
- **`solver-surgeon`**: D032 (make the speculative band speed-dependent —
  `sep <= max(speculativeMargin, closingSpeed * h)` — rather than raising the constant), D033
  (correct 0.78 → 0.76 in `src/core/solver/tuning.ts` and
  `test/core/solver/restitution.test.ts`'s comment, and state which body it is about: the
  crossover is 0.76 for a 1x1 box, 0.71 for a 0.5 m disc, and moves with surface friction),
  D034 fact 1 (fold "bit-identically inert for resting and stacked configurations" into the
  `positionIterations` comment).
- **`spec-auditor`**: `STATUS.md` must report the §4 anti-tunnelling SHOULD as **partial** with
  D032's measured envelope. It must not be claimed. The §4 restitution claim must be the two-sided
  bound from ADR-013, not "energy is conserved".
- **orchestrator**: append D034 fact 2 to `TRAPS.md` — *a tolerance written as a multiple of a
  constant cannot detect a change to that constant*. It cost me a whole second pass on
  `resting.test.ts` and it will catch the next person.
- **orchestrator / `scenes-1`**: `test/scenes/08-stress-300.test.ts`'s step-time assertion is
  **wall-clock and not concurrency-safe**. My first `oracle` gate run went
  `build:FAIL` on it at `pourP95 = 23.70 ms` against a 16.67 ms bound while my mutation sweep was
  running; re-run alone on the same machine it reports 3.22 ms and passes, and the full gate then
  went green. That is a `FAIL (not attributable)` waiting to hit whichever specialist happens to
  gate while a peer is busy — PROTOCOL §4a says gates measure the tree, and this one measures the
  *machine*. It should be skipped unless an env var is set, or assert a work proxy rather than
  milliseconds.
- **ADR-010** needs the D032 correction appended to its Consequences: the swept-AABB half is
  load-bearing and verified; the "stops at 30 m/s" claim is false.

**Traps**:
- **A settled, asleep pile is invisible to half the properties you want to test.** A sleeping
  island produces no constraints and no manifolds, so after it sleeps: the overlap is frozen
  (D024's mutant is undetectable — measured identical to the bit at 240 sub-steps of settling,
  against 15x worse at 60), no `contactBegin` can re-fire (M06 survives), and `islands.count`
  drops back to one-per-body because every both-asleep pair is filtered out. **Any oracle about
  the solver must take its measurement while the bodies are still awake.** Ten boxes stay awake
  until sub-step 134; five placed exactly touching are asleep at 31.
- **Boxes placed exactly touching never load their contacts.** A perfect stack starts in
  equilibrium and sleeps on sub-step 31 having barely moved, reporting a peak overlap 1.8x
  *smaller* than the same pile dropped from a 0.05 m gap. If you are measuring the solver, leave a
  gap.
- **A box is the wrong body for a restitution test and a disc is the wrong body for a stays-put
  test.** A box at `e = 1` tumbles and dumps linear energy into rotation (apex/recurrence ratios
  0.17 to 0.99 — pure noise); a disc under a tangential body force rolls forever because there is
  no rolling resistance, so eight discs in a uniform field never sleep while eight boxes all do.
  Pick the body that has no extra degree of freedom for the property you are measuring.
- **Events are queued during a sub-step and flushed at its end.** `removeBody()` followed by
  reading the log sees nothing; you need one `step()` after any mutation to observe `bodyAdded` or
  `bodyRemoved`. Cost me a wrong "bodyRemoved never fires" conclusion.
- **`setMaterial` cannot change the mass of a body that declared its own `density`.**
  `resolveMaterial` is per field, first *valid* match wins, so a body with `density: 1` switched to
  a density-7 material shows a mass ratio of exactly 1. Pinned in `rules.test.ts` both ways. This
  is the behaviour, not a bug, and it is the first thing that makes `setMaterial` look broken.
- **`Function.length` of `createWorld` is 1, not 0.** A TypeScript `options?` compiles to a plain
  parameter with no initialiser, so the §2 arities are 1 and 2.
- **An apex detector fires once at `e = 0`** — on the position pass pushing a body out of a
  one-slop overlap, recording an "apex" of −0.0067 m. Test for an apex *above* the surface.
- **Vitest's transform cache in a copied tree can make a mutant look like a survivor.** My first
  M05 run reported SURVIVED and the same mutation re-run by hand was killed. `--no-cache` on every
  mutation run; without it, mutation testing silently reports the answer you least want.
- **The `e = 1` closed-form bound is only testable per-bounce from the *measured* previous apex.**
  Compounding the recurrence from apex 0 accumulates to 0.8% over 15 bounces, so a compounded
  bound has to be ~10% and is much weaker; the per-bounce form gets 1%. Both are in the file —
  they catch different things.

**Factory feedback**: my brief carried **two numbers that were wrong**, and both would have become
a false failure or a quietly loosened tolerance if I had trusted them. The crossover (0.78,
measured 0.760-0.765 in three configurations including T016's own harness — D033) and, more
expensively, **the two-sided closed-form bound itself**: ADR-013 §4 says the apex tracks the
integrator recurrence to 0.31%, and it does — *for a disc*. For the 1x1 box T009 and T016 both
measured on, the relax pass added in T016 pulls the apex to 29% of the recurrence by bounce 20 and
the sequence is noise. The brief told me to assert a two-sided bound and the body to assert it on
was not stated, so the obvious reading was red by a factor of three.

The fix is cheap and I would put it in the role definition rather than in briefs: **a measured
number promoted into a brief or a tuning comment must carry its configuration** — shape, drop
height, surface friction, iteration count, and whether it came from the §2 world or the solver
harness. "0.78" is not a fact; "0.76 for a 1x1 box dropped 0.1 m on ground at friction 0.3,
judged by `asleep` within 120 s" is. Three of the four corrections already in `TRAPS.md`'s trust
rule are of exactly this shape, and the trust rule tells me to reproduce a mechanism before
building on it — but it says nothing about reproducing a *number*, which is the thing briefs
actually carry. Two of my three defects are configuration-stripped numbers.

Second, smaller: the brief's "prove each oracle can fail" is the single highest-value instruction
in it — three of my fourteen files had a real hole that only mutation found, and one of those holes
(bounds expressed as multiples of the constant under test) is a mistake I would have repeated
forever. It deserves to be stated with its method, not just its requirement: scratch copy outside
the repo, `--no-cache`, and *fix the oracle rather than the mutant list* when something survives.
