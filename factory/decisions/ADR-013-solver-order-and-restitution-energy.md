# ADR-013 — Solver constraint order, bias sign, and restitution energy at e = 1

**Status**: accepted · **Author**: orchestrator · **Date**: 2026-12-04
**Prompted by**: four findings in T009's handoff, three of them contract contradictions the
implementer declined to resolve on its own. It was right to decline: all four change behaviour
every scene depends on.

## 1. The `bias` sign — accepted as implemented

`solver.md`'s Conventions gave `bias = -e * vRelNormal` for restitution (a floor the post-solve
`vn` must *exceed*) and `bias = sep / h` for speculation (a ceiling it must stay *under*). One
stored field solved by one expression cannot carry both literal signs — the contract was simply
inconsistent.

T009 defined `bias` as **the minimum admissible normal velocity**: restitution exactly as written,
speculation as `-sep / h`, i.e. the contract's magnitude negated. That is coherent and it is the
reading that makes ADR-010 work unchanged (ADR-010 fixes the magnitude, not the sign). Accepted;
`solver.md` amended to state it once, unambiguously.

## 2. Constraint order — **normal first, then friction**. Changed.

The contract specified friction before the normal pass. T009 followed it and measured the
consequence: `|jt| <= friction * jn` holds *at application time*, but the normal pass that follows
in the same sweep can lower `jn` afterwards, so the stored pair can sit marginally outside the
final cone — worst case **7.9e-5 relative** over sliding, bouncing, spinning and stacked cases.

§4 MUST requires Coulomb friction. An invariant that is only approximately satisfiable, by an
amount that depends on iteration count, is a worse foundation than one that is exact. T009 offered
the alternative and declined to take it unasked: normal-then-friction, which is what both Box2D
2.4 and 3.x do, and which makes the cone invariant hold exactly because `jn` is final when `jt` is
clamped against it.

**Decision: switch to normal-then-friction.** This is a solver *structure* change, so it belongs to
`solver-surgeon`, not to the implementer — and `solver-surgeon`'s role definition says to prefer
the structural fix over constants, which this is.

## 3. Joint/contact order — **`world.md` wins: joints then contacts, per island**

`solver.md` said contacts then joints; `world.md` step 9 said joints then contacts per island.
`world.md` is the pipeline authority and T009's harness already follows it. `solver.md` amended.

Accepted alongside it: T009's argument that `solveContactVelocities` needs no island range.
Islands share no dynamic body, and a static body shared between two islands cannot carry coupling
because every write to it is multiplied by a zero inverse mass — so `(all joints, all contacts)`
per iteration in ascending index order is **bit-identical** to a per-island loop. No signature
change. Keep the reasoning: a later reader will otherwise "fix" the missing range.

## 4. Restitution energy at e = 1 — accept the mechanism, add the relax pass, specify the bound

T009 measured apex growth 3.1145 → 5.8613 m over 20 bounces at `e = 1` (peak energy ratio 2.04x),
and then did the thing that makes this an ADR rather than a defect: it proved the growth is **not
the solver's**. `integrateVelocities` runs before `prepareContacts` (`world.md` steps 2 and 8), so
the restitution reference already contains this sub-step's gravity increment and an `e = 1` bounce
returns `v + g*h`. Closed form: specific energy gains `v*g*h + (g*h)²/2` per bounce. Measured apex
20 was 5.8613 against the recurrence's 5.8795 — **0.31% below** the integrator's own gain, at every
one of the 20 bounces.

That is semi-implicit Euler, not a bug, and Box2D has the same property. But the consequence is
visible: T009 measured that `e <= 0.7` comes to rest with `vy` exactly 0, while `e >= 0.75` never
stops, settling into a limit cycle at an apex of 2.8–7.8 cm (16.9 cm at `e = 0.9`). A ball that
bounces forever at 5 cm reads as a bug to anyone using the app, and `05-newtons-cradle` is
specified at restitution 1.0.

**Decision, three parts:**

1. **Implement the relax pass.** `solver.md` already specifies it as a §4 SHOULD and T009 wired
   `useBias: false` to do exactly the right thing — nothing calls it. Box2D 3.x's soft-step scheme
   is solve-with-bias → relax-without-bias → apply-restitution, specifically so the positional
   bias does not contaminate the restitution impulse. Assigned to `solver-surgeon`.
2. **Do not re-order gravity to chase e = 1 exactly.** Capturing the restitution reference before
   gravity integration would make `e = 1` energy-neutral to first order, but it moves a step the
   architect fixed deliberately ("with Gauss-Seidel the order is the result"), it changes every
   scene's numbers, and it trades a known, bounded, closed-form artifact for an unmeasured one.
   The relax pass addresses the part that actually matters.
3. **Specify the oracle correctly rather than aspirationally.** T014's brief said "energy in a
   restitution-1.0 bounce must not grow". That is unachievable under this integrator and asking
   for it would have produced either a false failure or a quietly loosened tolerance. The correct
   property, and the one T009's own test already asserts, is: **energy growth must not exceed the
   integrator's closed-form per-bounce gain, bounded from both sides**, plus **`e <= 0.7` settles
   to exactly zero velocity**. A two-sided bound is strictly stronger than "must not grow": it
   catches a solver that loses energy as well as one that adds it.

## Consequences

- `solver-surgeon` gets its first task (T016): normal-then-friction, the relax pass, and the
  velocity-iteration count. T009 measured the last one precisely — first sleep at sub-step 584 at
  8 iterations, 146 at 24, 91 at 32, and **`positionIterations` makes no difference at all** (2, 3,
  4 and 8 all give sub-step 584). The only lever on the stack is velocity iterations, which is
  exactly the kind of measurement that stops a tuning pass from being a random walk.
- `factory/contracts/solver.md` is amended on points 1–3 by me rather than by the architect. A
  three-line sign-and-order correction with the measurement in hand did not justify a re-design
  round trip; recorded here so the amendment is not mistaken for the original design.
- The §4 "no energy gain" claim in `STATUS.md` must be stated as the two-sided bound, not as
  "energy is conserved". `spec-auditor` will check it.
