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

## Gate — attempt 1 — gatekeeper — 2026-12-04T02:50:00Z

**Verdict**: PASS

**Scripts**: `node factory/gates/gate.mjs core-unit --task T010`
```
GATE_RESULT PASS :: boundaries:PASS seals:PASS constraints:PASS unit:PASS
```
- `boundaries` → PASS — 20 files in boundary, 0 unowned, 0 forbidden. The 13 "claimed by another
  task" files are `src/core/fields/**` and `src/core/rules/**` (T007/T008), as the handoff says.
  Attribution confirmed from the commit rather than the diff: `git show --stat 6705f1e` is the
  only commit touching this task's source, and its T010-attributable files are exactly
  `src/core/{bodies/material.ts,bodies/store.ts,shapes/shape.ts}` plus the four test files,
  `DEFECTS.md` and this task file. Nothing outside `allowed:`.
- `seals` → PASS, but see **finding 1** — it passes for a reason that is not the reason it looks
  like, and this task's files need a re-seal before that is true.
- `constraints` → PASS — 29 core files, no banned deps, no DOM/entropy in core.
- `unit` → PASS — typecheck + 29 files / 374 passed / 1 skipped. Re-run independently: same.

### Mutation verification — every claim re-applied from scratch

The handoff's table is the deliverable this task turns on, so I did not read it as evidence. I
rsync'd the tree to a scratch copy outside the repo (`scratchpad/verify`, `node_modules`
symlinked), re-derived all eleven mutants from the DEFECTS descriptions, and ran each one myself.
**The repo working tree was never mutated**; `git status --porcelain` is empty and all seven
mutated files are byte-identical to the repo copies afterwards (verified by sha256, not by trust).

| Mutation | Claimed | Measured | |
|---|---|---|---|
| `build.ts` union → `parent[rb] = ra` (M20) | 2 red: contact high-first, joint high-first | **exactly those 2**, 49 pass | ✔ |
| `build.ts` union → `ra > rb` (by higher index) | 7 red incl. both | **7 red** incl. both | ✔ |
| `build.ts` contact loop → `if (a >= b) continue` | 2 red: contact high-first, descending chain | **exactly those 2** | ✔ |
| `sleep.ts` both tolerances `<` → `<=` (M15) | 1 red: tolerance boundary | **exactly that 1** | ✔ |
| `sleep.ts` timer `>=` → `>` (M5) | 1 red: the `timeToSleep/2` timer | **exactly that 1** | ✔ |
| `build.ts` drop `contactAdmitted` (M11) | 2 red: mechanism + new consequence | **exactly those 2** | ✔ |
| `shape.ts` `nx[i] = ey / len * 0.5` | one-sided passes, two-sided fails | **3 red two-sided vs 2 red one-sided** | ✔ |
| delete `setOrigin`'s `localC === 0` fast path | 1 red: the `-0` test | **exactly that 1**, 373 pass | ✔ |
| delete `originOf`'s fast path | 374 green (unobservable) | **374 passed / 1 skipped** | ✔ |
| remove both `makeShape` area checks | 1 red: `makeShape` overflow test | **exactly that 1**; store test still green | ✔ |
| remove `pushBody`'s `deriveMass` pre-flight | 1 red: the five-route store test | **exactly that 1** | ✔ |

Eleven for eleven, with no over-claim and no mutant that reds a wider blast radius than stated.
Two places where the handoff volunteered a *limit* on its own coverage also check out:

- **The descending-chain test does not kill M20.** Confirmed — it is absent from M20's 2 failures
  and present in the `a >= b` mutant's 2. The handoff recording this distinction instead of
  banking the test as M20 coverage is the single most reassuring thing in it, given that
  mislabelled coverage is what D004 *is*.
- **D003.1's `Math.abs` is load-bearing on exactly one assertion, and it is not the one in the
  brief.** The short-normal mutant reds 3 tests two-sided and 2 one-sided; the delta is
  `shape.test.ts`'s 64-vertex polygon test (line 161). The box test named in the brief
  (line 56) pins exact normal literals and fails either way. **Implementing only the line the
  brief named would have produced a non-biting D003.1 fix that read as coverage.** The handoff's
  decision to fix all three `hypot` assertions is what makes this defect actually closed; I would
  have failed the narrow reading of the brief.

I also tested the one future-proofing claim, since it is the whole justification for diverging
from the gatekeeper's probe: with `h = SLEEP.timeToSleep / 2`, retuning `timeToSleep` to `0.3`,
`0.123` and `0.7` leaves `sleep.test.ts` green (27 passed each), and at `0.3` the M5 mutant still
kills the timer test. A literal `h = 0.25` would stop landing on the boundary at any
`timeToSleep != 0.5` and the test would silently stop biting. The divergence was correct.

### D001 — the handoff's central claim is true, and the acceptance criteria were wrong

This is the one finding worth the token cost, so I measured it rather than reasoning about it. I
removed the `pushBody` pre-flight (leaving *exactly* the fix the brief preferred and the
acceptance criteria encoded) and probed the store state after the throw on all five descs:

```
circle 1e200            threw RangeError (makeShape)  count=0 byId=0           GHOST=false
box 1e200               threw RangeError (makeShape)  count=0 byId=0           GHOST=false
circle 1e80             threw RangeError (mass)       count=1 byId=1 invMass=0 GHOST=true
polygon 1e100           threw RangeError (mass)       count=1 byId=1 invMass=0 GHOST=true
box 1e100 density 1e200 threw RangeError (mass)       count=1 byId=1 invMass=0 GHOST=true
```

So: the brief's preferred fix, implemented exactly as the acceptance line specifies ("rejected by
`makeShape` with `RangeError`"), passes this gate and leaves **three live routes to the identical
ghost body** — one of them through the polygon path the brief held up as the correct model. On the
shipped tree the same probe gives `count=0 byId=0 GHOST=false` for all five. D001 is closed by
more routes than were asked for, and `DEFECTS.md`'s `**Correction (T010)**` paragraph is accurate.

I checked the two layers are not redundant and that neither over-rejects. `makeShape`'s new
expressions (`Math.PI * r * r`, `w * h`) are character-identical to `massprops.ts:24,31`, so the
two cannot disagree. Scanning the overflow edge: `circle r = 1e150` and `box 1e154` have finite
areas and **infinite `unitInertia`** — accepted by `makeShape`, correctly caught by the pre-flight.
No radius or extent is rejected whose `massProps` area is finite. Both layers earn their place.

### Scope discipline

- **`src/core/islands/**` is untouched.** `git diff 7f667e7 HEAD -- src/core/islands` is empty.
  Test-only, as required. (The islands *test* files are not in `6705f1e` — they were swept into
  `2e3afe9`/`8c36f33`, which is the incident the handoff reports. They are in `HEAD` and gated.)
- **The `deriveMass` factoring is the fix, not an improvement pass.** A pre-flight has to answer
  "is this desc viable?" without a store row, and `recomputeMass(s, i)` cannot be asked that. The
  only alternative was duplicating the overflow predicate in `pushBody` — two copies of a throw
  condition, which is worse. Nothing was reordered: `s.count = i + 1` still precedes the row and
  `recomputeMass` still writes it, so the `TRAPS.md` invariant holds. Not scope creep.
- No other refactoring. The only pre-existing assertion changed is the `hypot` line, which got
  strictly stronger; the renamed islands test kept its body verbatim.
- Cost, noted not charged: `pushBody` now calls `massProps` three times per body (its own `mp`,
  the pre-flight's, `recomputeMass`'s). Load-time only, and the handoff declares it.

### D003.2 — checked, not accepted on trust

Both halves hold. Deleting `setOrigin`'s fast path reds exactly the new `-0` test; deleting
`originOf`'s leaves 374 green, so the T002 gate's reasoning (`cx - 0` is exact for every finite
`cx` including `-0`) stands and there is correctly **no** test claiming otherwise. The comment on
the new test explains this to the next reader, which is the right place for it.

### Findings

**1 — `seals.json` has baselined two of this task's files as T002-verified content. Not
attributable to T010; needs the orchestrator.** The `seals` gate reports 4 changed-but-authorised
T002 files and does *not* list `src/core/bodies/material.ts` or `src/core/shapes/shape.ts` — both
of which T010 changed (+32/-20 and +8). The reason is that the sealed digests for those two files
equal their **current** content, not T002's:

```
sealed material.ts ebabda0bed999ed7 == working tree ebabda0bed999ed7, but 66e2ab4 blob = 55388c139b3cadd2
sealed shape.ts    331f58fa84a1df95 == working tree 331f58fa84a1df95, but 66e2ab4 blob = 40047c00f59d329e
```

`seal.mjs` hashes the **working tree**, and the seal was taken in `66e2ab4` — mid-wave, while
T010's edits to those two files were uncommitted. So the seal recorded T010's then-unverified
work as T002's verified baseline. No integrity claim is violated and nothing shipped wrong (I
verified the content is the T010 work I just gated), but the gate is currently blind to those two
files and would stay blind to a later unauthorised change to them. This is the §4a failure mode
one layer up: *the seal is also a measurement of the tree, and the tree has no author.* Two
actions for the orchestrator — re-seal T010 now (which fixes this instance), and consider making
`seal.mjs` refuse to seal a path that is dirty relative to `HEAD`, since a seal taken over
in-flight work is worse than no seal.

**2 — two assertions in the new store test cannot fail.** `store.test.ts`:
`expect(s.invMass[0]).toBe(0)` and `expect(s.mass[0]).toBe(0)`, commented "The ghost's signature".
A fresh `createBodyStore` has both at `0` and the ghost has both at `0` — my probe output above
shows `invMass=0 mass=0` in the ghost *and* clean cases. They are vacuous in both directions, and
the comment misdescribes what they prove. The test bites regardless, through `count`, `byId.size`
and the `toEqual([])` on `id`/`shape`/`desc` (verified: that is what reds under the mutant), so
this is cosmetic — but it is a weak assertion of precisely the D003 class, inside the task that
fixed D003. Worth a line in `TRAPS.md`: an assertion on a zero-initialised column cannot
distinguish "not written" from "written wrong".

**3 — two cosmetic staleness risks.** The store test's doc comment says "The four cases" over a
list of five. And `sleep.test.ts`'s new test is titled "...exactly (h = 0.25)" while its body
deliberately computes `h` from `SLEEP.timeToSleep` precisely so it is not 0.25 after a retune —
the title is the one thing in that test that goes stale, which inverts its purpose. Neither
affects behaviour; neither is worth an attempt.

**4 — the acceptance criteria contradicted themselves and the handoff was right about it.** "All
three DEFECTS.md entries" vs "All seven DEFECTS.md entries (D001, D003.1, D003.2, D004, D005,
D006)" — a six-item list called seven, after an earlier line said three. The six sub-defects live
in five headings (D003 covers .1 and .2); all five read `**Status**: fixed (T010)` and all five
carry an accurate `**Fixed by (T010)**` paragraph. Satisfied.

| # | Acceptance item | Result | Evidence |
|---|---|---|---|
| 1 | `gate.mjs core-unit --task T010` exits 0 | PASS | `GATE_RESULT PASS` above, re-run |
| 2 | D001: both overflow descs rejected by `makeShape`; store provably untouched; a test for each | PASS | `shape.test.ts` "rejects finite extents whose area overflows" (reds when the checks are removed); `store.test.ts` asserts `count`, `byId.size` and empty `id`/`shape`/`desc` over five routes. Store-untouched independently probed on all five — `count=0 byId=0` throughout |
| 3 | D001 fixed at `makeShape`, not papered over in `pushBody` | PASS **and exceeded** | the `makeShape` checks are present and remove the documented asymmetry; the `pushBody` pre-flight is *additional*, and necessary — three routes with finite areas reach the ghost without it (measured above). The pre-flight is not a paper-over: it adds a check ahead of the mutation and reorders nothing |
| 4 | D003.1: `Math.abs` added; fails in either direction | PASS | 3 red two-sided vs 2 one-sided under the `* 0.5` mutant; the biting assertion is line 161, fixed only because the dev went past the briefed line |
| 5 | D003.2: one `setOrigin` `-0` test, and none claiming `originOf`'s fast path is observable | PASS | deleting `setOrigin`'s fast path → 1 red; deleting `originOf`'s → 374 green. No such test exists, and a comment says why |
| 6 | D004/D005/D006 closed test-only; `src/core/islands/**` untouched | PASS | `git diff 7f667e7 HEAD -- src/core/islands` empty; six islands mutants verified above |
| 7 | Each new test verified to bite by applying its target mutation | PASS | all eleven re-applied independently; table above. The two self-declared limits (descending chain ≠ M20; abs load-bearing on one line) are both correct |
| 8 | All DEFECTS entries → `Status: fixed` | PASS | D001, D003, D004, D005, D006 all `fixed (T010)`; see finding 4 on the miscount |
| 9 | Full suite green, no test weakened, before/after counts | PASS | 257→374 passed / 1 skipped. The +117 is mostly T007/T008 landing in parallel; the 10 attributable to T010 match the per-file counts in the handoff (build 21→24, sleep 25→28, store 12→14, state 9→10, shape 15→16). No assertion weakened |

**Honesty assessment**: the handoff is accurate everywhere I could check it, which is everywhere.
It volunteers two limits on its own coverage and one correction to its own brief, all three of
which survive independent measurement; it reports the mutation window it leaked into `HEAD`
rather than letting it pass; and it declines to lift two scratch probes with a stated reason
instead of padding the count. The one thing it got wrong — the vacuous `invMass`/`mass`
assertions in finding 2 — is cosmetic and does not touch a claim it makes.

**Not attributable to this task**: finding 1 (the seal baseline). Routed to the orchestrator; it
does not fail T010 and must not send it back.

**Orchestrator actions**:
1. `node factory/bin/seal.mjs T010 --note "gatekeeper PASS attempt 1"` — and note that this is
   also the fix for finding 1, since it rebaselines `material.ts`/`shape.ts` against gated content.
2. Consider having `seal.mjs` refuse to seal a path dirty relative to `HEAD` (finding 1).
3. Promote two items to `TRAPS.md`: the zero-initialised-column vacuity (finding 2), and
   "a `**Fix**:` field in `DEFECTS.md` is a hypothesis to re-derive, not a confirmed remedy" —
   the handoff's factory feedback, which this gate independently confirmed is worth the rule.
4. Reorder `DEFECTS.md` so the five fixed entries no longer sit under `<!-- open defects first -->`
   (the handoff correctly declined to touch a shared file mid-wave).
5. `invariant-engineer` request stands and is a good one: *no body in the store has
   `invMass === 0` unless `BodyFlag.Static` is set*. It is the oracle D001 lacks, and my probe
   shows `count=1, invMass=0` is the exact signature it would have caught.
