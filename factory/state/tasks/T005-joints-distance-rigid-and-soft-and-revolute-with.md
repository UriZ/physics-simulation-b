---
id: T005
title: Joints: distance (rigid and soft) and revolute with motor and limits
stage: core-unit
owner: physics-dev
status: ready
attempt: 1
base: 34c2b7cb097cbfcc57983368af6b1d89315ddca0
budget: 3
allowed:
  - src/core/joints/**
  - test/core/joints/**
forbidden: []
depends_on:
  - T002
contracts:
  - factory/contracts/joints.md
---

## Brief

Implement `factory/contracts/joints.md`: the distance joint (rigid **and** soft) and the revolute
joint (motor **and** limits). §4 MUST requires the distance joint in both modes; the revolute is
a committed §4 SHOULD per `factory/decisions/ADR-001-stack-and-scope.md`, so it is in scope with
its motor and its angle limits both working — not a type with a TODO behind it.

### Anchors are the part that goes wrong

§2 says joint anchors are given **in world coordinates as of the moment the joint is created**.
So: convert to body-local at creation, store local, and reconstruct world anchors each step from
the current transform. State in your handoff exactly what you store, because `serialize()` has to
round-trip it and the world implementer will need to know (`b: null` means the world anchor is a
fixed world point, not a body-local one).

### Specifics

- `stiffness` is in **Hz** (oscillation frequency) and `damping` is a ratio where 1 is critical.
  Omitting `stiffness` means a **rigid** joint — a genuinely different code path, not a soft
  joint with a large constant. `joints.md` gives the exact soft-constraint formula; use it rather
  than inventing a spring, so the `04-pendulum` period comes out right.
- Revolute `motorSpeed` and `limits` describe `a` relative to `b`, positive counter-clockwise.
  Limits need their own accumulated impulses with the correct sign clamping, and a motor needs
  `maxMotorTorque` respected — an unclamped motor is the usual way this feature "works" while
  being wrong.
- `b: null` means the world. The world has infinite mass: use zero inverse mass, never
  `Infinity` arithmetic (`factory/state/TRAPS.md`).
- Warm starting: joints accumulate impulses across steps like contacts do. Expose whatever the
  world needs to serialise them.
- Joint rows hold **body indices**, which `removeBodyAt` invalidates. Say in your handoff how a
  joint whose body is destroyed behaves — §2 gives no semantics, so pick one, make it not crash,
  and document it for the world implementer.

### Tests

- A rigid distance joint holds its length to a tight bound over 600 steps.
- A soft joint at a stated stiffness/damping oscillates at approximately the stated Hz and decays
  — assert the measured period against the analytic one with a stated tolerance.
- A 1 m pendulum from a world anchor released at a small angle has period within a few percent of
  `2π√(L/g)`. This is `04-pendulum`'s whole point, so get it right here where it is cheap.
- Revolute: motor reaches target speed within a stated time; `maxMotorTorque` caps it; both limits
  hold under load applied in each direction.

## Acceptance

- [ ] `node factory/gates/gate.mjs core-unit --task T005` exits 0
- [ ] Every export in the contract exists with its exact signature
- [ ] Rigid and soft distance joints are separate code paths, both tested as above
- [ ] Pendulum period test passes against the analytic `2π√(L/g)` with a stated tolerance
- [ ] Revolute motor speed, torque cap, and both angle limits each have a passing test
- [ ] `b: null` world anchors work and use zero inverse mass, not Infinity arithmetic
- [ ] Your handoff states: what is stored for anchors, and what happens to a joint whose body is
      removed
