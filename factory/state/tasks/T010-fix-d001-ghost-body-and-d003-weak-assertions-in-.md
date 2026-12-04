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
- [ ] The full suite is still green with no test weakened; state the before/after counts
