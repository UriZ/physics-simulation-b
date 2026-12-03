---
id: T006
title: Islands, sleep policy and waking
stage: core-unit
owner: physics-dev
status: ready
attempt: 1
base: 34c2b7cb097cbfcc57983368af6b1d89315ddca0
budget: 3
allowed:
  - src/core/islands/**
  - test/core/islands/**
forbidden: []
depends_on:
  - T002
contracts:
  - factory/contracts/islands.md
---

## Brief

Implement `factory/contracts/islands.md`: connectivity islands, the sleep policy, and waking.
Read `factory/decisions/ADR-006-sleep-policy.md` and `ADR-007-islands.md`.

### Why this is not optional

`factory/decisions/ADR-001-stack-and-scope.md` declines §4's offer to omit sleeping. Two §4 MUST
items depend on this module: "resting bodies come to rest and stay at rest", and — via
performance — `08-stress-300` holding 60 fps. Islands are also a committed §4 SHOULD for solver
stability.

### Specifics

- **Island membership must be deterministic and named**, per `ADR-004`. Union-find or BFS is your
  choice, but the island *numbering* and the *order of bodies within an island* must be a
  function of body index order alone, never of traversal incidentals like a `Set` iteration or a
  hash bucket. The solver iterates islands and Gauss-Seidel order is the result, so this is a
  determinism requirement, not tidiness.
- **Sleep must consider both linear and angular velocity.** A threshold on linear velocity alone
  lets a spinning body fall asleep, which looks like a physics bug and is a policy bug.
- **Sleep is per island, not per body.** A stack where individual boxes sleep independently
  oscillates: one wakes, shoves its neighbour, which wakes and shoves back. The whole island
  sleeps together or not at all.
- A static body is never *reported* `asleep: true` even if a flag is set
  (`factory/state/TRAPS.md`), and statics do not join islands as members — they are boundaries,
  so two stacks touching the same ground must **not** become one island.
- Waking: a new contact, an applied impulse, a joint to an awake body, a destroyed neighbour, or
  a field acting on the body. Enumerate every wake source you implement in your handoff; a missed
  one shows up as "the stack ignores me when I throw something at it".
- `sleepTimer` and `BodyFlag.Asleep` are stored in the body store; this module is the only thing
  that decides them.

### Tests

- A ten-box stack: every body in one island, and that island asleep within a stated number of
  steps. If the stack has not settled yet because the solver is untuned, assert the *island
  structure* and leave the sleep timing test skipped-with-a-reason rather than loosening it —
  then say so in your handoff so I can route the settling to `solver-surgeon`.
- Two separate stacks on shared static ground are two islands, not one.
- A spinning body with near-zero linear velocity does **not** sleep.
- Each wake source you implement has a test.
- Island numbering is identical across two runs of the same seeded scene, and unchanged by the
  order `addBody` was called in for a logically identical world.

## Acceptance

- [ ] `node factory/gates/gate.mjs core-unit --task T006` exits 0
- [ ] Every export in the contract exists with its exact signature
- [ ] Island membership and numbering are a function of body index order only — tested across two
      runs and across a differently-ordered construction of the same world
- [ ] Sleep requires both linear and angular velocity below threshold — tested with a spinner
- [ ] Sleep is per island; two stacks on shared ground are two islands — tested
- [ ] Every wake source is enumerated in the handoff and each has a test
