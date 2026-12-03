---
id: T003
title: Narrowphase: circle-circle, circle-polygon, polygon-polygon SAT, manifolds
stage: core-unit
owner: physics-dev
status: ready
attempt: 1
base: 34c2b7cb097cbfcc57983368af6b1d89315ddca0
budget: 3
allowed:
  - src/core/collide/**
  - test/core/collide/**
forbidden: []
depends_on:
  - T002
contracts:
  - factory/contracts/collide.md
---

## Brief

Implement `factory/contracts/collide.md`: the narrowphase. Pure geometry — shapes and transforms
in, a `Manifold` out, no world state read or written. That purity is deliberate and it is what
lets the `invariant-engineer` test all three shape pairs standalone, so do not reach for the
`BodyStore` for anything except in `collidePair`.

This is the highest-risk module in the engine. A manifold with a slightly wrong normal produces
motion that looks entirely plausible and is wrong, and nothing downstream will tell you.

### Do this before you trust any of it

Verify each pair function against a case you worked out by hand, and put those cases in the
tests with the hand-computed numbers as literals, not as whatever the code produced:

- two unit circles at `(0,0)` and `(1.5,0)` → `n = (1,0)`, `sep = -0.5`, point at `(0.75, 0)`
- a circle against a box **face**, against a box **vertex**, and exactly on the **boundary**
  between the two regions
- two axis-aligned unit boxes overlapping by 0.2 in Y → a 2-point manifold, both `sep = -0.2`,
  `n = (0,1)` or `(0,-1)` depending on which is A
- a box rotated 45° resting on a box corner → 1-point manifold
- the separations at and just past `speculativeMargin`, confirming `false` past it

### Specifics that matter

- `(nx, ny)` points **from A to B** and that is the direction §2 `SimEvent.normal` reports, so
  nothing downstream flips it. Assert `|n| - 1 < 1e-9` in a test, not just by inspection.
- **`sep` is signed and negative when overlapping.** There is no second field anywhere with the
  opposite sign; "penetration depth" means `-sep`. Keep it that way.
- **The reference-face bias is contract, not polish** (`0.1 * linearSlop` towards keeping A's
  face). Without it a stack jitters for a reason nobody will trace back to here. See
  `factory/state/TRAPS.md`.
- **Feature ids**: `fid = (refIsB ? 1 << 12 : 0) | ((refFeature & 63) << 6) | (incidentFeature & 63)`.
  Build it from feature *indices* only — never a counter, never a hash of floats, never array
  order — because warm starting matches on it across steps and the solver packs it into a key.
  Test that `fid` is stable across two steps of a box resting on a box, and distinct for the two
  points of a 2-point manifold.
- Degenerate inputs return `false`, never `NaN`: exactly concentric circles (foundation's
  `normalize` returns `{0,0}` rather than NaN — rely on it), a contact point exactly on a vertex,
  a zero-length edge normal.
- Allocate nothing on the hot path; all output goes into the caller's `Manifold`.

## Acceptance

- [ ] `node factory/gates/gate.mjs core-unit --task T003` exits 0
- [ ] All five exported collide functions plus `collidePair`, `createManifold`, `resetManifold`
      and the `COLLIDE` tuning object exist with the contract's exact signatures
- [ ] Each of the three shape pairs has at least one test with hand-computed expected numbers as
      literals; state in your handoff which cases you hand-derived
- [ ] A test asserts `|n| = 1` and the A→B direction for every pair type
- [ ] A test asserts `fid` stability across steps and distinctness within a 2-point manifold
- [ ] A test asserts `false` (not a manifold, not NaN) for each degenerate case listed above
- [ ] `collidePair(s, ia, ib, m)` and the swapped call describe the same geometry with a flipped
      normal — tested
