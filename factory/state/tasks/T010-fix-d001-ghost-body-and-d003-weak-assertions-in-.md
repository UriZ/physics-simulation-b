---
id: T010
title: Fix D001 ghost body and D003 weak assertions in bodies
stage: core-unit
owner: physics-dev
status: ready
attempt: 1
base: 7f667e72255c51b47c90f7eaf172cb306e1f33b2
budget: 2
allowed:
  - src/core/bodies/**
  - src/core/shapes/**
  - test/core/bodies/**
  - test/core/foundation/**
  - test/core/islands/**
forbidden: []
depends_on:
  - T002
contracts:
  - factory/contracts/bodies.md
  - factory/contracts/foundation.md
---

## Brief

Fix three defects the `gatekeeper` found in T002 by mutation sweep. All three are in
`factory/state/DEFECTS.md` with full diagnosis — read them there, the hypotheses are confirmed
rather than guesses, so you should not need to re-diagnose.

**D001 — `pushBody` leaves a ghost body when `recomputeMass` throws.** `makeShape` checks extents
for finiteness but not overflow, so `{ kind: 'box', width: 1e200, height: 1e200 }` and
`{ kind: 'circle', radius: 1e200 }` are accepted; `s.count` is then incremented and the row
written, and `recomputeMass` throws on the resulting `Infinity` mass — leaving `count: 1`,
`mass: 0`, `invMass: 0` and a live `byId` entry. A zero-inverse-mass ghost body.

The root cause is an asymmetry worth fixing at its source: the **polygon** path rejects a
non-finite area inside `makeShape`, while the **circle and box closed forms do not**. Prefer
adding the same `Number.isFinite(area)` check to those two closed forms over reordering
`pushBody` — it fixes the class rather than the instance, and `makeShape` is already the
documented validation point that leaves the store untouched on `RangeError`. If you reorder
`pushBody` instead, preserve the ordering invariant in `TRAPS.md` (`count` set before the row is
written so `recomputeMass`/`setOrigin` see a valid body).

**D003.1** — `test/core/foundation/shape.test.ts:55` is `expect(Math.hypot(nx,ny) - 1)
.toBeLessThan(1e-12)` with no `Math.abs`, so it is one-sided. Add `Math.abs`.

**D003.2** — the `localC === (0,0)` fast path in `originOf`/`setOrigin` is uncovered: deleting it
from both leaves all 85 tests green. The gatekeeper worked out why, and it matters for what you
write: with `localC` exactly zero the slow path computes `cx - 0`, which is exact for every finite
`cx` *including* `-0`, so in `originOf` the fast path is a pure trig-call saving with **no
observable difference at all**. Only `setOrigin` differs (`-0 + 0 === +0`), and only for a `-0`
input. So do not write a test asserting `originOf`'s fast path is observable — it is not. Write
the one assertion that *is* real: **`setOrigin` preserves a `-0` origin component.** That is
T002's one overstated claim and the only thing closing it requires.

### Also: three islands coverage gaps (D004, D005, D006)

The T006 gatekeeper's mutation sweep left four survivors; three are real coverage gaps and all
three are **test-only** — the shipped `src/core/islands/` code is correct and you must not change
it. Your islands boundary is `test/core/islands/**` only, deliberately.

**D004 is the important one and it must land before the solver task starts.** No test supplies an
edge whose *first* endpoint has the higher body index. Consequently, replacing the union body in
`src/core/islands/build.ts` with the textbook first-root-wins `parent[rb] = ra` — the exact
traversal-dependent root choice `ADR-007` forbids — passes all 45 tests while producing garbage
island numbering. Island numbering is what the solver's Gauss-Seidel order and every determinism
oracle rest on, so the next person to "tidy" that function would break determinism silently and
pass the gate.

Note the subtlety in why the gap exists: `build.test.ts:138` is named "is independent of the order
edges are supplied in" but permutes the *sequence* of pairs, never the *orientation within* a
pair. Fix the coverage; consider whether that test's name should be narrowed too.

The gatekeeper left working probe tests you can lift verbatim — they pass against the shipped code
and kill the mutants. Find them at:
`/private/tmp/claude-501/-Users-urizonens-dev-sim-arm-b/ca1682e6-f60d-4a06-85ea-89980173a2af/scratchpad/mut/test/core/islands/probe.test.ts` and `probe2.test.ts`.
Read them, verify they pass against the real tree, and fold them into
`test/core/islands/build.test.ts` / `sleep.test.ts` rather than adding a separate probe file.
If those scratch files are gone, write the equivalents from the descriptions in `DEFECTS.md`.

- **D004**: contact high-index-first, joint high-index-first, and a descending chain.
- **D005**: boundary values on the tuning numbers — `|v| === linearTolerance`,
  `|w| === angularTolerance`, and a `h = 0.25` case where two additions hit exactly `0.5` so the
  timer's `>=` is actually observable. These matter because `tuning.ts` belongs to
  `solver-surgeon` and retuning will make the comparisons significant without warning.
- **D006**: an awake sensor overlapping a sleeping island leaves it asleep (the *consequence*;
  the mechanism is already covered).

**Verify each new test bites.** Apply the mutation it targets, confirm red, revert. Say which in
your handoff — a coverage fix that does not actually kill its mutant is worse than none, because
it reads as coverage.

### Scope discipline

This is a three-defect task, not an improvement pass. Do not refactor, do not add unrelated tests,
do not touch `src/core/bodies/store.ts` beyond what D001 needs. Every one of the 85 existing tests
must still pass, and the 257-test suite must stay green.

## Acceptance

- [ ] `node factory/gates/gate.mjs core-unit --task T010` exits 0
- [ ] D001: both overflow descs (`box` 1e200 and `circle` 1e200) are rejected by `makeShape` with
      `RangeError`, the store is provably untouched afterwards (`count`, `byId.size`), and there is
      a test for each
- [ ] D003.1: `Math.abs` added; the assertion now fails if a normal is non-unit in either direction
- [ ] D003.2: one test asserting `setOrigin` preserves a `-0` origin component — and no test
      claiming `originOf`'s fast path is observable, because it is not
- [ ] All three DEFECTS.md entries updated to `Status: fixed`
- [ ] D004/D005/D006: the three islands coverage gaps closed with **test-only** changes;
      `src/core/islands/**` is untouched (the boundary enforces this)
- [ ] Each new test verified to bite by applying its target mutation — state which in your handoff
- [ ] All seven DEFECTS.md entries (D001, D003.1, D003.2, D004, D005, D006) updated to
      `Status: fixed`
- [ ] The full suite is still green with no test weakened; state the before/after counts

## Handoff — physics-dev — 2026-12-04T02:34:00Z
**Result**: DONE

**Gates**: `GATE_RESULT PASS :: boundaries:PASS seals:PASS constraints:PASS unit:PASS`
(20 files in boundary, 0 unowned, 0 forbidden; 13 files "claimed by another task" are
`src/core/fields/**` and `src/core/rules/**` — not mine, see below)

**Files touched**:
- `src/core/shapes/shape.ts` (D001, +8)
- `src/core/bodies/material.ts` (D001, factored `deriveMass` out of `recomputeMass`)
- `src/core/bodies/store.ts` (D001, pre-flight guard in `pushBody`, +8)
- `test/core/foundation/shape.test.ts` (D003.1, D001)
- `test/core/bodies/store.test.ts` (D001)
- `test/core/bodies/state.test.ts` (D003.2)
- `test/core/islands/build.test.ts` (D004)
- `test/core/islands/sleep.test.ts` (D005, D006)
- `factory/state/DEFECTS.md` (six entries to `Status: fixed`)

`src/core/islands/**` untouched, as required.

**What I did**:

- **D001 needed two fixes, not one — the brief's preferred fix closes two repros, not the class.**
  I measured all six routes before writing anything. `makeShape`'s `Number.isFinite(area)` check
  catches only `circle 1e200` and `box 1e200`. Four more descs reach the *identical* ghost body
  (`count: 1, mass: 0, invMass: 0`, live `byId`) with a **finite** area: `circle r=1e80` (area
  3.14e160, `unitInertia` overflows), `box 1e100`, a `polygon` at `1e100` — so the polygon path
  the brief holds up as the correct model has the same hole — and any finite area with a large
  enough density, since `mass = density * area` and `makeShape` never sees the density. I did
  both layers: the `makeShape` area checks the acceptance asks for, **plus** the ordering fix
  that actually closes the class.
- The ordering fix preserves the `TRAPS.md` invariant rather than reordering around it. I factored
  `recomputeMass`'s body into a pure `deriveMass(shape, density, isStatic, id)` in `material.ts`
  and had `pushBody` call it as a pre-flight before writing any column. Nothing moved: `s.count`
  is still set before the row, `recomputeMass` still writes it, and there is one source of truth
  for the throw. Cost is one extra `massProps` per `pushBody`, at load only.
- **D003.1**: `Math.abs` added — at `shape.test.ts:56` as briefed, and at the two other `hypot`
  assertions in the same file (104, 161) which had the identical one-sided form. Fixing only the
  one line named in the brief would have left two live instances of the same defect.
- **D003.2**: one test, `setOrigin` preserves a `-0` origin component, and deliberately **no**
  test claiming `originOf`'s fast path is observable. I verified both halves of that claim rather
  than taking it on trust (numbers below).
- **D004**: three tests in `build.test.ts`, asserting `islandOf` as well as membership. Renamed
  the over-claiming test to "is independent of the sequence the edge **pairs** are supplied in"
  and left a comment naming the orientation axis as the thing the three new tests cover.
- **D005/D006**: three tests in `sleep.test.ts`. I did not lift the probes verbatim — the
  tolerance probe needed 200 `updateSleep` calls to observe what `sleepCandidate` asserts
  directly at the boundary, and the timer probe hardcoded `h = 0.25`, which stops landing on the
  boundary the moment `solver-surgeon` retunes `timeToSleep` — exactly the scenario D005 exists
  for. I used `h = SLEEP.timeToSleep / 2` instead (`x/2 + x/2 === x` is exact for any double).
- I did **not** fold in the other two probes from `probe2.test.ts`. The parent-scratch purity
  probe is not one of the three assigned defects, and `probe2`'s `toEqual`-exactness probe tests
  vitest, not this engine.

**Numbers**:
- Suite: **257 passed / 1 skipped (24 files)** at my start → **374 passed / 1 skipped (29 files)**
  now. Only 10 of that +117 are mine; the rest is `dev-fields` and `dev-rules` landing
  `test/core/fields/**` and `test/core/rules/**` in parallel. My 10: build.test.ts 21→24,
  sleep.test.ts 25→28, store.test.ts 12→14, state.test.ts 9→10, shape.test.ts 15→16.
- No test weakened. The only existing assertion I changed is `shape.test.ts`'s `hypot` line,
  which got strictly stronger.
- **Mutation verification — every new test, with what it kills.** Each applied, confirmed red,
  reverted:

  | Mutation | Mutant | Result |
  |---|---|---|
  | `build.ts` union → `parent[rb] = ra` (M20) | D004 | **2 red**: contact high-first, joint high-first |
  | `build.ts` union → union-by-*higher*-index | D004 | 7 red, incl. both of the above |
  | `build.ts` edge loop → `a >= b` continue | D004 | **2 red**: contact high-first, descending chain |
  | `sleep.ts` both tolerances `<` → `<=` (M15) | D005 | **1 red**: tolerance boundary |
  | `sleep.ts` timer `>=` → `>` (M5) | D005 | **1 red**: `h = timeToSleep/2` timer |
  | `build.ts` drop `contactAdmitted` from union loop (M11) | D006 | **2 red**: existing mechanism test + new consequence test |
  | `shape.ts` `nx[i] = ey / len * 0.5` | D003.1 | one-sided assertion **passes**, two-sided **fails** |
  | delete `setOrigin`'s `localC === 0` fast path | D003.2 | **1 red**: the `-0` test |
  | delete `originOf`'s `localC === 0` fast path | D003.2 | **374 green** — confirms it is unobservable |
  | remove the two `makeShape` area checks | D001 | **1 red**: `makeShape` overflow test (store test still green — the guard holds) |
  | remove `pushBody`'s `deriveMass` pre-flight | D001 | **1 red**: the five-route store test |

- **The descending-chain test does not kill M20.** A one-island partition is orientation-
  invariant, so `islandOf` is `[0,0,0,0,0]` under both unions. It kills the `a >= b` mutant
  instead. I kept it for that and recorded the distinction in D004 rather than letting it read as
  M20 coverage — that mislabelling is how D004 came to exist.
- D003.1's bite needed isolating: the short-normal mutant reds 3 tests in `shape.test.ts`, but
  two of those pin exact literals and fail either way. I ran the one-sided and two-sided forms
  side by side against the mutated shape to show the `Math.abs` is load-bearing on its own.

**What is not done**:
- `DEFECTS.md` still lists D001 and D003 at the top under `<!-- open defects first -->` even
  though both are now `fixed`. I did not reorder a shared file while peers are writing — the
  ordering is the orchestrator's to maintain.
- D001 has no oracle. Its entry says "**Oracle**: none yet — found by inspection, needs one", and
  that is still true; my tests are unit tests in `test/core/bodies/**`, not an invariant. The
  natural oracle is *no body is ever in the store with `invMass === 0` unless it is static*,
  which would also catch D007. That belongs to `invariant-engineer`.

**Requests**:
- **To `invariant-engineer`**: the oracle above — *no body in the store has `invMass === 0`
  unless `BodyFlag.Static` is set*. It catches D001's whole class at the pipeline level and
  overlaps the D007 oracle you already have (*no body asleep with non-zero velocity*).
- **To `orchestrator`**: two acceptance criteria in this brief are duplicates of each other and
  one of them is wrong — "All three DEFECTS.md entries" and "All seven DEFECTS.md entries (D001,
  D003.1, D003.2, D004, D005, D006)". That list is six items, not seven, and the earlier line
  says three. I set all six to `fixed`.
- **To `orchestrator`**: `src/core/bodies/material.ts` now exports `deriveMass` and `DerivedMass`.
  Not in the §2 surface, so the `api` gate is unaffected, but `world.md`'s implementer will want
  it: it is the only way to ask "is this desc viable?" without touching a store, which is exactly
  what `loadScene` needs for D002.

**Traps**:
- **`makeShape` cannot promise that `pushBody` will not throw, and no shape-level check can.**
  `mass = density * area`, so viability depends on a value `makeShape` never sees. If you are
  tempted to move the overflow guard "up into the shape where it belongs", the density route
  walks straight through it. The pre-flight `deriveMass` in `pushBody` is the only place the
  promise can be made.
- **Finite extents do not imply finite mass properties, and `unitInertia` overflows two orders of
  magnitude before `area` does.** A circle of `r = 1e80` has a perfectly finite area and an
  infinite inertia. Any new closed-form shape needs the inertia checked, not just the area.
- **A one-island assertion cannot detect a root-choice bug.** Union-find partitions are
  orientation-invariant; only the *numbering* across multiple islands distinguishes
  union-by-lower-index from first-root-wins. A test that builds one island and checks its members
  proves nothing about ADR-007, however descending its edge list looks. Assert `islandOf` across
  at least two islands.
- **Do not hardcode `h = 0.25` in a sleep-timer boundary test.** It is only on the boundary
  because `timeToSleep` is currently `0.5`. `SLEEP.timeToSleep / 2` stays on the boundary through
  a retune, which is the entire point of D005.
- **Mutating the shared working tree is unsafe while the orchestrator can commit.** My D005
  verification window — `>=` flipped to `>` in `islands/sleep.ts` for one test run — was
  snapshotted by commit `8c36f33` and shipped. I caught it from an unexplained `git diff` after
  restoring, not from any gate: a committed `>` passes all 374 tests, because that comparison is
  unobservable at `h = 1/60`, which is D005 itself. Reverted in `fd43d73`. Commits `2e3afe9` and
  `8c36f33` also swept up my in-flight islands tests. If you hold a mutation window, say so
  first; if you see a diff you did not write, do not assume it is a peer's.

**Factory feedback**:
- **A brief that says "the hypotheses are confirmed rather than guesses, so you should not need to
  re-diagnose" bought me a wrong fix, and only measuring first caught it.** D001's confirmed
  diagnosis was right about the mechanism and wrong about the remedy: it named the ordering fix
  and the `makeShape` fix as alternatives, recommended the latter as fixing "the class rather than
  the instance", and cited the polygon path as the correct model — when the polygon path has the
  same hole and the density route defeats the recommendation entirely. The acceptance criteria
  then encoded the weaker fix ("rejected by `makeShape` with `RangeError`"), so implementing
  exactly what was asked would have passed the gate, closed the defect, and left four live routes
  to the same ghost body. Suggest the confirmed/unconfirmed split in `DEFECTS.md` apply to the
  **diagnosis** only, and that `**Fix**:` always read as a hypothesis the implementer must
  re-derive — it is the field most likely to be written by whoever had least time to check it.
