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
