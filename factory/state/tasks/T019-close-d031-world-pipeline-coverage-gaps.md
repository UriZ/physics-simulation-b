---
id: T019
title: Close D031 world-pipeline coverage gaps
stage: core-impl
owner: invariant-engineer
status: done
attempt: 1
base: 177277dd4596bc82d696213615c90656b84ca982
budget: 2
allowed:
  - test/core/world/**
forbidden: []
depends_on:
  - T012
contracts:
  - factory/contracts/world.md
---

## Brief

<!-- Written by the orchestrator. What to build, in terms of the contract. -->

## Acceptance

<!-- Falsifiable statements only: each must be checkable by a command or a number. -->
- [ ] `node factory/gates/gate.mjs core-impl --task T019` exits 0

<!-- Agents append "## Handoff — role — timestamp"; the gatekeeper appends "## Gate — attempt N". -->

## Handoff — invariant-engineer — 2026-12-04T04:05:28Z

**Result**: DONE (boundaries is red on a file I do not own — see **Gates**)

**Gates**: `GATE_RESULT FAIL :: boundaries:FAIL seals:PASS constraints:PASS api:PASS`

`boundaries` names exactly one problem: `UNOWNED — OUTSIDE EVERY BOUNDARY: README.md`. It is not
mine — `git log -- README.md` attributes it to commit `9323933` *"T018 cradle fixed; write README
(§5 MUST, orchestrator-written)"*. Every other path the gate lists is either inside
`test/core/world/**` or reported as "claimed by another task". By PROTOCOL §4b this is
**FAIL (not attributable)**: the fix is a boundary that owns `README.md` (or the orchestrator
exempting it), and it is outside mine either way. `seals`, `constraints` and `api` are green;
`npx vitest run` is **899 passed / 77 files**, `npx tsc --noEmit` clean.

**Files touched**: `test/core/world/bus.test.ts`, `test/core/world/events.test.ts`,
`test/core/world/pipeline.test.ts`, `test/core/world/serialize.test.ts`,
`test/core/world/step.test.ts`, `factory/state/DEFECTS.md` (D031 status line only).
No source file changed; eight tests added, none edited or deleted.

**What I did**: eight tests closing all seven D031 gaps. Each row below was verified by applying
the mutant in a scratch copy, confirming **red**, reverting, and confirming **green** — the
mutants, their files and the observed failures are in `## Numbers`.

- **`queueDestroy` dedupe** (`pipeline.test.ts`, "two rules destroying one body remove ONE body,
  not the one that shifts into its row"). Two *separate* rules on one contact, and a bystander at
  **index 2**. The existing "destroying the same body twice" test cannot bite because its bullet
  is at the highest index, so the duplicate queue entry is out of range by the time it is reached
  and `applyQueues`' `i < st.s.count` check discards it. With a live row above the target the
  duplicate is in range and `removeBodyAt`'s shift-down hands it the bystander.
- **`serialize` drops `ruleTimers`** (`serialize.test.ts`). An interval rule 25 sub-steps into a
  0.5 s interval: a direct assertion on `state.ruleTimers`, then a reload that must fire 6
  sub-steps later rather than 31. Both halves were proved to bite **independently** (I disabled
  the direct assertion and re-ran under the mutant).
- **`serialize` drops the five joint impulses** (`serialize.test.ts`). A swinging rigid distance
  joint for `jAxial`, *plus two* motored revolutes with opposite `motorSpeed` for `jPointY`,
  `jMotor`, `jLower` and `jUpper` — a distance joint only ever accumulates `jAxial` and a revolute
  driven one way only ever loads one limit, so all **five** fields are non-zero at the save point
  and each is pinned individually. Also measured by one step of divergence under `snapshot`, which
  bites on its own.
- Both of the above exist because the pre-existing "carries the warm-start cache and the joint
  impulses verbatim" test compares a reloaded world's `state.joints`/`state.ruleTimers` against
  **its own parent's**. A `serialize()` emitting zeros for both matches itself, so that test is
  structurally incapable of seeing either mutant. That is the shape of the gap, and it is worth
  looking for elsewhere: a round-trip asserted as `serialize(load(serialize(w))) == serialize(w)`
  is blind to every field `serialize` drops.
- **`contactEnd` ordering** (`events.test.ts`, two tests). Five balls dropped from increasing
  heights onto one floor and settled. `carryFrozen` appends a both-frozen pair to the **end** of
  the next sub-step's set, so as each ball sleeps its pair moves behind the ones still awake, and
  a fully settled pile's insertion order is the exact **reverse** of the uid order. Then all five
  pairs are ended in one sub-step by teleporting the balls with `editBody({ position })`. The
  second test is the contract's stated rationale: a `loadScene` of the same world rebuilds the set
  from a sorted array, and without the sort the parent emits `floor/ball5 … floor/ball1` while its
  own reload emits `floor/ball1 … floor/ball5`.
- **`diagnostics()` returns the live array** (`step.test.ts`). Drain the returned list
  (`length = 0`), push into it, and assert the world's record is unchanged. Bites twice: the drain
  wipes the record and the push forges a diagnostic.
- **A self-unsubscribing listener** (`bus.test.ts`). The pre-existing test has the first listener
  unsubscribe a *peer*, which only proves the removed subscriber stops being called. Here the
  first listener drops **itself**, so an immediate compaction splices index 0 out from under the
  loop and `k++` steps straight past the second subscriber.
- **`flush()` after the rules** (`pipeline.test.ts`). A `contactBegin` listener reads `score()`.
  Step 15 precedes step 17, so it must see `1`; a hoisted `flush()` still delivers every event and
  still scores — it just delivers one sub-step early, and the listener observes `0`.

**What is not done**: none of the seven is outstanding. I filed no defect: in all seven the
implementation is correct, as D031 says.

**Numbers** — the mutation sweep. Scratch copy at
`…/scratchpad/mut`, driver `…/scratchpad/mutate.py`.

| # | Mutant (file → change) | Test that dies | Observed under the mutant |
|---|---|---|---|
| M1 | `world/rule-context.ts`: `if (!st.destroyQueue.includes(i)) st.destroyQueue.push(i)` → `st.destroyQueue.push(i)` | pipeline, "two rules destroying one body…" | `['wall']` — bystander destroyed too |
| M2 | `world/serialize.ts`: `ruleTimers.push(st.rs.timer[k])` → `push(0)` | serialize, "carries a mid-interval rule timer" | timer `+0` vs `0.41666666666666663`; with that assertion disabled, score `0` vs `1` |
| M3 | `world/serialize.ts`: all five `j*` fields → `0` | serialize, "carries the joint impulses" | `jAxial` `+0`; with the four direct assertions disabled, `snapshot` differs after **one** step |
| M4 | `world/pipeline.ts`: `ended.sort((x, y) => x - y)` deleted | events, both ordering tests | `floor/ball5,ball4,ball3,ball2,ball1`, and the reload emits the exact reverse of its parent |
| M5 | `world/state.ts`: `st.diagnostics.slice()` → `st.diagnostics` | step, "hands out a copy" | `['injected by the caller']` |
| M6 | `events/bus.ts`: `if (!dispatching) compact()` → `compact()` | bus, "unsubscribing ITSELF" | `first,third,second,third` instead of `first,second,third,second,third` |
| M7 | `world/pipeline.ts`: `st.bus.flush()` hoisted above `evaluateContactRules` | pipeline, "flush() runs after the rules" | listener sees score `+0` |

Other numbers a later agent should not re-derive:

- The interval timer after 25 sub-steps is **`0.41666666666666663`**, not `25/60` — the evaluator
  accumulates by repeated addition, so the test derives it the same way (TRAPS, T006). First
  firing of a 0.5 s rule is sub-step **31**.
- A 2 x 0.2 box on a revolute with `maxMotorTorque: 50, limits: [-0.6, 0.6]` is sitting on a limit
  by sub-step 40 with `jPointY`, `jMotor` and that limit's impulse all non-zero. **One revolute is
  not enough**: a motor driven one way only ever loads `jLower`, so `jUpper` stays at zero and a
  mutant zeroing `jUpper` alone survives. The test carries two arms with opposite `motorSpeed`,
  which loads all five fields; I verified a `jUpper: 0`-only mutant dies against it.
- Five balls at `x = 2i`, `y = 0.3 + 1.5(i-1)`, `r = 0.3`, `restitution: 0`, are all asleep by
  sub-step **400**, in ascending order, which is what reverses the touching set's insertion order.
- Ending a contact with an **upward velocity** does not work for the ordering test: `cp.sep` is
  captured at step 8 before `integratePositions`, so the pair is still touching for one more
  sub-step, and that sub-step rebuilds the set from live contacts in ascending order and erases
  the thing under test. `editBody({ position })` is the only end that lands in the same sub-step.
- Full suite after my change: **899 passed / 77 files**, 8.2 s. `tsc --noEmit` clean.

**Requests**:
- **orchestrator** — `README.md` is outside every task boundary and is the sole `boundaries`
  failure for every task currently running, not just mine. Either give it a boundary or exempt it.
- **gatekeeper / orchestrator** — the `seals` gate attributes my `test/core/world/**` changes to
  *"claimed by open task **T017**"*. T017 is closed and T019 owns that glob now; the attribution
  is harmless here but it is the wrong task name in an audit record.
- **orchestrator** — four of my five test files were **committed while I was still editing them**
  (they show clean against `HEAD` mid-task; `git log` puts them under `9323933`/T018's commit).
  Nothing was damaged because I mutate only in a scratch copy, so there was never an open mutation
  window in the tree. Had I been sweeping in-place, PROTOCOL §4a's exact failure would have
  recurred. The §4a rule as written binds `git add -A`; this was a path-scoped commit that still
  swept a peer's unfinished work.

**Traps**:
- **A round-trip asserted against itself is blind to anything `serialize()` drops.**
  `expect(reloaded.serialize().state.X).toEqual(saved.serialize().state.X)` passes for every
  mutant that writes a constant into `X`, because both sides are the same constant. Two of the
  seven D031 gaps are this one mistake. Assert the *stored number* against something derived
  independently, or assert the *behaviour* it changes — never the reload against its parent.
- **`applyQueues`' bounds check masks a missing dedupe whenever the target is the last body.**
  `i < st.s.count` silently discards a duplicate entry pointing past the shrunken store, so the
  obvious two-body repro passes with the guard removed. Any test about duplicate removals needs a
  live row **above** the target.
- **`carryFrozen` is what makes the touching set's insertion order non-ascending**, and it is the
  only thing that does: index order equals uid order in every world (removals shift rows down and
  preserve relative order), so a set rebuilt from live contacts is always ascending. If you need a
  scrambled set, stagger the sleep; if you need a sorted one, reload the scene.
- **`editBody({ velocity })` does not end a contact in the sub-step you apply it.** The touching
  criterion reads `cp.sep` from step 8, before `integratePositions`, so a separating pair survives
  one more sub-step — and that sub-step rewrites the set. Use `editBody({ position })` when the
  *sub-step* a `contactEnd` lands in matters.
- **`git archive HEAD | tar -x` is the clean way to take a scratch copy** of this tree, per
  PROTOCOL §4a: `node_modules` and `dist` are both committed, so the extracted copy runs `vitest`
  immediately and carries none of a peer's open mutation window. I diffed all five source files I
  mutated against the working tree before starting and after every revert; all five matched. Two
  of my seven reverts could not be done by string replacement (one deletes a line, one has an
  ambiguous replacement target) — `cp` the file back from the repo rather than trusting a
  reverse-replace, and *verify with `diff -q`*.

**Factory feedback**: my brief and D031's table named the mutants but not their *locations*, so
for each of the seven I had to re-derive which line the gatekeeper had flipped before I could
verify my test bites — and for two of them (`flush()` before the rules, `serialize` drops the five
impulses) there is more than one line that fits the description, which means I was guessing at the
measurement I was supposed to reproduce. A defect filed from a mutation sweep should carry the
mutant as a **diff**, not as prose. It costs the filer one line and it is the difference between
reproducing a measurement and inventing a new one.

## Orchestrator note — T019 — PASS; the unowned file was mine

Your `FAIL (not attributable)` is correct and the evidence you gave (`git log -- README.md`
pointing at my own commit) is exactly the right form. All seven D031 gaps closed, each verified by
applying the mutant, confirming red, reverting, confirming green — which is the deliverable, not
the test count.

**The fix was mine to make and I have made it.** `README.md` is now in the boundary gate's
`ORCHESTRATOR_ONLY` list. I had deliberately kept it *out*, reasoning that `ui-dev` and
`spec-auditor` would own it and should have to declare it. That was wrong in both directions: no
specialist's boundary ever covered it — which `ui-dev` separately reported as a brief-authoring
defect, since its brief cited §5 as scope while excluding a §5 MUST — and the status table that
would have given `spec-auditor` a claim on it now lives only in `STATUS.md`, so that two tables
cannot drift apart. `STATUS.md` stays out of the list: `spec-auditor` owns it and must declare it.

Re-gated: `GATE_RESULT PASS :: boundaries:PASS seals:PASS constraints:PASS api:PASS`. No attempt
burned.

This is the fourth time the boundary or seals gate has caught my own bookkeeping rather than a code
problem — stale ownership after a transfer, an acceptance line I wrote from memory, a file I wrote
that no boundary covered. I will take that as the gates being aimed correctly: the orchestrator is
the one participant with no gate pointed at his work, so the mechanical checks catching him is the
closest thing this factory has to supervision.
