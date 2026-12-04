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
