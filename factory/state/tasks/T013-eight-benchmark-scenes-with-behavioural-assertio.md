---
id: T013
title: Eight benchmark scenes with behavioural assertions
stage: scenes
owner: scene-author
status: ready
attempt: 1
base: 6705f1e24c8cd5897d40cfd15a0fb841faf20317
budget: 3
allowed:
  - scenes/**
  - tools/scenes/**
  - test/scenes/**
forbidden: []
depends_on:
  - T012
contracts: []
---

## Brief

Author the eight `SPEC.md` §6 benchmark scenes, plus the per-scene assertion that each one
actually demonstrates the phenomenon its name claims. The filenames are **required exactly**:
`scenes/01-projectile.json` … `scenes/08-stress-300.json`, because the scene menu addresses them
by stem and the automated evaluation uses those stems.

Read `SPEC.md` §3 (scene format) and §6 (the table), then `src/core/index.ts` for the real API,
then `factory/state/TRAPS.md`.

### Author by construction, not by hand

Write generators under `tools/scenes/` that emit the JSON, and commit **both** the generators and
their output. Ten stacked boxes and three hundred poured bodies are not hand-editable, and the
generator is what makes a scene reviewable and regenerable. Keep them deterministic — seed any
scatter from a fixed constant, never `Math.random()`, so regenerating produces a byte-identical
file.

**Hand-authored scenes must have no `state` block.** `serialize()` emits one (ADR-011); authored
scenes do not have one and `loadScene` must work without it. Your eight files are the only test of
that path.

### Numbers you do not have to derive

- `06-attractor`: `fields.md` fixes the radial magnitudes as `strength`, `strength/r`,
  `strength/r²`. For `inverseSquare`, a circular orbit at radius `r` needs tangential speed
  **`v = sqrt(strength / r)`** — T007 pinned this and verified the closed forms numerically
  (`strength = 12` gives `3` at `r = 2` and `0.75` at `r = 4`). Use it rather than tuning by eye.
- `03-ramp-friction`: `atan(0.5) ≈ 26.565°`. So with friction 0.5 the **10° and 25° boxes must
  not slide and the 40° box must**. That is the entire point of the scene — if all three stick or
  all three slide, the scene is wrong even if it loads.
- `04-pendulum`: period `2π√(L/g)`; at L=1 that is ≈ 2.006 s. A distance joint's `length`
  defaults to the *current* anchor distance (`TRAPS.md`), which is what puts the bob at rest
  length on step 0.
- `05-newtons-cradle`: equal masses and **exactly touching** circles, restitution 1.0. If they
  start overlapping the solver pushes them apart on frame one and the transfer is ruined; if
  they start separated you get a cascade instead of a clean transfer.
- Any revolute joint needs **both** `motorSpeed` and `maxMotorTorque` — `maxMotorTorque: 0` means
  off, and §2 gives no default, so a motor without it is bit-identically a no-op (`TRAPS.md`).

### The assertions — `test/scenes/<stem>.test.ts`

This is the half that makes the role worth having. One test file per scene, asserting the named
phenomenon:

| Scene | Assert |
|---|---|
| 01 | trajectory matches the closed-form parabola within a stated tolerance; lands on the ground |
| 02 | all ten boxes still stacked and still after N steps; top box x-drift bounded |
| 03 | **the 10° and 25° boxes are static at the end; the 40° box has slid a real distance** — all three |
| 04 | measured period within a stated % of `2π√(L/g)`; joint length held |
| 05 | the far ball leaves with most of the incident speed; the middle three stay near-still |
| 06 | bodies stay in bounded orbits for thousands of steps — neither escaping nor collapsing |
| 07 | the chain topples; the sensor fires; score changes; a spawn appears; a destroy removes a body — **every rule observed firing**, not merely present in the JSON |
| 08 | exactly 300 dynamic bodies; none escape the container; no NaN after a long run; step time recorded |

For `08`, inject a clock (`{ clock: () => performance.now() }`) to get a real `stepTimeMs` — the
core never reads a clock (ADR-012) and callers outside it must supply one.

### If a scene cannot satisfy its property

**File a defect against the core and say so loudly in your handoff. Do not reshape the scene until
it passes.** If scene 02 only stands because the boxes are 2 m wide and 10 cm tall, that is not a
stack. Use plausible proportions. A stack that will not stand is a `solver-surgeon` task, and
hiding it in scene geometry is the one failure mode this role must not have.

### This machine is the §5 target hardware

`machdep.cpu.brand_string` is `Intel(R) Core(TM) i9-9880H`, `hw.model` is `MacBookPro16,1` — a
2019 16-inch MacBook Pro, which is exactly §5's "2019-era laptop". **Report measured frame and
step times raw; do not derate them.** T016 assumed Apple silicon and applied a 3.5x derate that
its gate had to undo. The solver currently costs 14.5% of a 16.67 ms frame at 200 bodies on a
dense pile, un-derated, so the §5 60 fps MUST has real headroom — but it is yours to spend.

## Acceptance

- [ ] `node factory/gates/gate.mjs scenes --task T013` exits 0 (all eight stems present, parse,
      load, step 600× with no NaN)
- [ ] All eight scenes generated by a committed, deterministic generator under `tools/scenes/`;
      regenerating produces byte-identical files
- [ ] No hand-authored scene contains a `state` block
- [ ] One assertion test per scene, each asserting the phenomenon in the table above
- [ ] `03-ramp-friction` asserts all three ramps individually with the `atan(0.5)` reasoning stated
- [ ] `07-domino-rules` observes every rule *firing*, with at least score, spawn and destroy
- [ ] `08-stress-300` has exactly 300 dynamic bodies and records a measured step time with an
      injected clock
- [ ] Any scene whose property fails is reported as a core defect, not worked around

## Handoff — scene-author — 2026-12-04T05:20:00Z
**Result**: DONE (one core defect found and reported, not worked around — see `## Requests`)

**Gates**: `GATE_RESULT FAIL :: boundaries:PASS seals:PASS constraints:PASS scenes:PASS build:FAIL`

`build:FAIL` is **not attributable to T013** (PROTOCOL §4b). Three failures, all in peers'
in-flight untracked files; `git status --porcelain` at hand-off is exactly
`?? scenes/  ?? src/app/  ?? test/oracle/  ?? test/scenes/  ?? tools/`:

- `tsc --noEmit`: two TS6133 unused-symbol errors, both in **`src/app/`** —
  `src/app/render.ts(303,57) 'f'` and `src/app/sim.ts(30,10) 'createWorldImpl'` (ui-dev / T015).
  My boundary contributes zero typecheck errors.
- `vitest`: 3 failures, all in **`test/oracle/restitution-energy.test.ts`** (invariant-engineer).
- Proof for my scope: `npx vitest run test/scenes test/core` → **52 files, 576 passed, 1 skipped,
  0 failed**. `scenes:PASS` — all eight stems present, parse, load, 600 steps, no NaN.

**Files touched**
- `tools/scenes/lib.ts`, `tools/scenes/generate.ts`, `tools/scenes/0{1..8}-*.ts` (10 files)
- `scenes/0{1..8}-*.json` (8 files, all generated)
- `test/scenes/harness.ts`, `test/scenes/0{1..8}-*.test.ts` (9 files, 47 assertions)

**What I did**
- Wrote one generator module per scene under `tools/scenes/`, driven by
  `npx tsx tools/scenes/generate.ts`. Geometry that *means* something is code, not a literal:
  `03`'s ramp lift is `L/2*sin(theta) + t/2*cos(theta)` so every ramp's foot lands on the ground
  plane, `02`'s centres are `size*(k+0.5)`, `06`'s speeds are `sqrt(strength/r)`. Scatter in `08`
  comes from an LCG seeded `0x5EED`; no `Math.random()` and no clock anywhere in the tools.
- Verified byte-identical regeneration: `shasum -a 256 scenes/*.json`, regenerate, `diff` → no
  change. Hashes are in `## Numbers`. `grep -c '"state"' scenes/*.json` → `0` for all eight, so
  the authored-no-`state` path (ADR-011) is exercised by the whole corpus.
- Every number that could be derived was derived, and the derivation is asserted *before* the
  behaviour it implies: `06` asserts `dv/h == strength/r^2` from one sub-step (3 at r=2, 0.75 at
  r=4, T007's numbers) before asserting the orbits; `03` asserts `tan(10°) < 0.5`,
  `tan(25°) < 0.5`, `tan(40°) > 0.5` before asserting the three outcomes; `01` asserts the
  semi-implicit Euler trajectory to 10 decimals *and* the continuous parabola to the exact
  `g*h*t/2` integrator bias.
- `07` is a causal chain so one run fires all four rules: release domino 0 by `angularVelocity`
  → domino/domino contacts score → last domino enters the static sensor → `r-goal` scores,
  **spawns** and emits → the spawned ball lands on a pad → `r-cleanup` **destroys** it, scores and
  emits. `r-tick` is interval. The test reads the spawned id from the `bodyAdded` event because
  generated ids are not contiguous (TRAPS, T012), and asserts the body is actually absent from
  `bodies()` afterwards, not merely that `bodyRemoved` fired.
- `08` has exactly 300 dynamic bodies (20x15, asserted both from the generator constant and from
  `bodies().filter(finite mass)`), 150 circles and 150 boxes with rotated boxes among them, and
  records step time with `{ clock: () => performance.now() }` injected from the harness. One test
  also pins that **omitting** the clock gives exactly `0` (ADR-012), so the zero is documented
  rather than mistaken for a stub.
- **`05-newtons-cradle` does not reproduce its phenomenon and I did not reshape it.** It is left
  exactly as §6 specifies (five equal exactly-touching circles, `e = 1.0`, one raised). The
  measured shortfall is pinned by passing tests and §6's actual requirement is encoded in two
  `it.fails` blocks, which go **red** the day the core is fixed and must then be promoted to
  plain `it`. Mechanism established by experiment, not inferred — see `## Requests`.

**What is not done**
- `05-newtons-cradle`'s §6 phenomenon. The scene loads, runs, conserves momentum and transfers
  *some* energy, but the far ball leaves with **49.4%** of the incident speed and the middle three
  reach **1.70 m/s**. That is a cascade, not a transfer. Core defect, reported below. Nothing was
  softened in the scene to make a test pass.
- No `DEFECTS.md` entry: that file is outside my `allowed:` globs. The defect is in `## Requests`
  in full, with a repro.

**Numbers**

Scene file hashes (byte-identical across regeneration):
```
9d7a7e86… 01-projectile      88df9924… 02-stack        0974f99f… 03-ramp-friction
942934ec… 04-pendulum        ce3c0a0c… 05-newtons-cradle  e0d87ccf… 06-attractor
8466adea… 07-domino-rules    9bab9661… 08-stress-300
```

| Scene | Measured |
|---|---|
| 01 | lands at sub-step **175**, x = 3.27 m, apex 10.873 m (continuous 10.990 — the 0.116 m gap is exactly `g*h*t/2` at `t = vy/g`). Resting y = **0.233018** → **0.016982 m of overlap, 3.4x `COLLIDE.linearSlop`**, while rolling at 4.58 m/s. Rolling slip 3.4% (`vx` 4.5836 vs `-w*r` 4.7447). Exactly one `contactBegin` in 600 steps. |
| 02 | 0.5 m **cubes**, not slabs. All ten asleep by 600, velocity exactly `0`. Worst sag **4.24 mm**, worst lateral drift **21.8 mm** (top box), top tilt **6.8 mrad**. Bit-stable from step 400 to 1000. |
| 03 | 10° moved **1.43e-8 m**, 25° moved **1.34e-10 m** (both asleep by sub-step 60), 40° slid **7.602 m** and came to rest on the ground. 40° speed at 1 s = **2.55 m/s**, matching `g(sin40 − 0.5cos40) = 2.5503`. Four orders of separation between held and slid. |
| 04 | period **2.00679 s** vs `2π√(L/g) = 2.006067` → **+0.036%**, identical to 5 dp across all 18 measured periods. Joint length error peak **3.2e-7 m**. Amplitude 0.087156 → 0.08528 m over 20 s (**−2.2%**). Periods measured from *interpolated* zero crossings: at 120.4 sub-steps/period, whole-sub-step crossings carry ±0.4% of quantisation on their own. |
| 05 | incident **2.123 m/s** (closed form 2.1425, −0.9%) at sub-step **31**. Far ball **1.0495 m/s = 49.4%**; middle peak **1.70 m/s**. Momentum conserved to 3.3%. |
| 06 | radial deviation **1.04% / 0.74% / 0.56% / 0.36%** at r = 2 / 2.5 / 3 / 4 over **6000 sub-steps** (100 s, 19.5 inner orbits). Zero contacts. Nothing sleeps. Breathing band, not drift. |
| 07 | all 4 rule ids fired, all 4 emit names, score **27**, one `sensorEnter` (`domino11`/`goal`), one spawn added (`b0`) and removed, all 12 dominoes end at −1.40 … −1.57 rad. Score is still 0 at sub-step 4, so nothing scored on a speculative manifold. |
| 08 | **300** dynamic + 3 static. 0 NaN after 1500 steps. Worst `|x|` **5.610 m** against an inner face at 5.75 m; `minY` 0.139, `maxY` 4.413 against 20 m walls. All 300 asleep by 1500. Starts with **0 contacts** (lattice, not a pre-made pile). |

**`08-stress-300` step time — raw, un-derated, on §5 target hardware**
(`machdep.cpu.brand_string` = `Intel(R) Core(TM) i9-9880H`, `hw.model` = `MacBookPro16,1`;
clock injected as `{ clock: () => performance.now() }`.)

| window | median | p95 | max |
|---|---|---|---|
| pour (1..300), fully active 300-body pile | **2.22 – 2.27 ms** | 2.48 – 2.73 ms | 3.6 – 5.0 ms |
| settling (301..900) | 0.31 ms | 2.21 ms | 2.61 ms |
| settled (901..1500) | 0.30 – 0.32 ms | 0.36 ms | 0.79 ms |

Three dedicated-process trials. **2.24 ms is 13.4% of a 16.67 ms frame at 300 bodies**, against
§5's 60 fps MUST at 200 — consistent with the T016 gate's 14.5% at 200 on a dense pile. Inside
the `vitest` run (eight files sharing workers) the same window reads 1.82–1.85 ms; the
dedicated-process figure is the one I quote, being the pessimistic one. `spec-auditor`: these need
**no derate**.

**Requests**

**To `solver-surgeon` (and the orchestrator, for `DEFECTS.md`) — D0xx: a simultaneous elastic
contact chain transfers only half its momentum, so `05-newtons-cradle` does not work.**

Severity: medium. It breaks one of the eight §6 scenes' named phenomenon and nothing else I
measured; `01`–`04` and `06`–`08` are unaffected.

Repro:
```
npx vitest run test/scenes/05-newtons-cradle.test.ts
```
The two `it.fails` blocks in that file *are* the repro: they encode §6's requirement
(`far/incident > 0.7`, `middlePeak < 0.2 * incident`) and currently throw. Promote them to plain
`it` when fixed.

Mechanism — **established by experiment, not inferred**, because TRAPS' trust rule says a stated
mechanism I have not reproduced is worth nothing. `prepareContacts` fixes each contact point's
restitution target (`cp.bias`) from the approach velocity **at the start of the sub-step**, and
`applyRestitution` is a **single** Gauss-Seidel pass over the contact array
(`src/core/solver/contacts.ts:347`). In a chain of touching bodies the entire collision happens
inside one sub-step, so only the ball-0/ball-1 contact has a non-zero restitution target — the
other three pairs were not approaching when the sub-step began, are therefore perfectly inelastic
for it, and one restitution pass cannot propagate a bounce through them.

The experiment that pins it: widen the initial gap between balls 1..4 so each pair collides in a
*different* sub-step and gets its own target. Transfer quality recovers monotonically and
completely.

| initial gap (m) | far / incident | middle-ball peak |
|---|---|---|
| 0.000 (as shipped, §6's "touching") | 0.494 | 1.703 m/s |
| 0.001 | 0.496 | 1.790 m/s |
| 0.005 | 0.519 | 1.615 m/s |
| 0.010 | 0.655 | 0.863 m/s |
| 0.019 | **0.994** | **0.111 m/s** |

0.019 m is the widest gap that still reaches the narrowphase for a stationary pair (TRAPS, T012:
`2 * BROAD.margin = 0.02 m`). So the deficiency is **temporal, not a sweep count** — at a 0.019 m
gap the same solver with the same 24+4+3 iterations produces a textbook cradle. Candidate fixes
for whoever owns it: iterate `applyRestitution`, or re-derive `cp.bias` per sweep from the current
relative velocity instead of caching it at prepare time. Both change restitution behaviour
globally, so this is a `solver-surgeon` task entered from this defect, not something I should
have patched from a scene.

**To `invariant-engineer`** — FYI, not a request: a *rolling* circle at 4.58 m/s rests at
0.016982 m of overlap (3.4x `COLLIDE.linearSlop`), where the resting boxes of `02` sag at most
4.24 mm. If your penetration-bound oracle is written against `linearSlop` alone it will need a
separate bound for a fast rolling circle, or it will fail on `01-projectile`. I did not
investigate whether that is the position pass's `maxLinearCorrection` or something else.

**To `ui-dev`** — the eight stems are exactly `01-projectile` … `08-stress-300` and every scene
carries a `name` field equal to its stem, so the §7.2 scene menu can key on either. `06-attractor`
sets `world.gravity` to `{0, 0}`: a menu that re-applies a global gravity option would kill it,
since an explicit `WorldOptions` wins over the scene's `world` block (`mergeOptions`).

**Traps**
- **A scene's own `materials` table must set `restitution: 0` on the *ground* as well as the
  falling body.** The pair rule is `max(ea, eb)` and the §2 default is 0.2, so one shared material
  with `restitution: 0` used by both sides is the only reliable way to author a dead floor. Every
  no-bounce scene here does it that way (`02`, `03`, `07`, `08`) rather than per-body overrides.
- **"Lands on the ground" is not a step-600 assertion for a circle.** A circle that lands rolling
  does not stop — nothing in §4 models rolling resistance — so `01`'s ground is 200 m long on
  purpose. At 8 m/s launch and 10 s of run it travels 57 m after landing. A shorter plate is not
  wrong, it just means the scene ends with the ball in the void.
- **The 40° ramp block travels 127 m in 10 s if you let it.** `a = 2.55 m/s^2` and 600 sub-steps is
  10 s. `03`'s three ramps sit on a shared 48 m ground precisely so the sliding block runs out
  onto the flat and stops; without it the scene's late state is a body falling forever (finite, so
  the `scenes` gate passes, and useless to look at).
- **Measure a pendulum's period from *interpolated* zero crossings.** At `h = 1/60` the period is
  120.4 sub-steps, so a crossing snapped to a whole sub-step carries ±0.4% of quantisation error —
  the same order as the deviation you are trying to measure. One line of linear interpolation
  takes the measured period from "about 2.00 s" to 2.00679 s, stable to 5 dp over ten periods.
- **`05`'s balls are "in contact" on sub-step 1.** Four of the five start at exactly `sep = 0`, so
  `contactBegin` fires three times with `impulse = 0` before anything has collided. Any cradle
  test that uses the `contactBegin` stream to detect the impact will trigger on sub-step 1; detect
  it from the far ball's velocity instead.
- **`08`'s initial lattice must clear 0.04 m, not just 0.** At 0.55 m pitch with ±0.03 m of jitter
  and two 0.22 m half-extents the tightest pair starts 0.07 m apart, which is why
  `stats().contactCount` is 0 at load and after one step. Pack it tighter and the pour starts as a
  pile of speculative manifolds instead of as free fall, and the scene stops being a pour.
- **A `spawn` action with `at: 'contact'` spawns wherever the trigger contact was.** In `07` the
  trigger is a sensor overlap in among the dominoes; spawning there drops the ball into the pile
  and the downstream `destroy` rule never fires. Omitting `at` uses the action body's own
  `position`, which is how a rule chain gets to place its own next stage.

**Factory feedback**
- The brief told me not to reshape a failing scene and to file a defect, which is right, but the
  gate set gave me no legal way to express "this scene's assertion fails and that is the finding":
  a red `vitest` fails `build` for the whole task and reads identically to broken work. I used
  `it.fails` so the requirement stays encoded and machine-visible while the suite is green, and I
  think that should be the factory's documented answer (PROTOCOL §4b is about *unattributable*
  red, not about *correctly reported* red) — otherwise the incentive on the next scene author is
  to soften the assertion, which is the one failure mode the role exists to prevent.
- Second, smaller: `factory/gates/scenes.mjs` writes its driver into `factory/gates/.tmp/` and
  `tsconfig.json` excludes that path, so the gate's own driver is never type-checked. It passes
  `{ clock: ... } as never` to get around it. Worth tightening, since that cast is the gate
  asserting something about `WorldOptions` that the compiler is not checking.
