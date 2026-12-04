---
id: T004
title: Broadphase: sort-and-sweep with swept AABBs and ordered pairs
stage: core-unit
owner: physics-dev
status: gated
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

## Handoff — physics-dev — 2026-12-04T00:00:50Z
**Result**: DONE (code and tests). Gate line is FAIL on `boundaries` only, and every file it
names outside my boundary belongs to another agent or to an orchestrator commit made after my
`base:` — evidence under *Numbers*. `constraints` and `unit` are green.

**Gates**: `GATE_RESULT FAIL :: boundaries:FAIL constraints:PASS unit:PASS`

**Files touched**: `src/core/broadphase/tuning.ts`, `src/core/broadphase/aabbs.ts`,
`src/core/broadphase/sap.ts`, `test/core/broadphase/helpers.ts`,
`test/core/broadphase/aabbs.test.ts`, `test/core/broadphase/sap.test.ts`. Nothing else.

**What I did**
- `computeAabbs`: per body, bound the rotated shape, extend by `v * h * BROAD.sweepFactor` in the
  direction of travel only, then fatten by `BROAD.margin` on all four sides. Grows the
  `AabbArrays` columns by doubling.
- The polygon bound **inlines `shapeAabb`'s arithmetic** instead of calling it, because
  `shapeAabb` returns a fresh object and this loop runs for every body every sub-step.
  `aabbs.test.ts` asserts bit-identity (`toBe`, not `toBeCloseTo`) against `shapeAabb` over 40
  seeded rotated boxes, so the duplication cannot drift silently.
- Escaped/exploding bodies: every bound passes through a `finite()` clamp (`NaN -> 0`,
  `±Infinity -> ±1e9`), then `maxX/maxY` is nudged by `margin` if the clamp made the box
  degenerate, so `minY < maxY` holds unconditionally and no `NaN` ever reaches a comparison.
- `findPairs`: bottom-up merge sort of a scratch `Int32Array` by `(minX[i], i)` (explicit, so the
  tie-break is specified — no `Array.prototype.sort`), forward sweep with `break` on
  `minX[j] > maxX[i]`, Y reject, exclusions `both static -> both asleep`, emit `(min, max)`, then
  **re-sort by `(a, b)`** with the same merge sort before writing `out`. Touching counts as
  overlap everywhere (strict `>` in the rejects), consistent with `aabbOverlap`.
- Scratch is four module-level `Int32Array`s, fully rewritten every call, so the output stays a
  pure function of `(aabbs, flags)`. The sweep grows only the pair buffers; `order`/`merge` are
  sized before and between the sorts — growing them inside the sweep would have handed the sweep
  a freshly zeroed order array mid-iteration (I wrote that bug, then fixed it).
- `findPairs` throws `RangeError` if `aabbs.capacity < s.count`. Reading past a typed array gives
  `undefined -> NaN`, every comparison goes false, and pairs vanish — a tunnelling bug with no
  symptom at this layer, so it fails loudly instead.
- Tests, 30 total: the O(n²) reference over 8 seeded mixed layouts asserting `toEqual` on the
  pair array (the nested `i<j` loop is already in contract order, so one assertion covers set and
  order); strict-ascending/no-duplicate check; a test that the raw `minX` emission order actually
  *differs* from the final order, so the reference test cannot pass vacuously; purity under
  repeated calls with a reused buffer; minX ties; the swept fast-body-vs-thin-wall pair plus the
  `h = 0` control that proves the sweep is what found it; a body moving away not pairing;
  static-static / asleep-asleep / awake-asleep; sensors included; exact touching on X and on Y
  with a `1e-9` separation control; buffer growth and reuse; the `maxPairs` clamp.

**What is not done**
- Collision layers/masks and one-way platforms: explicitly out of scope in the contract.
- Angular sweeping. A fast-spinning thin plank can still tunnel; ADR-010 accepts this and
  requires it be *reported*, not claimed. `BROAD.margin` is the only angular cover.
- No `src/core/index.ts` export — `world.md` owns that file and it does not exist yet.

**Numbers**
- Perf, 20 000 steps after a 2 000-step warm-up, Node 22, M-series mac
  (`--expose-gc`, bodies spread so pair counts are realistic, not a pile):
  **200 bodies / 132 pairs → 70.6 µs per call pair** (`computeAabbs` + `findPairs`);
  **300 bodies / 288 pairs → 129.7 µs**. Against a 16.6 ms frame that is 0.8 % at 300 bodies, so
  the solver will dominate as ADR-005 predicted.
- **Allocation: `heapUsed` delta across those 20 000 steps was 304 B (n=200) and 1568 B (n=300)**,
  i.e. zero per step within measurement noise, with `global.gc()` either side. Verified three
  ways: that measurement; a test asserting the four `AabbArrays` columns and both `PairList`
  columns are the *same objects* (`toBe`) after 500 further calls; and by construction — there is
  no object or array literal anywhere in the step path, which is why `shapeAabb` is inlined.
- Mutation-tested the three load-bearing behaviours rather than trusting green tests: deleting
  the `(a, b)` re-sort fails 11 tests; widening the asleep exclusion from `both` to `either`
  fails 11; setting `sweepFactor` to 0 fails 2 (including the thin-wall test). All restored.
- `boundaries` FAIL evidence — of the 11 files it reports outside my boundary:
  `factory/state/TRAPS.md` is tracked and was changed by orchestrator commit `ccaa1a0`
  ("TRAPS.md as shared state; create wave-2 tasks T003-T006"), which is *after* my
  `base: 34c2b7c`; the other 10 (`src/core/collide/**`, `src/core/islands/**`,
  `src/core/joints/**`, `test/core/islands/**`) are **untracked** and are the live work of
  dev-collide, dev-islands and dev-joints. Reproduce with
  `git log --oneline 34c2b7c..HEAD -- <path>` and `git status --porcelain`.
- `BROAD.maxPairs = 65536` is a real ceiling: at 400 coincident dynamic bodies the sweep would
  emit 79 800 pairs and the list stops at 65 536. Dropped pairs are false negatives.

**Requests**
- *To the orchestrator*: the `boundaries` gate diffs the whole working tree, so a specialist
  running concurrently with three others is reported as violating its boundary by *their*
  untracked files, and by any orchestrator commit landing after its `base`. Two fixes that would
  both work: pass `--diff-paths` so the gate diffs only the task's `allowed:` globs plus
  `ALWAYS`, or exclude untracked files that match no `allowed:` glob of *any* open task. As it
  stands a correct agent cannot get a green `core-unit` gate during a 4-way fan-out, which is the
  normal case in this factory. I changed nothing outside `src/core/broadphase/**` and
  `test/core/broadphase/**` plus this handoff.
- *To whoever implements the world pipeline (`world.md`)*: call order is
  `computeAabbs(store, h, aabbs)` then `findPairs(store, aabbs, pairs)`, once per sub-step, with
  one long-lived `AabbArrays` and one long-lived `PairList` owned by the world. Passing a stale
  `AabbArrays` after bodies were added throws rather than dropping pairs.

**Traps**
- **`findPairs` indexes by body index, so every pair index is invalidated by `removeBodyAt`.**
  Re-run `computeAabbs` + `findPairs` after any removal in the same sub-step; a pair list cached
  across a removal points at the wrong bodies, not at nothing.
- **The `(a, b)` re-sort is the whole determinism story for contact order.** It is the last ~10
  lines of `findPairs`. Anyone "optimising" the sweep by emitting straight into `out` has
  reintroduced the ADR-004 divergence, and no single-world test will show it — only two worlds
  built in different orders will.
- **`BROAD.maxPairs` silently clamps.** 65 536 is comfortable for 300 bodies (44 850 worst case)
  but a degenerate pile of 400+ coincident bodies hits it and loses pairs. If `pairs.count` ever
  equals `BROAD.maxPairs` in anger, treat it as a defect signal, not a limit reached.
- **The module keeps four `Int32Array` scratch buffers at module scope.** They are rewritten
  every call so they cannot affect results, but they are *not* reentrant: nothing may call
  `findPairs` from inside a `findPairs` (no such path exists today, and JS being single-threaded
  is what makes two worlds in one process safe).
- **`computeAabbs` duplicates `shapeAabb`'s arithmetic** to stay allocation-free. If you change
  `shapeAabb`'s accumulation order, the bit-identity test in `aabbs.test.ts` fails — that is the
  intended alarm, not a flaky test; update both.
- **The sweep's break condition relies on the sort being by `minX`.** If anyone switches the
  sweep axis to Y, the `break` must switch too or the broadphase starts missing pairs (false
  negatives = tunnelling), and nothing in the pair-order tests would catch it; only the O(n²)
  reference test would.
- **Sensors are in the pair list.** Anything consuming pairs must filter `BodyFlag.Sensor` out of
  *response* itself.

**Factory feedback**
- The `unit` gate runs the whole `vitest`/`tsc` suite, so my gate was red for ~five minutes
  because of a `TS2304` in `src/core/joints/solve.ts` that another agent was mid-edit on; it went
  green on the next run with no change from me. Combined with the `boundaries` false positive
  above, the `core-unit` gate is currently a measurement of the *whole tree's* state, not of the
  task's, which makes a specialist's own gate result non-reproducible during a fan-out. Scoping
  `tsc`/`vitest` to the task's `allowed:` globs (vitest takes a path filter; `tsc` would need a
  per-task project, or accept errors only outside the globs as advisory) would make the gate
  mean what PROTOCOL §4 says it means.

## Gate — attempt 1 — gatekeeper — 2026-12-04T02:20:00Z

**Verdict**: PASS. All six acceptance items are met, every script is green on a re-run (not
inherited), and the handoff is honest about the two things it would have been easiest to
overclaim — angular tunnelling and the `maxPairs` ceiling. I did not read for plausibility: I
ran a 27-mutant sweep in a scratch copy outside the repo. Three low-severity findings for
follow-up, none in the acceptance list, none contradicting a load-bearing handoff claim.

**Gates (re-run, twice, not inherited)**: `GATE_RESULT PASS :: boundaries:PASS constraints:PASS unit:PASS`
- `boundaries` **PASS** — the false positive this task's own handoff reported is gone. The gate
  now reports `0 unowned, 0 forbidden` and lists the peers' 20 files separately as *"claimed by
  another task (not this task's problem)"*. The handoff's `## Requests` item to the orchestrator
  was correct and has been actioned; its `boundaries:FAIL` line is superseded, not inherited.
- `constraints` **PASS** — 23 core files, no runtime deps, no DOM/entropy in core. Independently
  grepped `src/core/broadphase/**` and `test/core/broadphase/**` for
  `Math.random|Date.now|performance.now`: the only hit is the *word* `Math.random` inside a
  helpers.ts comment saying not to use it. Layouts use `createRng` from the foundation PRNG.
- `unit` **PASS** — `tsc --noEmit` clean, 24 files / 257 tests. Broadphase alone: 30 tests
  (8 in `aabbs.test.ts`, 22 in `sap.test.ts`), green in isolation in 0.6 s.
- Exports diffed against the contract's `## Exports` block by hand: `AabbArrays`,
  `createAabbArrays(capacity?)`, `computeAabbs(s, h, out)`, `PairList`,
  `createPairList(capacity?)`, `findPairs(s, aabbs, out)`, `BROAD` — all seven present, exact
  signatures, `BROAD`'s three fields at the contract's values.

**Acceptance, item by item**

1. *Gate exits 0* — **yes**, unconditionally, twice.
2. *Every contract export with its exact signature* — **verified**, see above.
3. *Brute-force O(n²) reference asserting order over ≥6 seeded mixed layouts* — **verified, and
   the reference is genuinely independent.** `brutePairs` shares no sort helper with `sap.ts`: it
   is a nested `i<j` loop over `aabbOverlap` from `src/core/math/aabb`, with no sort at all —
   contract order falls out of the loop structure, so `toEqual` on the array tests set *and*
   order in one assertion. 8 seeds (6 required), each a `randomLayout` of 48 bodies with ~20%
   static, ~25% of the dynamics asleep and ~15% sensors. Non-vacuous: I instrumented the
   reference and it returns **46, 57, 56, 65, 58, 51, 50, 67** pairs for the eight seeds, and the
   test itself asserts `reference.length > 8`.
   **The anti-vacuity claim checks out, and it is not marginal.** The handoff says a test proves
   the raw `minX` emission order differs from the final order; the test only asserts
   `differing > 0` over 6 seeds, so I measured it: the raw sweep order differs from the emitted
   order on **8 of 8** seeds. There is no seed in the suite where the re-sort is a no-op.
4. *Thin-wall sweep test* — **verified, including the control.** 0.1 m circle at 30 m/s (0.5 m per
   step) vs a 0.02 m wall 0.4 m ahead pairs at `h = 1/60`; the same geometry at `h = 0` yields
   `count === 0`, so the pair comes from the sweep and not from `margin` bridging the 0.29 m gap.
   A second test confirms a body travelling *away* at −30 m/s is not paired. Mutating
   `sweepFactor` to 0 kills both the thin-wall test and `aabbs.test.ts`'s
   "contains both the current and the post-step transform" — the handoff's "2 failures" figure
   reproduces exactly.
5. *Static–static / asleep–asleep excluded, awake–asleep included, each tested* — **verified by
   mutation, not by reading.** Static bodies are *not* flagged `Asleep` at push
   (`store.ts:134-135` sets only `Static`/`Sensor`), so the two exclusions are genuinely
   independent and each is independently killed. Sensors confirmed included.
6. *No allocation per step after warm-up* — **reproduced independently**, see Numbers.

**Mutation sweep — 27 mutants, 22 killed, 5 survived**

Run in a scratch copy at `/private/tmp/.../scratchpad/mut` (nothing in the repo was edited;
`git status` for `src/core/broadphase` and `test/core/broadphase` is clean). Each mutant was
applied, the broadphase suite run, then the file restored byte-for-byte.

The three the handoff claims, all confirmed: deleting the `(a,b)` re-sort → **11** failures
(8 reference seeds + the strict-ascending test + the anti-vacuity test + the buffer-reuse test);
asleep exclusion `both`→`either` → **11**; `sweepFactor` 0 → **2**. Exact numbers, as reported.

Also killed: static exclusion `both`→`either` (12); static exclusion deleted (10); asleep
exclusion deleted (10); X-prune `>`→`>=` i.e. touching no longer overlaps (1); Y-reject `>`→`>=`
(1); pair-sort tie-break on `b` reversed (11); emitting `(max,min)` instead of `(min,max)` (16);
`out.count = 0` reset removed (2); the `RangeError` capacity guard removed (1); sweep applied in
the wrong direction (2); sweep translating instead of extending (2); `margin` not applied (4);
`finite()` letting `NaN` through (1); the degenerate-box nudge removed (1);
`BOUND_LIMIT` 1e9→1e300 (1); circle `lminY` losing its radius (2); the inner `maxPairs` break
removed (1); sensors excluded (11); self-pairs allowed via `q = k` (17).

Survivors, with my reading of each:
- **`wy = sn*vx + c*vy` → `c*vy − sn*vx` in the polygon bound. The only survivor that matters —
  see D1.** A real sign error in the inlined rotation, undetected by all 30 tests.
- **`minX` sort tie-break reversed (`x < y` → `x > y`)**, and **replaced by a bare `ax <= ay`**.
  Both survive. Not a code defect: the `(a,b)` re-sort erases sweep order, so the tie-break has
  no observable effect on the output — except on *which* pairs are dropped once `maxPairs` is
  hit. See D3.
- **X-prune `break` → `continue`.** Pure performance; the result is identical because the Y
  reject and the exclusions still run. Benign, but it means nothing in the suite guards the
  `break` that makes this O(n log n + k) rather than O(n²) — only the handoff's timings do, and
  those are not in the gate.
- **The outer loop's `m < BROAD.maxPairs` guard removed.** Equivalent mutant: the inner
  `if (m >= BROAD.maxPairs) break` still clamps (removing *that* one is caught).

**Numbers (reproduced, with my own layout generator, not the handoff's harness)**

- Perf, 20 000 iterations of `computeAabbs` + `findPairs` after a 2 000-iteration warm-up, Node
  with `--expose-gc`: **200 bodies / 138 pairs → 74.95 µs**; **300 bodies / 224 pairs →
  125.21 µs**. The handoff reports 70.6 µs / 132 pairs and 129.7 µs / 288 pairs. Same magnitude
  on a different layout, so the §5 budget claim (≈0.8 % of a 16.6 ms frame at 300 bodies) stands.
- Allocation: `heapUsed` delta across those 20 000 iterations was **+2 720 B (n=200)** and
  **−321 552 B (n=300)**. The handoff's 304 B / 1 568 B do not reproduce to the byte and never
  will — a *negative* delta is proof that this metric is GC noise at this scale, not a
  measurement. **The claim those numbers support is nevertheless true**, and the structural
  argument is the load-bearing one, so I checked it directly rather than trusting the figure:
  there is no object, array or closure literal anywhere on the steady-state path of either
  function. The one closure (`grow` in `ensureCapacity`) is created *after* the
  `need <= out.capacity` early return, so it is not allocated on a non-growing call. Per-step
  allocation at 200 bodies × 20 000 steps would be megabytes, not kilobytes, so the measurement
  and the construction agree. Buffer identity is additionally asserted by `toBe` in both test
  files after 500 further calls.
- `maxPairs = 65536` clamp: reproduced at 400 coincident bodies (`count === BROAD.maxPairs`).

**Honesty check on the stated limitation**

Clean. The handoff puts angular tunnelling under `## What is not done` — "A fast-spinning thin
plank can still tunnel; ADR-010 accepts this and requires it be *reported*, not claimed" — and
the same limitation is already promoted into `TRAPS.md`, including the obligation that it appear
in `STATUS.md`. Nowhere does the module or the handoff claim full anti-tunnelling; `tuning.ts`'s
own header says `margin` "also covers the angular motion inside a sub-step, which the swept
bounds do not model". This is the right way to report a permitted gap. `STATUS.md` does not exist
yet, so the ADR-010 obligation remains open on the **orchestrator**, not on this task.

**Defects for follow-up — all low severity, none blocking, none in the acceptance list**

- **D1 — the bit-identity test cannot detect the drift class it exists to detect.**
  `aabbs.test.ts` pins `computeAabbs`'s inlined polygon arithmetic against `shapeAabb` over
  40 seeded **boxes**. A box's vertex set is symmetric under both coordinate sign flips, so its
  AABB extents are `|c|·w + |sn|·h` and `|sn|·w + |c|·h` regardless of which of the two rotation
  rows is negated — the mutant `wy = c*vy − sn*vx` produces *bit-identical* bounds for every box
  and passes all 30 tests. Arbitrary convex polygons are supported (`ShapeDesc.kind: 'polygon'`,
  up to 64 vertices via `makeShape`), and for those the mutant gives wrong bounds, i.e. false
  negatives, i.e. the tunnelling class ADR-005 calls a correctness bug. I verified the fix is
  cheap: adding six rotations of one asymmetric triangle
  (`[(-0.5,-0.2), (0.9,-0.2), (0.1,1.3)]`) to that test kills the mutant immediately while
  passing on the real code. **Fix: add one asymmetric polygon to the existing loop.** Also worth
  correcting in `TRAPS.md`, which currently states the 40-box test means "the duplication cannot
  drift silently" — true only for box-symmetric drift.
- **D2 — the handoff overstates the stale-AABB guard, in a way the next consumer will act on.**
  `## Requests` tells the world-pipeline author that "passing a stale `AabbArrays` after bodies
  were added throws rather than dropping pairs". It throws only when
  `aabbs.capacity < s.count`. Because `createAabbArrays` defaults to 256 and grows by doubling,
  the normal case has spare capacity and there is no throw: I confirmed that with 4 bodies, an
  `AabbArrays` of capacity 32, and two bodies pushed at (50, 50) without recomputing,
  `findPairs` returns silently with rows 4 and 5 still `[0,0,0,0]` — a degenerate point box at
  the origin — emitting false positives `(0,4)` and `(0,5)` and capable of missing every real
  pair those two bodies have. Exactly the symptomless tunnelling the `RangeError` was added to
  prevent, just one branch over. The *correct* advice to `world.md` is unchanged (call
  `computeAabbs` every sub-step after any add or remove); only the claim that misuse is caught is
  wrong. Cheapest real guard would be a generation counter on the store compared in `findPairs`.
- **D3 — the `(minX[i], i)` tie-break is specified but not pinned by any test.** The contract
  demands it and the implementation delivers it explicitly: a hand-written bottom-up merge sort,
  no `Array.prototype.sort`, tie-break visible in the comparison. But reversing or removing the
  tie-break changes no test outcome, because the `(a,b)` re-sort makes sweep order unobservable.
  That is a desirable property, not a gap — with one exception: once `maxPairs` clamps, *which*
  pairs are dropped depends on sweep order, and the clamp test asserts only `count`. No action
  required; recording it so nobody later mistakes "mutant survived" for "code wrong".
  Separately, `TRAPS.md` justifies the explicit sort with "V8's sort is not stable for all
  inputs". That has not been true since V8 7.0 / Node 11. The decision is still right (the
  contract bans it, and a comparator on an index array allocates); the stated reason is not, and
  a future agent who checks the fact may conclude the whole trap is stale.

**On the factory feedback in the handoff**: both points were valid and both are now fixed — the
`boundaries` gate separates peers' files, and this task's green `unit` run is reproducible. The
second half of the `unit` complaint still stands in principle (a red peer file reddens everyone's
gate at stage `core-unit`), but PROTOCOL §4a already resolves it procedurally by running the
gatekeeper at wave boundaries, which is what happened here.
