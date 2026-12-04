---
id: T018
title: Fix D028 simultaneous elastic chain restitution; investigate D029
stage: stability
owner: solver-surgeon
status: ready
attempt: 1
base: 7d07f0b466b931adc5dbed60da15a79fcbe56889
budget: 3
allowed:
  - src/core/solver/**
  - test/core/solver/**
  - test/scenes/05-newtons-cradle.test.ts
forbidden: []
depends_on:
  - T013
contracts:
  - factory/contracts/solver.md
---

## Brief

Your second task, and like the first it arrives with the diagnosis already done. Read
`factory/state/DEFECTS.md` **D028** and **D029** in full, then T013's `## Requests` section in
`factory/state/tasks/T013-eight-benchmark-scenes-with-behavioural-assertio.md`, then
`factory/decisions/ADR-013-solver-order-and-restitution-energy.md`, then
`factory/contracts/solver.md` (two orchestrator amendments at the end), then
`factory/state/TRAPS.md`.

### D028 — the primary task

`05-newtons-cradle` is a required §6 benchmark scene and its named phenomenon does not work:
`far/incident = 0.494` against §6's requirement of a clean transfer, with the middle balls peaking
at 1.703 m/s instead of staying near-still.

**The mechanism is established by experiment, not inferred** — `scene-author` was explicit about
holding itself to the TRAPS trust rule. `prepareContacts` fixes each contact point's restitution
target from the approach velocity at **sub-step start**, and `applyRestitution` is a **single**
Gauss-Seidel pass. In a chain of touching bodies the entire collision happens within one sub-step,
so only the ball-0/ball-1 contact has a non-zero target; the other three pairs were not
approaching when the sub-step began, are perfectly inelastic for it, and one pass cannot propagate
a bounce through them.

The experiment that pins it, and which also tells you what *not* to try: widening the initial gap
so each pair collides in a different sub-step restores transfer **monotonically and completely** —
0.494 at 0 m, 0.655 at 0.010 m, **0.994 at 0.019 m**, with the middle peak falling to 0.111 m/s.
Same solver, same 24+4+3 iterations. **So this is temporal, not a sweep-count problem. Do not
reach for iteration counts.**

Two candidate fixes, both named by the reporter, both global in effect:
1. **Iterate `applyRestitution`.** Box2D 2.4 applies restitution inside the velocity iteration
   loop for exactly this reason. Cheapest and most likely correct.
2. **Re-derive `cp.bias` per sweep** from the current relative velocity rather than caching it at
   prepare time.

Measure both if (1) is not clearly sufficient. Whichever you choose, **it changes restitution
behaviour globally**, so re-measure everything ADR-013 and T016 established:

- the `e = 1` two-sided closed-form energy bound (`v*g*h + (g*h)²/2` per bounce) — it must still
  hold from both sides
- the restitution settle crossover, currently **0.78** after T016 (was 0.70)
- the `e = 1` apex after 60 s from a 0.1 m drop, currently **0.344 m**
- the ten-box stack: deepest overlap **0.001042 m**, first sleep **sub-step 134**, lateral
  excursion **0.0299 m**
- step time at 200 and 300 bodies, currently **0.889 ms / 1.671 ms** — and note this machine **is**
  the §5 target hardware (Intel i9-9880H, MacBookPro16,1, a 2019 16-inch MacBook Pro), so report
  raw and **do not derate**. T016 derated by 3.5x on a wrong assumption and its gate had to undo it.

### D029 — the secondary question, investigate but do not force

A *rolling* circle at 4.58 m/s rests at **0.016982 m** of overlap, 3.4x `COLLIDE.linearSlop`, where
`02-stack`'s resting boxes sag at most 4.24 mm. Nobody has investigated whether that is the
position pass's `maxLinearCorrection`, the speculative margin, or something else.

This matters beyond tidiness: `invariant-engineer` is writing a penetration-bound oracle right now,
and a bound written against `linearSlop` alone will fail on `01-projectile`. **If you find the
cause and it is cheap, fix it. If not, explain what it is with numbers** so the oracle can be
written against a justified bound rather than a measured one. "I do not know" with a measurement
beats a guess.

### Your role's rules, which bind here as before

- **You may not weaken any test**, and `test/oracle/**` is not in your boundary at all.
  `test/scenes/05-newtons-cradle.test.ts` is, for **one purpose only**: promoting its two
  `it.fails` blocks to plain `it` once they genuinely pass. You may not touch their thresholds —
  they encode §6's requirement (`far/incident > 0.7`, `middlePeak < 0.2 * incident`) and the
  gatekeeper will diff them.
- If a fix makes an existing test fail, that is a finding for `## Requests`, not a tolerance to
  adjust. Note `test/core/joints/distance.test.ts`'s pendulum bound has only 1.6x headroom below
  the nearest regression and is **not** in your boundary.
- **Before/after measurement table in the handoff. One variable at a time.** "Tried a few things,
  it works now" is a failed handoff for this role.
- Mutate only in scratch copies outside the repo.

## Acceptance

- [ ] `node factory/gates/gate.mjs stability --task T018` exits 0
- [ ] `05-newtons-cradle` meets §6: `far/incident > 0.7` and `middlePeak < 0.2 * incident` at the
      **touching** configuration §6 specifies — not at a widened gap
- [ ] The two `it.fails` blocks promoted to plain `it`, thresholds unchanged
- [ ] A before/after table covering every ADR-013 / T016 figure listed above, measured not assumed
- [ ] The `e = 1` two-sided energy bound still holds; the stack figures have not regressed
- [ ] Step time at 200 and 300 bodies reported raw and un-derated, with a stated judgement on the
      §5 60 fps budget
- [ ] D029 either fixed or explained with numbers, in a form `invariant-engineer` can write a
      justified penetration bound against
- [ ] No existing test weakened — state explicitly that you did not
