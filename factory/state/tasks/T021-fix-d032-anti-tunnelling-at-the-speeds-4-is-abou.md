---
id: T021
title: Fix D032 anti-tunnelling at the speeds §4 is about
stage: stability
owner: solver-surgeon
status: done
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

## Handoff — solver-surgeon — 2026-12-04T05:18:12Z

**Result**: DONE

**Gates**: `GATE_RESULT PASS :: boundaries:PASS seals:PASS constraints:PASS unit:PASS api:PASS invariants:PASS`

Recorded for the history, because it is the one thing I could not fix myself: when I finished the
work this read `seals:FAIL`, on a single unauthorised line —
`T014: sealed file CHANGED without a new attempt — test/oracle/tunnelling.test.ts`. Every other
`seals` line read `authorised — claimed by open task T021; re-seal after it passes`. The oracle
edit is required by this task's own Acceptance and this task's `allowed:` did not cover it, so I
reported it rather than widening my own boundary or reopening T014. The orchestrator resolved it
and the stage is green at `81d832b`. See `## Factory feedback` for how to catch it at authoring
time.

**Files touched**:
- `src/core/world/substep.ts` **(new)** — the micro-step rule and its derivation
- `src/core/world/pipeline.ts` — `subStep` becomes `n` × `microStep`
- `src/core/world/tuning.ts` — `tunnelSafeFraction: 0.25`, `maxMicroSteps: 16`
- `test/core/world/substep.test.ts` **(new, 8 tests)**
- `test/oracle/tunnelling.test.ts` — `.fails` removed, boundary re-recorded
- `src/core/solver/tuning.ts`, `src/core/solver/contacts.ts` — D033, D034 (comments only)
- `test/core/solver/restitution.test.ts`, `test/core/solver/contacts.test.ts` — D033 (comments only)

**What I did**:

- **Disproved half of the brief's diagnosis before building.** The 9 m/s failure is not only a
  one-step skip. Traced: the sample before entry sits at `sep = 0.045 m`, **5 mm outside**
  `COLLIDE.speculativeMargin`, so no manifold exists; the next sample is past the wall's mid-plane,
  where `polygonCircle`'s argmax picks the **far** face — the normal points *with* the motion and
  the contact has nothing to resist. Two failures compounding, which is why it is 4/60 phases and
  not 20/60, and why it is non-monotonic in phase. D032's own proposed fix (a speed-dependent
  speculative band) would also have worked, but `narrowphase.ts` is outside this boundary.
- **Built the brief's sketch first and it broke three things.** "Largest `|v| * h` across awake
  dynamic bodies against the smallest relevant shape extent" fixed the tunnelling and broke
  `test/oracle/conservation.test.ts` (free-fall closed form, 1e-11), `test/scenes/01-projectile`
  (same cause) and `07-domino-rules` (score 26 against 27). A free-falling body in open space
  cannot tunnel through anything, and sub-stepping it moves it off the semi-implicit Euler
  recurrence the oracle pins.
- **Shipped rule reads the count off the swept pair list**, per pair, from the **relative**
  velocity against `0.25 * (minWidth(a) + minWidth(b))`, floored by `speculativeMargin`. Sound
  because pairs swept at the full `h` are a superset of pairs at `h / n`. Result: all eight shipped
  scenes and both 300-body piles never ask for more than one micro-step, so they are bit-identical.
- Two independent sufficient conditions back the rule (full derivation in `substep.ts`): travel
  under the margin is rigorous (separation falls by at most `travel` per micro-step, so a sample
  must land in `[0, margin)` and the solver stops the body *at* the surface); travel under half the
  crossing width guarantees a penetrating sample lands in the half where the normal is still
  correct. The second is the mechanism behind D032's measured `0.45 * crossingWidth` envelope, and
  0.25 of a pair's summed minimum width is 2x conservative against it.
- `shapeMinWidth` is the minimum over **edge normals**, not the AABB — rotation-invariant, so it is
  a property of the `Shape` and memoised in a `WeakMap` keyed on the shape (not the body index,
  which shifts on removal).
- `steps++` and `bus.flush()` stayed per sub-step, not per micro-step. Everything inside a
  micro-step measured in *time* (`updateSleep`'s timers, `evaluateIntervalRules`) gets `h / n` and
  accumulates to the same `h`.
- Resolved **D033** by finding why both documented figures were partly right, and reproduced
  **D034** exactly. Both are documentation-only; details below.

**What is not done**:
- `test/oracle/tunnelling.test.ts` needs re-sealing (orchestrator; see `## Requests`).
- `factory/state/DEFECTS.md` deliberately untouched — T023 is `ready` and claims it, and I would
  have been racing `spec-auditor` for the status bookkeeping. D032 → closed; D033 → closed with the
  correction below; D034 → closed as documented, no code change.
- `ADR-010`'s Consequences section still describes speculative contacts as the whole mechanism.
  `factory/decisions/**` is orchestrator-owned.
- **No browser measurement.** Every timing below is bare Node via `tsx`, not in-page. See the
  caveat under `## Numbers`.
- Angular tunnelling is still uncovered, exactly as ADR-010 accepts. A fast-*spinning* plank
  carries no relative linear velocity, so `microStepCount` returns 1 for it by construction. The
  oracle's angular test still asserts the limitation rather than the requirement.

**Numbers**

*(1) Step time — raw, un-derated, this machine (Intel i9-9880H, MacBookPro16,1 = the §5 target).
7 interleaved A/B repetitions, median of the per-run p50s. `p50` of `performance.now()` around
`w.step()`, sub-steps 30–300.*

| configuration | before p50 | after p50 | Δ | after, % of 16.67 ms |
|---|---|---|---|---|
| 200-body pile | 0.97 ms | 1.06 ms | +0.09 (+10%) | 6.4% |
| 300-body pile | 1.98 ms | 2.19 ms | +0.21 (+11%) | 13.1% |
| `08-stress-300` scene | 1.60 ms | 1.76 ms | +0.16 (+10%) | 10.6% |
| `02-stack` scene | 0.0047 ms | 0.0059 ms | +0.0012 | 0.04% |
| 300-body p95 | 2.30 ms | 2.50 ms | +0.20 | 15.0% |

**Caveat, and it matters for comparing against `browser-qa`'s 2.4 ms / 1.6 ms**: those are in-page
figures and mine are bare Node. My own *baseline* for `08-stress-300` is 1.60 ms against
`browser-qa`'s 2.4 ms, so the two harnesses disagree by ~1.5x on the identical tree. **Do not read
my 1.76 ms as a browser number.** The transferable quantity is the *ratio*: **+10%**, consistent
across all four configurations and both harness-independent. Applied to `browser-qa`'s figure,
`08-stress-300` goes 2.4 ms → ~2.65 ms, 14.4% → ~15.9% of a frame.

**Where the 10% goes, which is the useful fact**: the micro-step histogram is `{1: 400}` for every
shipped scene and both piles — *nothing in any benchmark ever sub-steps*. The entire cost is one
extra `computeAabbs` + `findPairs` per sub-step to make the decision. It cannot be folded into the
first micro-step's own pass: step 4 runs **after** `integrateVelocities`, and sweeping
pre-integration velocities is a different and no-longer-bit-identical world (tried it; it broke
`restitution-energy`). Removing that 10% means finding a cheaper sufficient gate than the pair
list. I tried one — top-two awake speeds against the global minimum shape width — and it does not
fire on `08-stress-300` (`(v1+v2)*h = 0.327`) or the 300-body pile (0.216), so it buys nothing.

*The adversarial case, which the §5 inspector can produce and which no scene does — one body in
`08-stress-300` given a velocity every frame. 3 interleaved reps, consistent to 0.05 ms:*

| drag speed | before p50 | after p50 | after max | after, % of frame |
|---|---|---|---|---|
| 0 m/s | 1.62 ms | 1.83 ms | 3.5 ms | 11.0% |
| 8 m/s | 1.78 ms | 2.03 ms | 6.8 ms | 12.2% |
| 20 m/s | 1.81 ms | 3.67 ms | 7.6 ms | 22.0% |
| 50 m/s | 1.78 ms | 5.04 ms | 8.6 ms | 30.2% |

**Judgement on the §5 60 fps MUST: it holds, and I would land this.** At the 200-body MUST the
solver gives up 0.09 ms. At 300 bodies the step is 13% of a frame against 12% before. Even the
adversarial 50 m/s drag — faster than anything a scene or a user plausibly produces — leaves 70% of
the frame, worst single step 52%. The scaling argument is the reassuring part: cost is flat in
scene size because no scene sub-steps, and the only way to pay more is to *be* a fast thin-geometry
scene, which is the case that was broken before. `maxMicroSteps: 16` is the knob if you disagree —
but at 8 the 45 m/s head-on case tunnels again and the drag table is unchanged, so lowering it
buys nothing. No browser test asserts an upper bound on step time or fps (`08-perf.spec.ts`
reports), so this cannot turn a browser test red.

*(2) Anti-tunnelling, before and after. 60 start phases per speed, thresholds, speed ranges and
phase counts in the oracle unchanged.*

| wall / radius | crossing width | tunnelled from | now clean to | first failure now |
|---|---|---|---|---|
| 0.1 m / 0.05 m | 0.20 m | **9 m/s** (4/60) | **150 m/s** | 160 m/s (8/60) |
| 0.1 m / 0.10 m | 0.30 m | **12 m/s** (3/60) | **180 m/s** | 190 m/s (2/60) |
| 0.04 m / 0.02 m | 0.08 m | **6 m/s** (8/40) | 90 m/s | 120 m/s (5/40) |
| two dynamic circles, head-on | — | **9 m/s** (22/40) | 60 m/s closing | 90 m/s (10/40) |
| 45° diagonal, box and circle | — | **18 m/s** (14/40) | 60 m/s | — |
| 0.1 m wall vs dynamic 0.04 m plate | — | **9 m/s** (11/40) | 90 m/s | 120 m/s (5/40) |

Peak transient penetration also *improved* at every speed: 8 m/s 9.3 cm → 2.6 cm; 30 m/s into a
0.5 m wall 45.6 cm → 10.8 cm. The remaining boundary is where `maxMicroSteps` runs out and it is
asserted, not hidden: the oracle now pins `phases(180) === 0` and `phases(220) > 0`.

Envelope as a function of the cap, for whoever retunes it (head-on dynamic pair / 0.1 m wall):
cap 2 → fails at 9 / 30 m/s; cap 4 → 18 / 60; cap 8 → 45 / 120; **cap 16 → 90 / 190**;
cap 32 → clean past 120 / 400.

*(3) Determinism and the §3 round-trip — how the sub-step count is guaranteed pure.*

`microStepCount` reads only `st.s.flags/vx/vy/shape`, `st.pairs` and `st.h`. No clock, no counter,
no accumulator, no `st.steps`. It is a **maximum** over the pair list, and `Math.max` over floats
is order-independent, so pair-list order cannot change the answer. Nothing it derives is stored, so
**nothing new had to be serialised** — which is the whole reason I chose a derived count over the
brief's "accumulator and any derived sub-step state must round-trip".

Verified, not reasoned:

| check | result |
|---|---|
| 8 shipped scenes, 600 sub-steps, every double + score + steps + sleep flag | **bit-identical** to the pre-change tree |
| two identical worlds, 300 steps, sub-stepping throughout | bit-equal |
| `serialize` → `loadScene` **after every sub-step** for 60 sub-steps vs reference | bit-equal |
| `step(1/60)` accumulator path vs `step()` path, 120 steps | bit-equal |
| `runtime-probe` | **11/11 PASS** |
| the determinism world really sub-steps (not a vacuous test) | histogram `{1: 297, 2: 1, 4: 1, 8: 1}` |

*(4) Regression figures — all measured before and after on the same machine, not inferred.*

| figure | documented | before | after |
|---|---|---|---|
| ten-box first-all-asleep | 134 | 134 | **134** |
| peak stack overlap | 0.001042 m (brief) | 0.0009903162330 | **0.0009903162330** |
| steady stack overlap | — | 0.0007395572531 | **0.0007395572531** |
| lateral excursion | 0.0299 m | 0.0299054 | **0.0299054** |
| tilt | 0.00459 rad | 0.00459138 | **0.00459138** |
| top box height | 9.49576 m | 9.495759190 | **9.495759190** |
| `e = 1` disc, 15th apex | — | 2.430625000 | **2.430625000** |
| `e = 1` apex / recurrence ratio, 15 bounces | within 1% | [0.998634, 1.003383] | **[0.998634, 1.003383]** |
| restitution crossover, box, friction 0.3 | 0.78 → see D033 | 0.760 settles (365), 0.765 never | **identical** |
| disc crossover, friction 0.3 | — | 0.710 settles (381), 0.715 never | **identical** |

**The brief's 0.001042 m is stale.** The oracle header and D034 both say 0.000990, and 0.000990 is
what the tree gives before and after. Worth correcting wherever 0.001042 came from.

*(5) D033 — neither 0.78 nor 0.76 is the whole answer, and that resolves a contradiction.*

Re-measured in this module's own harness, `vy === 0`, 7200 sub-steps, highest `e` reaching rest:

```
friction 0.3:  0.760 settles (sub-step 345), 0.765 and everything above never
friction 0.5:  0.765 settles (4377), 0.770 and 0.775 never, 0.780 settles (1309), 0.790+ never
```

**The boundary is non-monotonic in `e`, and 0.78 is an island above it at friction 0.5.** That
explains something nobody had reconciled: `test/core/solver/contacts.test.ts:224` asserts
`dropped(0.78)` reaches `vy === 0` and **passes**, while `test/oracle/restitution-energy.test.ts`
records as an `it.fails` that 0.78 never settles. Both are correct in their own configuration, and
the island is exactly how a scan produced 0.78 as "the crossover".

So: the **monotone** boundary is **0.76** (1x1 box, ground friction 0.3) and 0.78 was wrong as a
crossover. Corrected in `src/core/solver/tuning.ts`, `src/core/solver/contacts.ts`,
`test/core/solver/restitution.test.ts` and `test/core/solver/contacts.test.ts`, each time **with
the configuration attached** and the non-monotonicity named, because a bare number here gets
re-measured as wrong again. T016's decision (4 relax sweeps) is untouched — the 0.70 → 0.76 gain is
real and is why the pass exists. D033's `it.fails` in the restitution-energy oracle still passes
and I left it alone: it is about the §2 world at friction 0.3, where 0.78 genuinely never settles.

*(6) D034 — reproduced bit-for-bit, documentation only, no code change.*

`positionIterations: 0` against the shipped `3`:

| configuration | shipped | `positionIterations: 0` |
|---|---|---|
| single resting box, 300 sub-steps | `cy = 0.49999999998934835` | **identical, every double** |
| four-box pile from a 0.05 m gap, 400 sub-steps | — | **identical, every double** |
| ten-box stack, first-all-asleep | 134 | **134, identical state** |
| two boxes spawned 0.3 m overlapped, 20 sub-steps | 0.00501 m | **0.30000 m — no recovery at all** |
| same, 240 sub-steps | 0.00500 m | **0.30000 m** |

Conclusion: **real redundancy for resting configurations, and emphatically not dead code.** The
biased velocity solve plus the speculative limit already hold `sep >= -slop` in anything that
reaches rest, so the pass has nothing to correct there and the whole of §4's "no visible sinking"
is earned by the velocity solve. The pass is the *only* thing that recovers a badly initialised
scene — which the §5 UI and hand-authored JSON produce routinely. Folded into the
`positionIterations` comment. Not a removal candidate.

*(7) Tests.* **910 green, 0 failing** (899 before + 8 new `substep.test.ts` + the 3 tunnelling
tests that were red/`.fails`). **I weakened nothing**: no tolerance widened, no speed range
narrowed, no phase count reduced, no test skipped or deleted. The two `.fails` are now plain `it`
with **byte-identical assertions**. One test had to change its numbers —
`records the measured boundary`, which asserted the *defect* (`phases(12) > 0`, `phases(18) > 20`);
by its own comment that is the test designed to go red on a fix. It now records the new boundary
and the far side of the cap.

**Requests**

- ~~**orchestrator** — authorise `test/oracle/tunnelling.test.ts` and re-seal.~~ **Done**; the
  stage is green at `81d832b`. Left here because the `## Factory feedback` entry refers to it.
- **orchestrator** — `world.md`'s invariant "`step()` with no argument runs **exactly one** fixed
  sub-step" is still true of everything observable (`stats().steps`, `state.steps`, one `flush()`
  per `step()`), but a sub-step is now internally `n` micro-steps. That wants an amendment
  sentence, and the Conventions pipeline list wants "the order below is one *micro*-step".
- **orchestrator** — `ADR-010` Consequences needs the sub-stepping addition; its "a body arriving
  at 30 m/s therefore stops at the surface" is now true, by a mechanism the ADR rejected
  ("global sub-stepping — a 4x cost on every scene"). The measured answer is that *adaptive*
  sub-stepping costs 0x on every scene that does not need it; the ADR's rejection was of the
  non-adaptive form and is worth saying so rather than looking overturned.
- **orchestrator / core-architect** — `WORLD.tunnelSafeFraction` is a numeric physics constant in
  `world/tuning.ts`, which that contract's "Out of scope" arguably forbids ("a constant here other
  than the §2 defaults and the sub-step cap is in the wrong file"). I read it as an input to the
  sub-step count and therefore part of the cap. Moving it to `COLLIDE` beside `speculativeMargin`
  is a one-line change if you read it the other way.
- **spec-auditor (T023)** — D032 closed, D033 closed with the non-monotonicity correction, D034
  closed as documented. §4's anti-tunnelling SHOULD can be claimed as **met**, with the envelope
  stated: clean at every phase to 180 m/s on 0.1 m geometry, 90 m/s of closing speed between two
  thin dynamic bodies, and **angular tunnelling still uncovered and still reported**, which is the
  one half of the SHOULD that remains a stated limitation rather than a claim.
- **physics-dev / whoever owns `narrowphase.ts`** — the far-face normal flip is still there and is
  now merely unreachable at the speeds a scene produces. A circle whose centre crosses a thin
  polygon's mid-plane in one sample still gets a normal pointing *with* its motion. Sub-stepping
  prevents the sample from happening; it does not fix the narrowphase. A deep-penetration normal
  that preferred the *entry* face would be the structural fix.

**Traps**

- **A sub-step is now `n` micro-steps, and `h` inside the pipeline is `st.h / n`, not `st.h`.**
  Anything added to `microStep` that is measured in *time* must use the `h` parameter, never
  `st.h`, or it runs `n` times too fast in a sub-stepping world. Anything measured in *counts*
  (a per-sub-step budget, an iteration cap, a "once per step" side effect) will fire `n` times.
  `updateSleep` and `evaluateIntervalRules` are correct because they take `h`; the next thing added
  there may not be.
- **`st.steps++` and `bus.flush()` are in `subStep`, not `microStep`.** Moving either one inside
  the loop silently changes `stats().steps`, breaks the §3 `state.steps` round-trip, and fires
  event callbacks mid-sub-step. This is the single most dangerous one-line edit in the file.
- **The broadphase now runs twice per sub-step when `n === 1`**, once to decide and once inside the
  micro-step. That is **not** redundant and the obvious optimisation is wrong: step 4 runs *after*
  `integrateVelocities`, so hoisting the micro-step's pass to reuse the decision pass sweeps
  pre-integration velocities and is a different world. I tried it; it broke
  `restitution-energy.test.ts` while leaving the scenes looking fine, which is the worst way for it
  to fail. The ~10% it costs is the price of that correctness.
- **Do not make the sub-step count a function of the body store rather than the pair list.** It is
  the obvious simplification and it fixes the tunnelling just as well. It also sub-steps a
  free-falling body with nothing in reach, which moves it off the semi-implicit Euler recurrence
  and turns `test/oracle/conservation.test.ts` and `test/scenes/01-projectile.test.ts` red at
  1e-11, and shifts `07-domino-rules`'s score from 27 to 26. `substep.test.ts`'s
  "does not sub-step a fast body with nothing in reach" is the test that catches the regression.
- **A tolerance written against a per-sub-step quantity can no longer assume one integration per
  sub-step.** A body in a sub-stepping world receives `n` gravity increments of `g * h / n` and
  `n` position integrations. The totals agree to the bit only in the sense that the *simulation* is
  more accurate — the doubles are different, deliberately. Any future test that pins a closed form
  must either stay out of the sub-stepping regime or derive the form at `h / n`.
- **`shapeMinWidth` is the minimum over edge normals, not the AABB.** For a long thin diamond the
  AABB extent is 2 m and the minimum width is under 10 cm. Substituting the AABB would silently
  stop the mechanism from firing on exactly the thin rotated geometry it exists for.
- **The restitution settle boundary is non-monotonic in `e`.** Scanning on a 0.01 grid and taking
  "the first `e` that does not settle" gives a different, wrong answer depending on where the grid
  points land — that is how 0.78 got documented. Scan at 0.005 and report the whole band with the
  shape and friction attached. 0.76 (box, friction 0.3) and 0.71 (0.5 m disc) are not the same
  number measured twice.
- **`positionIterations` is inert *bit-identically* for resting and stacked configurations** (D034,
  reproduced). No overlap-based test on a stack can constrain it, so "the stack is unchanged" is
  not evidence the pass is removable. It is the only thing that recovers a 0.3 m spawn overlap.
- **The `seals` gate and the `boundaries` gate disagree about a done task's `allowed:` globs.**
  `boundaries` treats another task's glob as "not this task's problem" and passes; `seals` treats
  the same file as an unauthorised change unless the claiming task is *open*. So a file can be
  inside the boundary gate and outside the seals gate at the same time, and you only find out at
  the end of the run.

**Factory feedback**

- **On the brief instructing work the boundary forbids — a mechanical fix, not "be more careful".**
  The conflict is not in the brief and not in the boundary; it is that the two are written in
  different languages and never compared. The Acceptance section of this brief says
  *"`test/oracle/tunnelling.test.ts`'s two `it.fails` blocks either pass as plain `it` … or remain
  `it.fails`"* — a named path, in an imperative, in a checklist. The `allowed:` list does not
  contain it. **Check `allowed:` against the file paths the brief's own `## Acceptance` section
  names.** Acceptance criteria are where a brief states the deliverable, so a path appearing there
  is a declared intent to change it — which is exactly the signal your deleted tool lacked. Grep
  the Acceptance block for path-shaped tokens (`[\w./-]+\.(ts|md|json|css)`), match each against
  `allowed` + `forbidden`, and fail the task *before* it is dispatched. I would expect that to be
  near-zero false positives, because it only looks where you have already committed to an outcome,
  not at every path mentioned in prose. It would have caught all three occurrences you describe,
  and it would have caught this one at authoring time rather than at the gate.
- Second, cheaper half: **have `seals` run first in the stage order.** It is the 29 ms gate and it
  is the one that found this. Right now it runs after `boundaries` but its result only surfaces at
  the end of a ~30 s run, and more importantly `boundaries` *passing* reads as permission. A
  specialist who saw the seals objection in the first second would have asked before doing the
  work, which is the outcome you want.
- The brief was otherwise the best I have had: it gave me the measurement, the mechanism it
  believed, and explicit permission to disbelieve it — and the mechanism was half wrong in a way I
  would not have looked for if the brief had not flagged "there is something else going on too".
  That sentence is worth keeping as a house style.
- One stale figure to chase: the brief's ten-box overlap of **0.001042 m** does not match the tree
  (0.000990) or the oracle's own header. Whatever propagated it is still propagating it.
