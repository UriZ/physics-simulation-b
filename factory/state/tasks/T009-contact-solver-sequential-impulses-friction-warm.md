---
id: T009
title: Contact solver: sequential impulses, friction, warm starting, position pass
stage: core-unit
owner: physics-dev
status: ready
attempt: 1
base: 7f667e72255c51b47c90f7eaf172cb306e1f33b2
budget: 3
allowed:
  - src/core/solver/**
  - test/core/solver/**
forbidden: []
depends_on:
  - T003
  - T005
  - T006
contracts:
  - factory/contracts/solver.md
---

## Brief

Implement `factory/contracts/solver.md`: the contact solver. Sequential impulses with restitution,
Coulomb friction, warm starting and a position-correction pass. Read
`factory/decisions/ADR-002-solver-family.md` and `ADR-003-timestep-semantics.md` first, then
`factory/contracts/collide.md` (implemented — read the real `Manifold` in
`src/core/collide/manifold.ts`), `islands.md` and `joints.md` (both implemented).

This is where §4's hardest MUSTs are decided: *impulse-based contact resolution with restitution
and Coulomb friction (static and dynamic), and penetration correction that produces neither
visible sinking nor jitter*, plus *rolling driven by friction* and *resting bodies come to rest*.

### Your job is correct structure, not tuned numbers

`src/core/solver/tuning.ts` is yours to create with the contract's starting values. It is then
owned by `solver-surgeon`, which will tune it empirically against the ten-box stack. So:

- **Every constant goes in `tuning.ts`**, named and commented. No bare numbers in the solve loop.
  Two other modules are already waiting on this file: T005 left `MAX_LINEAR_CORRECTION = 0.2` and
  `MAX_ANGULAR_CORRECTION = 8°` local to `src/core/joints/solve.ts`, and `LINEAR_SLOP = 0.005`
  local to `test/core/joints/harness.ts`, because this file did not exist. Export
  `maxLinearCorrection`, `maxAngularCorrection` and `linearSlop` so those can be swapped to point
  here. `src/core/collide/tuning.ts` also has a `linearSlop` that **must stay equal** to yours —
  say in your handoff how you kept them from drifting.
- **Do not tune to make a test pass.** If a test needs a magic number, that is a finding for your
  handoff, not a constant to nudge. `PREAMBLE.md` and your role definition both say this; it is
  the boundary between your job and `solver-surgeon`'s.

### The failure modes this module is responsible for

`solver-surgeon`'s role definition lists the usual real causes of stack instability, in the order
they turn out to be true. Read them as a specification of what *not* to do:

- restitution applied to the bias/penetration-correction velocity (injects energy — the classic)
- no relative-velocity caching, so restitution is recomputed from the already-resolved velocity
- friction solved against the post-restitution normal impulse instead of the accumulated one
- penetration corrected positionally without removing the corresponding velocity (jitter)
- contact points not persisted across steps, so impulse accumulators reset every step

Warm starting is a committed §4 SHOULD and the fix for the third and fifth: match contacts across
steps on `(bodyA.uid, bodyB.uid, fid)`. `collide.md` guarantees `fid` is stable for a persisting
feature pair and packs into 13 bits; `ADR-009` gives the exact key arithmetic
(`ua * 2**32 + ub * 2**13 + fid < 2**52`, exact as a double). Note it keys on **uid**, not body
index — indices are invalidated by `removeBodyAt` (`TRAPS.md`).

### Specifics

- **Friction is one cone**: `|jt| <= mu * jn` against the *accumulated* normal impulse. Combination
  rules are fixed: `friction = sqrt(fa*fb)`, `restitution = max(ea, eb)`.
- **Restitution below `restitutionThreshold` relative velocity is dropped to zero**, or a resting
  box micro-bounces forever.
- **Rolling, not sliding** (§4 MUST): a disc on a slope above `atan(mu)` must roll. That requires
  the tangent impulse to apply torque through the correct arm `r` from the **centre of mass**
  (`TRAPS.md`: `BodyState.position` is the origin, not the COM). Test it here: compare `omega * r`
  against contact-point velocity, and confirm a disc on a slope *below* the friction angle stays
  put.
- **Speculative contacts**: `collide.md` produces manifolds up to `0.04 m` separation with
  positive `sep`. Those must not push bodies apart — `ADR-010` specifies the `sep/h` velocity
  bias that makes them stop a fast body exactly at the surface instead.
- Solve per island, in island order, iterating contacts then joints per `solver.md`'s sequence.
  Gauss-Seidel order **is** the result, so follow the contract's order exactly.
- Sensors never receive or exert contact impulses (§2) — they are filtered out before you, in the
  pipeline, but assert it rather than assuming.

### Tests

Unit-level, in `test/core/solver/`: a single box resting on static ground reaches and keeps a
penetration under `linearSlop` with per-step position delta below a stated bound; a restitution-1
ball bouncing does not gain energy over 20 bounces; momentum conserved in a two-body collision
with no gravity and no friction; the roll-vs-slide pair above; warm starting demonstrably reduces
the penetration after N steps versus a cold start (assert the actual improvement, so the feature
cannot be a no-op); a 2-point manifold's two impulses both non-zero on a flat resting box.

If the ten-box stack does not stand yet, **say so with the measured numbers and do not tune** —
that is `solver-surgeon`'s task and the handoff is how it gets routed. `test/core/islands/
sleep.test.ts` has an `it.skip` waiting to be un-skipped once a stack settles; leave it skipped.

## Acceptance

- [ ] `node factory/gates/gate.mjs core-unit --task T009` exits 0
- [ ] Every export in the contract exists with its exact signature; `tuning.ts` exports
      `maxLinearCorrection`, `maxAngularCorrection` and `linearSlop`
- [ ] No bare numeric constant in the solve loop — every one named in `tuning.ts` with a comment
- [ ] `linearSlop` agreement with `src/core/collide/tuning.ts` is structurally enforced, not
      coincidental; say how
- [ ] Warm starting matches on `(uid, uid, fid)`, never body index, and a test shows it measurably
      improves convergence rather than merely existing
- [ ] Restitution is not applied to the penetration-correction velocity — tested by an energy
      bound over 20 bounces at restitution 1.0
- [ ] Friction is a single cone against the accumulated normal impulse
- [ ] Roll-vs-slide: a disc rolls above `atan(mu)` and stays put below it — both tested
- [ ] Resting box: penetration under `linearSlop`, per-step delta under a stated bound
- [ ] Any stack instability is reported with numbers in the handoff and **not** tuned away
