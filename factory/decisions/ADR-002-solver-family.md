# ADR-002 — Solver family: sequential impulses with warm starting

**Status**: accepted · **Author**: core-architect · **Date**: 2026-12-04 · **Task**: T001

## Context

§4 MUST requires impulse-based contact resolution with restitution and Coulomb friction, and
"penetration correction that produces neither visible sinking nor jitter". §4 SHOULD adds warm
starting and a ten-box stack that stays standing and still. Those two sentences are the whole
difficulty of this project: a stack is a stiff, highly coupled constraint system, and most
solvers either sink into it or buzz on it.

## Decision

**Velocity-level sequential impulses (projected Gauss-Seidel), warm-started, followed by a
position pass using pseudo-velocities.** Per fixed sub-step:

1. integrate velocities (gravity, fields)
2. prepare contacts, pulling last step's accumulated impulses from the warm-start cache
3. apply the warm-start impulses
4. `SOLVER.velocityIterations = 8` iterations: friction first (clamped to the Coulomb cone
   around the *current* accumulated normal impulse), then the normal impulse clamped to `jn >= 0`
5. integrate positions
6. `SOLVER.positionIterations = 3` iterations of a separate position solve that moves bodies
   using temporary pseudo-velocities which are then discarded, correcting
   `baumgarte * (overlap - linearSlop)` per iteration, capped at `maxLinearCorrection`
7. store the accumulated impulses back into the cache

Restitution is applied as a velocity bias computed once, from the approach speed captured at
prepare time, and dropped entirely below `restitutionThreshold = 0.5 m/s`.

## Alternatives rejected

- **Baumgarte bias folded into the velocity constraint only** (no position pass). Simplest, and
  it is what most hobby engines do. Rejected: the bias adds energy that stays in the velocity
  state, so a ten-box stack creeps and buzzes. The pseudo-velocity pass removes overlap without
  leaving momentum behind, which is precisely the §4 "neither sinking nor jitter" requirement.
- **Soft-step / TGS "relax" solvers** (Box2D 3.x style substep-soft constraints). Better
  convergence per unit work, but it couples the solver to a sub-step count we have already
  fixed at one and makes the tuning surface bigger for `solver-surgeon` to reason about.
  Reconsider only if the stack cannot be made to settle; the hook is `useBias` on
  `solveContactVelocities`.
- **Block solver for the two points of a manifold.** Converges faster on box-on-box, costs a
  2x2 inverse and a fallback path. Not committed; the position pass covers the same failure at
  less implementation risk. A later optimisation, not a redesign.
- **Projected Jacobi.** Parallelisable and order-independent, which would have been pleasant for
  determinism, but converges far too slowly for a stack at 8 iterations.

## Consequences

- Solve order matters to the result, so ADR-004 must name it. Gauss-Seidel is order-dependent
  by construction; that is a determinism obligation, not a flaw.
- Warm starting requires a persistent, keyed impulse cache, which `serialize()` must round-trip
  (ADR-011) or the first step after a scene load differs from the first step before the save.
- All six tunables live in `src/core/solver/tuning.ts` and are owned by `solver-surgeon`.
  `physics-dev` must not scatter a second copy of `linearSlop` anywhere.
