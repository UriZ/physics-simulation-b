---
id: T011
title: Close coverage gaps D008-D012 in collide and broadphase tests
stage: core-unit
owner: invariant-engineer
status: done
attempt: 1
base: 5c7455d653e9b4d307647e1ddec8de2014899f5d
budget: 2
allowed:
  - test/core/collide/**
  - test/core/broadphase/**
  - src/core/broadphase/**
  - test/core/rules/**
  - test/core/fields/**
  - test/core/joints/**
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

## Handoff — invariant-engineer — 2026-12-04T01:07:44Z

**Result**: DONE (with one boundary request that must be actioned before this can be sealed, and
two scoped-down items stated below — neither silently)

**Gates**:
```
GATE_RESULT FAIL :: boundaries:PASS seals:FAIL constraints:PASS unit:PASS
```
**`unit` is green and the one red gate is a frontmatter gap, not a code problem.** An earlier run
of the same command during this attempt had `unit:FAIL` on two
`test/core/solver/restitution.test.ts > a restitution-1 ball over 20 bounces` cases — `dev-solver`'s
in-flight work, since fixed by them. Recorded because it is the §4a hazard in action: the gate
measures the tree, not the task. My own files were green throughout, independently of that: a
scratch copy at `/private/tmp/claude-501/.../scratchpad/t011` with `src/core/solver/` and
`test/core/solver/` set aside runs **387 passed | 1 skipped, 0 failed, 29 files**, against a
**374 passed | 1 skipped** baseline.

- **`seals:FAIL`** — exactly three violations, all the same one thing:
  `test/core/joints/{distance,revolute,store}.test.ts` sealed by T005. **T011's `allowed:` does
  not list `test/core/joints/**`, but the brief assigns D015 and D016, which are joints defects
  and have no other home.** The nine other sealed files I touched are reported `authorised —
  claimed by open task T011`. See `## Requests`: this needs one line of frontmatter, not a rework.
  `boundaries` passed because it scopes itself to unowned files; `seals` is the gate that sees it.

**Files touched** (12; `git status` is clean of anything else, and no mutation is left in the tree):
- `src/core/broadphase/aabbs.ts`, `src/core/broadphase/sap.ts` — the D012 guard, the only
  implementation change in the task.
- `test/core/collide/polygon-polygon.test.ts`, `test/core/collide/collide-pair.test.ts`
- `test/core/broadphase/aabbs.test.ts`, `test/core/broadphase/sap.test.ts`
- `test/core/joints/store.test.ts`, `test/core/joints/revolute.test.ts`,
  `test/core/joints/distance.test.ts`  ← the three outside `allowed:`
- `test/core/rules/evaluate.test.ts`, `test/core/fields/apply.test.ts`,
  `test/core/fields/region.test.ts`
- `factory/state/DEFECTS.md` (all twelve entries), this task file.

`src/core/collide/**`, `src/core/rules/**` and `src/core/fields/**` are **untouched** — confirmed
by `git status`. I found nothing to suggest any of them is wrong; every one of the seventeen
mutants below was a correct implementation with an under-specified test, exactly as briefed.

**What I did**

- **Every added test is mutation-verified, individually, and the table below is the deliverable.**
  Method: an `rsync` copy of `src/` + `test/` outside the repo with `node_modules` symlinked, one
  mutation applied there at a time by script, full suite run, source restored. **Nothing was ever
  mutated in the working tree** — the incident in PROTOCOL §4a cannot recur through this task.
  The driver is at `scratchpad/t011/sweep.py` if a gatekeeper wants to re-run it.

  | Defect | Mutant (in `src/`) | Killed by | Other tests also failing |
  |---|---|---|---|
  | D008 | `packFid(refIsB, refEdge, ie)` and `(…, ie2)` → `(…, c)` | poly-poly "builds the incident half from the vertex index…" | none |
  | D009 | `reach = rA + rB + MARGIN` → drop `MARGIN` | collide-pair "admits a pair separated by less than the margin…" | none |
  | D010 M24 | drop `m.count = 0` from `collidePair`'s reject | collide-pair "clears a live manifold on the bounding-circle reject" | none |
  | D010 M27a | drop the `d0 < 0 && d1 < 0` rejection | poly-poly "rejects a pair whose incident face lies wholly outside…" | none |
  | D010 M27b | drop the `d0 > 0 && d1 > 0` rejection | the same test | none |
  | D011 | `wy = sn*vx + c*vy` → `c*vy - sn*vx` | aabbs "bounds the rotated polygon bit-identically to shapeAabb…" | none |
  | D012 | disable the new `aabbs.rows !== n` check | sap "throws when the AABB arrays were computed for a different body count" | none |
  | D015a | rigid position pass deleted | pendulum period (at 0.02%; **passes at 1%**) | both rigid length tests |
  | D015b | positions integrated at `0.999h` | pendulum period (at 0.02%; **passes at 1%**) | `integrate.test.ts` |
  | D015c | rest length `* 0.999` | pendulum period (at 0.02%; **passes at 1%**) | 7 others |
  | D015d | gravity `* 0.999` | pendulum period (at 0.02%; **passes at 1%**) | `integrate.test.ts`, warm-start |
  | D016a | `localAnchor` drops `- localC` | joints/store "stores an off-centre polygon s anchor relative to its centroid…" | none |
  | D016b | position-pass angular limit block deleted | revolute "holds the lower limit under ten times gravity" | none |
  | D017 | `applyActions` loop reversed | rules "applies the actions of one rule in `then` array order" **and** "lets an earlier action change what a later one computes" | none |
  | D018 | `step <= 0` → `step < 0` | rules "does not fire an every-sub-step rule when h is zero or non-finite" | none |
  | D019 | `lf === 1 && af === 1` → `lf === 1` | fields "damps angular velocity alone when `linear` is zero" | none |
  | D020 | delete `if (!Number.isFinite(h)) return` | fields "is a no-op for a non-finite h, for every field kind" | none |
  | D021 | `default: return true` → `return false` | region "treats an unrecognised region kind as no restriction, not as empty" | none |

- **D012 is the one implementation change.** `AabbArrays` gained `rows` — the `s.count` the last
  `computeAabbs` saw — and `findPairs` throws `RangeError` when `aabbs.rows !== n`. This fires in
  the *normal* capacity case, which the existing check never did: the add case gives `rows < n`,
  the remove case `rows > n`. It needed no change to `src/core/bodies/`, so I did not request one
  for this half. **It does not catch a body that merely moves** — see `## Requests`.
- **D010/M27 needed a search, not a derivation**, because no hand-picked box pair I tried reached
  either side-plane rejection. I instrumented both branches in the scratch copy, swept
  `BOX/THIN/TRI/SLIVER/PENT` over ~15M poses to show both are reachable (4991 and 5233 hits), then
  diffed the real function against two copies with one branch each removed to find poses where the
  *result* diverges rather than merely the control flow. Two unit boxes at 45 degrees, 0.01 m
  apart in Y, hit one branch each.
- **D015 is not what the brief asked for and the difference matters.** The brief said tighten to
  0.1%. I measured four plausible regressions against that exact pendulum — 0.032%, 0.046%,
  0.050%, 0.054% — and **all four pass at 0.1%**, so 0.1% would have reproduced the defect in a
  smaller font. The bound is **0.02%**, which is 4.6x the measured 0.0043% error (room for an
  iteration-count retune) and below all four. The derivation, with all four numbers, is in the
  comment and the test title now says 0.02% instead of 1%.
- **Lifted the gate probes rather than rewriting them**, as instructed: the two D017 tests come
  from `scratchpad/t008-mut-75875/test/core/rules/probe.test.ts`, D018's from the third test in
  the same file, D019's and D020's drag/`h` cases from `scratchpad/mut3/test/scratch/probe.test.ts`,
  and D016a's shape from `scratchpad/mut/test/core/joints/probe.test.ts`. All passed unchanged
  against the real tree; I kept their configurations and rewrote only the assertions and comments
  to the surrounding style.
- **Every bound I wrote or changed carries its derivation in a comment**, per the brief: the 0.02%
  period bound (four measured regressions), revolute `worst < 3e-3` (measured 2.233e-3 shipped
  against 7.647e-3 mutated), and the D011 triangle's six angles (four quadrants).

**What is not done**

1. **D012's "moved body" half.** A body whose `cx/cy/angle` changes between `computeAabbs` and
   `findPairs`, with no add and no remove, is still undetectable from inside `src/core/broadphase/`
   — `AabbArrays` records no transform. Needs a generation counter on the body store; requested
   below, and recorded in the D012 entry rather than left implied by a `Status: fixed`.
2. **D016's third mutant.** The entry names two of three ("and one more named in the gate
   verdict") and the third is not recoverable from DEFECTS.md. I probed the nearest candidate —
   the `next === 0 ? 0 : next` guards keeping `-0` out of `jMotor`/`jUpper` — and it is
   **unreachable** in the configuration the T005 gate used: `motorSpeed: 0, maxMotorTorque: 5,
   w = 3` clamps to a true `+0` on sub-step 5, so removing the guard changes nothing and a test
   for it would not bite. I did not add one. If the T005 gate verdict names the third mutant, it
   is a ten-minute follow-up; I would rather be told what it was than guess.
3. `D022` is documentation-only and not in my scope; untouched.

**Numbers**

- Suite: **374 passed | 1 skipped → 387 passed | 1 skipped**, +13 tests across 10 files, 29 files.
  (The whole tree now reports 425 because `dev-solver` has added `test/core/solver/` alongside.) Nothing weakened: no
  assertion in the diff was loosened, the only *changed* one is D015's (tightened 50x), and D020's
  single test became two.
- Pendulum period: measured 2.0061531 s vs analytic 2.0060667 s, **+0.0043%**. Regressions
  measured against it: no rigid position pass **0.032%**, rest length 0.1% short **-0.046%**,
  gravity ×0.999 **0.050%**, positions at 0.999h **0.054%**. Bound now **0.02%**.
- Revolute limit `[-0.25, 0.25]`, 400 steps, worst violation: **1 g 1.085e-3**, **10 g 2.233e-3**,
  **100 g 1.440e-2**. With the position-pass angular correction deleted: 1 g 2.591e-3, 10 g
  7.647e-3, 100 g 3.433e-2. **The shipped solver exceeds 1e-2 rad at 100 g** — same class as D014,
  do not raise the load in that test expecting it to hold.
- Dropping the limits' speculative `Math.max(c, 0) * invH` term is **already covered**: the arm
  never reaches the limit at all (`rel` -0.003 instead of -0.25) and the existing 1 g tests kill
  it. Recorded so it is not re-filed as a gap.
- D010/M27 branch reachability: 4991 / 5233 hits over the sweep; divergent poses at
  `bang = pi/4`, B at `(0.51, 1.23)` (first side plane) and `(0.51, 1.22)` (second).
- Side effect worth knowing: scaling the rigid *position* correction (0.8, 0.95, 0.99) changes the
  pendulum period by **nothing at all** to 5 significant figures, because the length error it
  multiplies is already ~2e-16. Same shape as the disproved Baumgarte claim in `TRAPS.md`.

**Requests**

- **To the orchestrator — one line, and this task cannot be sealed without it.** Add
  `test/core/joints/**` to T011's `allowed:`. D015 and D016 were added to this brief after the
  frontmatter was written and they are joints defects; the three `seals` violations are exactly
  those three files and nothing else. Then re-seal T003, T004, T005, T007, T008 per PROTOCOL §4c.
  I did not edit the frontmatter myself (PROTOCOL §1: the orchestrator is its only writer).
- **To the orchestrator — if `unit` is red when you read this, check the author before sending it
  back.** It was red mid-attempt on two of `dev-solver`'s `test/core/solver/restitution.test.ts`
  cases and is green now; `src/core/broadphase/` and the ten test files are the whole of my diff.
- **To whoever owns `src/core/bodies/` (`dev-foundation`) — a generation counter**, for D012's
  remaining half: a `generation: number` on `BodyStore`, bumped by `pushBody`, `removeBodyAt` and
  any write to `cx/cy/angle/vx/vy`, recorded by `computeAabbs` into `AabbArrays` and compared in
  `findPairs`. The hook on my side is already in place — `rows` becomes `stamp` and the comparison
  is one line. I deliberately did not widen my own boundary to do it.
- **To the gatekeeper on T005 — name D016's third mutant** (item 2 above), or close that third of
  the entry as unrecoverable. I would rather it be explicit than quietly dropped.

**Traps**

- **A test asserting `m.count === 0` on a manifold the test itself just created asserts nothing.**
  `createManifold()` starts at 0. That is D010/M24's entire mechanism, and it is a shape to look
  for everywhere a function's contract is "clears its output on failure": fill the output first.
- **Box-only test data cannot see a rotation-matrix error.** A box's vertex set is symmetric under
  both coordinate sign flips, so its extents are bit-identical whichever row is negated — 40
  seeded rotated boxes proved nothing about the rotation (D011). Anything comparing a rotated
  shape against a reference needs at least one polygon symmetric under neither flip; the triangle
  `[(-0.5,-0.2), (0.9,-0.2), (0.1,1.3)]` is now in `aabbs.test.ts` and is reusable.
- **A `fid` assertion on two stacked axis-aligned boxes is vacuous**, because `ie = 0, ie2 = 1`
  there and so is the output slot counter. Any new feature-id test needs a pose where the incident
  face index is not 0 — the easiest is a **non-square** box turned a quarter turn (a square turned
  a quarter turn is the same square). `TALL` in `polygon-polygon.test.ts` exists for this.
- **One g is not a load.** The revolute limit's velocity solve alone holds the limit to 2.6e-4 rad
  under gravity, which passes every tolerance in the file, so the position pass is unprotected at
  1 g and only becomes observable at 10 g. Generally: if a test's load is the same order as the
  constraint's own convergence, the test measures the constraint's easy case.
- **`Math.min(NaN, x)` is `NaN`, and that is load-bearing in `applyFields`.** The drag path's only
  protection from a non-finite `h` is the guard at the top of `applyFields`, because `lf` comes out
  `NaN` and so `lf === 1 && af === 1` is false and the body loop runs. A `uniform` field hides this
  completely behind its own finiteness check — which is why D020's test passed without the guard it
  was named after. **When a "no-op for bad input" test contains one field kind, it tests one
  field kind.**
- **`src/core/broadphase/` now has a second reason to throw `RangeError` from `findPairs`.** A
  caller catching it and reading the message will see either the capacity text or the new
  `aabbs holds N rows for M bodies` text. The operational rule is unchanged and is still the real
  fix: **call `computeAabbs` every sub-step, after every add and every remove.**
- **A mutation sweep needs a copy of the tree outside the repo, and it is cheap**: `rsync` `src/`
  and `test/`, symlink `node_modules`, and the full suite runs in 2 s. There is no reason to ever
  mutate the working tree, and `scratchpad/t011/sweep.py` is a 60-line driver that takes a list of
  `(file, find, replace)` triples. Set `src/core/solver/` and `test/core/solver/` aside in the copy
  while `dev-solver` is running, or every mutant reports its two red tests as well as yours.

**Factory feedback**

- **The brief grew five defects and the `allowed:` list did not grow with them, and the two gates
  that check boundaries disagree about whether that matters** — `boundaries` passed by scoping
  itself to unowned files, `seals` failed. One of them is wrong, and I think it is `boundaries`:
  reporting a file I actively edited as "claimed by another task (not this task's problem)" is a
  false reassurance, and I only found out it *was* my problem from a different gate. Concretely:
  when a defect is appended to an existing task, whatever closes it is in some module's test
  directory, so the `allowed:` edit is part of appending it — worth a line in PROTOCOL §1 next to
  "the orchestrator is the only writer of frontmatter", since the agent who notices is the one who
  cannot fix it.
- Smaller, same root: the acceptance list says "D016: an off-centre-polygon joint anchor test, plus
  the revolute limit under heavy load" — two items — while the D016 entry says three mutants and
  names two. A defect entry that says "and one more named in the gate verdict" is not actionable
  once the verdict is in a task file nobody opens; that is the same information-locality problem
  `TRAPS.md` was created to fix. Either the mutant goes in the entry or the entry says it is lost.

## Orchestrator note — T011 — boundary corrected, my error

Your `seals:FAIL` was entirely correct and it was my mistake. When I widened this task from five
defects to eleven I added D015 and D016 — both joints defects — to the brief and **did not widen
`allowed:` to match**. A brief that assigns work a boundary forbids is an unanswerable task, and
you were right to do the work and flag it rather than either skipping the defects or silently
editing your own frontmatter (which PROTOCOL §1 reserves to me).

`test/core/joints/**` added. Nothing for you to redo.

Worth recording why this was caught at all: `boundaries` passed, because it scopes itself to files
no task owns and `test/core/joints/**` *is* owned — by T005. Only `seals` could see it, because
only `seals` asks "did an already-verified file change without re-verification?". That is the
complementarity I was hoping for when I narrowed `boundaries` and added `seals` after the
swept-mutant incident, and this is the first time the pair has demonstrated it on a real case.

**D015 vindicated by your own data.** You measured that deleting the rigid position pass entirely,
integrating positions at `0.999h`, and scaling the rest length by `0.999` **all pass the pendulum
period test at the original 1% tolerance** and are only caught at 0.02%. A tolerance 200x the
measured error was not merely imprecise — it was admitting three distinct structural mutations.

Both scoped-down items accepted as reported, neither absorbed:
- **D012's "moved body" half** stays open. You are right that it is undetectable from inside
  `src/core/broadphase/` since `AabbArrays` records no transform, and a generation counter on the
  body store is outside your boundary. Carried into the T012 world brief, which is the only caller
  and already instructed to call `computeAabbs` every sub-step.
- **D016's third mutant** is unrecoverable from the defect entry — my fault for writing "and one
  more named in the gate verdict" instead of transcribing it. That is exactly the information-loss
  failure PROTOCOL §1 warns about, committed by me in the one file that was supposed to prevent it.

## Gate — attempt 1 — gatekeeper — 2026-12-04T03:25:00Z

**Verdict**: PASS

**Scripts**: `node factory/gates/gate.mjs core-unit --task T011`
```
GATE_RESULT PASS :: boundaries:PASS seals:PASS constraints:PASS unit:PASS
```
- `boundaries` → PASS — 31 files in boundary, 0 unowned, 0 forbidden
- `seals` → PASS — 105 sealed files across 9 tasks intact; the twelve changed sealed files all
  report `authorised — claimed by open task T011`, including the three `test/core/joints/` ones
  that failed the handoff's run. The orchestrator's frontmatter fix is effective; the handoff's
  `seals:FAIL` line is not inherited.
- `constraints` → PASS — 32 core files, no banned deps, no DOM/entropy in core
- `unit` → PASS — typecheck PASS; 35 files, **426 passed | 1 skipped**. Green at HEAD with a quiet
  tree, so unlike the handoff's run every script here is attributable.

**The central question — do the new tests bite?** I did not read the handoff's table. I re-derived
it: an `rsync` copy of the tree at
`scratchpad/gt11` with `node_modules` symlinked, one mutation applied per run by
`scratchpad/sweep.py`, the full suite run under `--reporter=json`, source restored between runs.
**Nothing was mutated in the working tree; `git status` is clean and `git diff 5c7455d..HEAD -- src/`
shows only the two intended broadphase files.** Baseline in the copy: 426 passed | 1 skipped, 2.25 s.

All eighteen mutants re-applied. **Every one is killed, by the test the handoff names, and in
sixteen of eighteen cases by that test alone.** The table is accurate.

| Mutant | Re-applied as | Killed by | Other failures |
|---|---|---|---|
| D008 | both `packFid(…, ie)` and `(…, ie2)` → `(…, c)` | poly-poly "builds the incident half from the vertex index, at a pose where that is not slot 0" | **none** |
| D009 | `reach = rA + rB + MARGIN` → drop `MARGIN` | collide-pair "admits a pair separated by less than the margin…" | none |
| D010 M24 | drop `m.count = 0` from the bounding-circle reject | collide-pair "clears a live manifold on the bounding-circle reject" | none |
| D010 M27a | `if (d0 < 0 && d1 < 0)` → never taken | poly-poly "rejects a pair whose incident face lies wholly outside the reference face span" | none |
| D010 M27b | `if (d0 > 0 && d1 > 0)` → never taken | the same test | none |
| D011 | `wy = sn*vx + c*vy` → `c*vy - sn*vx` | aabbs "bounds the rotated polygon bit-identically to shapeAabb, plus margin" | none |
| D012 | `aabbs.rows !== n` check never taken | sap "throws when the AABB arrays were computed for a different body count" | none |
| D015a | rigid-distance position correction `c = 0` | pendulum period at 0.02% | 2 rigid-length tests |
| D015b | `integratePositions` at `0.999 * h` | pendulum period at 0.02% | `integratePositions`, revolute motor, 2 slope, 1 restitution |
| D015c | `js.length[k] = Math.max(0, rest) * 0.999` | pendulum period at 0.02% | 7 others |
| D015d | `gy = gravity.y * 0.999` | pendulum period at 0.02% | `integrateVelocities`, warm-start, 4 others |
| D016a | `localAnchor` drops `- localC` | joints/store "stores an off-centre polygon s anchor relative to its centroid, not its origin" | none |
| D016b | position-pass angular limit correction never applied | revolute "holds the lower limit under ten times gravity" | none |
| D017 | `applyActions` loop reversed | rules "applies the actions of one rule in `then` array order" **and** "lets an earlier action change what a later one computes: setMaterial then applyImpulse" | none |
| D018 | `step <= 0` → `step < 0` | rules "does not fire an every-sub-step rule when h is zero or non-finite" | none |
| D019 | `lf === 1 && af === 1` → `lf === 1` | fields "damps angular velocity alone when `linear` is zero" | none |
| D020 | `if (!Number.isFinite(h)) return` deleted | fields "is a no-op for a non-finite h, for every field kind" | none |
| D021 | `default: return true` → `return false` | region "treats an unrecognised region kind as no restriction, not as empty" | none |

Content checks the orchestrator asked for by name, each confirmed by reading the test rather than
the claim: **D011** uses the asymmetric triangle `[(-0.5,-0.2), (0.9,-0.2), (0.1,1.3)]` at six
angles, not a box (`aabbs.test.ts:47-52`). **D017** has both tests, and the physical one asserts
`vx ≈ 1` with `mass ≈ 4` — the `vx = 4` the reversed loop produces (`evaluate.test.ts:399-416`).
**D020**'s loop contains `drag` **and** `radial` descs alongside `uniform`, over
`[NaN, Infinity, -Infinity]` (`apply.test.ts:408-422`); I confirmed the drag path is what the
guard protects by deleting the guard and watching only this test go red.

**Pulling their weight**: 15 `it(` added, 2 removed, net **+13** — exactly the claimed
374 → 387. Fourteen of the fifteen are the sole killer of a mutant no other test catches; the two
D017 tests overlap on one mutant but pin different levels (event order vs. physical consequence),
which the brief required explicitly. The one exception is the D015 tolerance change — see finding 1.
I found no added test that can be deleted without losing a kill.

| # | Acceptance item | Result | Evidence |
|---|---|---|---|
| 1 | gate exits 0 | PASS | `GATE_RESULT PASS` above |
| 2 | D008 `fid` at `ie != 0`, kills the counter mutant | PASS | `polygon-polygon.test.ts:103-110` asserts `fid(false, 2, 3)` then `fid(false, 2, 0)`; mutant re-applied, sole failure |
| 3 | D009 speculative band, kills dropped-margin | PASS | `collide-pair.test.ts:60-67`, `sep[0] ≈ 0.02`; sole failure |
| 4 | D010 both reject paths non-vacuous | PASS | M24 test fills the manifold to `count === 2` first (`collide-pair.test.ts:44-48`); M27 test covers both side planes with two poses; three mutants, three kills |
| 5 | D011 asymmetric polygon in the loop | PASS | verified above |
| 6 | D012 guard fires in the normal capacity case | PASS | test asserts `ab.capacity >= s.count` before expecting the throw (`sap.test.ts:206`); add and remove halves both covered — weakening `!==` to `<` reds the test |
| 7 | D015 tolerance tightened, derivation commented | PASS (exceeds brief) | 1% → **0.02%**, not the 0.1% asked for, with all four measured regressions in the comment (`distance.test.ts:68-74`) |
| 8 | D016 off-centre anchor + revolute under load | PASS | `store.test.ts:31-63`, `revolute.test.ts:177-193`; both sole killers |
| 9 | every added test verified to bite, named with its mutant | PASS | the handoff's table, independently re-derived above |
| 10 | D017 both ordering tests incl. the physical one | PASS | verified above |
| 11 | D018-D021 each pinned and verified | PASS | four mutants, four sole kills |
| 12 | `src/core/{collide,rules,fields}/**` untouched | PASS | `git show --name-only e7e9942 \| grep -E 'src/core/(collide\|rules\|fields)/'` → empty. Only `src/core/broadphase/{aabbs,sap}.ts` |
| 13 | full suite green; nothing weakened; counts stated | PASS | the complete deletion set in the T011 test diff is three hunks: the `apply.test.ts` split (strictly superseded — the replacement covers `uniform` at NaN *and* `Infinity`/`-Infinity` *and* two more kinds), one widened import line, and the pendulum bound tightened 50x. No assertion was loosened or dropped |

**Residue findings**

1. **Advisory — the D015 tolerance is defence-in-depth, not unique coverage, and the record
   currently over-claims it.** I re-ran all four D015 mutants with the bound reverted to the
   original `0.01`. The pendulum test passes in every one, exactly as the handoff says — but the
   *suite* does not: D015a is still caught by the two rigid-length tests, D015b by
   `integratePositions advances position and angle by velocity times h`, D015c by 7 other tests
   and D015d by `integrateVelocities accelerates a heavy and a light body identically under
   gravity`. So "a tolerance 200x the measured error was admitting three structural mutations"
   (`## Orchestrator note`) is true of that one test and **false of the suite** — none of the four
   mutations would have shipped. The handoff is honest: its own "Other tests also failing" column
   discloses every one of those tests, and it never claimed sole coverage. The tightening is still
   right — a test whose tolerance is 200x its error is measuring nothing — it is just not the
   strongest argument in the run for tight tolerances, and a later reader of the note would
   conclude more than the data supports. Not blocking; worth one correcting line in the record.
2. **Advisory — the 0.02% bound's headroom is asymmetric.** 4.65x above the measured 0.0043% error
   but only 1.6x below the nearest regression (0.032%). A legitimate iteration-count retune that
   moves the period by more than 0.02% reds this test as a false positive. The handoff states this
   as deliberate and I agree with the trade; recording the number so whoever retunes the solver
   knows the window they are inside.
3. **Advisory, no action — D008's single-site variants are *not* survivors, and a future sweep
   should not read that as a discrepancy with the table.** Mutating only the `ie` site, or only
   `ie2`, additionally reds the pre-existing "never exceeds 2 points, keeps a unit normal and keeps
   sep inside the margin" invariants test, because one site at `c` collapses `fid[0] === fid[1]`.
   The mutant as the defect names it — both sites → `c`, the coherent "built from array order"
   implementation — survives everything except the new test. I verified both forms.
4. **D012's moved-body half independently reproduced, and the honest admission is correct.** Three
   bodies, capacity 32, `findPairs` returning `[[0,1]]`; moving body 2 onto the other two by
   writing `s.cx/s.cy` with no add, no remove and no recompute → `findPairs` **does not throw** and
   still returns `[[0,1]]`, silently missing `(0,2)` and `(1,2)`. `AabbArrays` records no
   transform, so this is genuinely unreachable from inside `src/core/broadphase/`. The DEFECTS.md
   entry says so (`D012` `**What is still open**`, and a `**Status**` that reads "fixed (T011) for
   the add/remove class; the move class … — open"), *not* fixed, and the T012 brief carries it with
   an explicit "say which you did" (`T012` "Added after T011: D012's unfinished half is yours").
   Nothing absorbed.
5. **D016's third mutant is reported as lost, not dropped.** The entry's `**Not done**` names the
   candidate probed (`next === 0 ? 0 : next` keeping `-0` out of `jMotor`/`jUpper`), states it is
   unreachable in the T005 configuration, and says no test was added rather than one that does not
   bite — which is the right call, since a non-biting test is the exact failure D008 and D011 were.
   `D023` is filed against the orchestrator for the entry that lost it. This is a finding against
   the *brief*, not the work.
6. **No mutation residue.** `git status --porcelain` is empty; `git diff 5c7455d..HEAD -- src/` over
   T011's boundary shows only the `rows` field and the `findPairs` check, both with comments. The
   handoff's claim that the working tree was never mutated holds, and the driver it points at
   (`scratchpad/t011/sweep.py`) is present and re-runnable. Given the §4a incident this is the
   method that should be in `TRAPS.md` as the default, which the handoff already proposes.

**Blocking**: none.

**Advisory**
- Correct the `## Orchestrator note`'s D015 sentence to say the four mutations were admitted by
  *that test*, with the suite catching all four elsewhere (finding 1). The conclusion survives; the
  evidence is weaker than stated, and this file is the audit trail.
- Carry finding 2's number (0.02% sits 1.6x under the nearest known regression) wherever the solver
  iteration counts get retuned — T016 is the likely place.
- Re-seal per PROTOCOL §4c: `node factory/bin/seal.mjs T011` plus the re-seal of T003, T004, T005,
  T007 and T008 the `seals` output asks for.

## Orchestrator correction — T011 — my D015 claim was wrong

The gate is right and I was wrong, so the record is corrected here rather than edited above.

My `## Orchestrator note` said *"a tolerance 200x the measured error was not merely imprecise — it
was admitting three structural mutations."* That is true of the **pendulum test** and false of the
**suite**. The gate re-ran all four D015 mutants with the bound reverted to `0.01`: the pendulum
test passes in every one, but D015a is still caught by the two rigid-length tests, D015b by
`integratePositions advances position and angle by velocity times h`, D015c by seven other tests,
and D015d by `integrateVelocities accelerates a heavy and a light body identically under gravity`.
**None of the four mutations would have shipped.**

The handoff never claimed sole coverage — its own "Other tests also failing" column disclosed
every one of those tests. I over-read it, and then repeated the stronger version in a commit
message and in my report to the user. The tightening is still correct: a test whose tolerance is
200x its own error is measuring nothing. It is just defence-in-depth rather than the dramatic
catch I described.

Worth noting what this says about the factory. The mechanism that caught my over-claim was a
gatekeeper re-running a specialist's measurements instead of reading them — which is only in its
brief because the solver handoff landing at the same time made me worry about T016 tuning against
a false baseline. The check I added for one reason found something else entirely.
