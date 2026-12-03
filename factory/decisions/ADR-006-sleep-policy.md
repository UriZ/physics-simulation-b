# ADR-006 — Sleep policy

**Status**: accepted · **Author**: core-architect · **Date**: 2026-12-04 · **Task**: T001

## Context

§4 MUST: "resting bodies come to rest and stay at rest", with sleeping named as the usual
mechanism and an explicit exemption if we say why in `STATUS.md`. ADR-001 declines that
exemption: without sleeping, `08-stress-300` will not hold 60 fps and the requirement has no
mechanism behind it. §3 additionally requires sleep state to survive a `serialize()` round-trip
exactly, which makes sleeping part of the state model rather than an optimisation.

## Decision

**Per-island sleeping with a velocity-and-time threshold.**

- A dynamic body is a *candidate* when `|v| < 0.05 m/s` and `|w| < 0.05 rad/s`.
- `sleepTimer += h` while it is a candidate, `= 0` the moment it is not.
- An **island** sleeps when every dynamic member is a candidate with
  `sleepTimer >= 0.5 s`. All members sleep together and their velocities are set to exactly 0.
- Sleeping bodies skip velocity and position integration and are skipped by the solver. They
  keep their AABBs and stay in the broadphase, which is how they get woken.
- **Waking is exhaustively listed** in `factory/contracts/islands.md`: a new pair with an awake
  body, a contact or joint whose other end is awake, removal of a touching body, or any §2
  mutation aimed at the body (`applyImpulse`, `setMaterial`, an inspector edit, the drag joint).
- **Fields and gravity never wake anything.** A world-sized drag field would otherwise keep all
  300 bodies awake forever, which is the exact failure sleeping exists to prevent.
- Static bodies are never asleep and report `asleep: false`.

The three numbers live in `src/core/islands/tuning.ts` and belong to `solver-surgeon`.

## Alternatives rejected

- **Per-body sleeping.** Simpler and wrong: the top box of a settling stack dips below the
  threshold while the boxes under it are still moving, so it sleeps, stops pushing down, and the
  stack settles into a different configuration than it would have. Island granularity is the
  minimum correct unit.
- **No sleeping, with a velocity-clamp "freeze" instead.** Cheaper to implement, but a clamp is
  a lie about the physics that shows up as bodies that refuse to be nudged gently, and it gives
  the sleep-state debug overlay (§5 MUST) nothing to display.
- **Sleeping by kinetic-energy threshold.** Mass-dependent, so a heavy body sleeps at a higher
  speed than a light one. Velocity thresholds are what a user actually perceives as "stopped".

## Consequences

- `asleep` is observable in §2 `BodyState` and in the §5 debug overlay, so a sleep bug is
  visible rather than silent — which is why it is worth having an oracle test per wake cause.
- Sleep state and `sleepTimer` are serialised (ADR-011). A round-trip that forgets the timer
  produces a world that sleeps up to 0.5 s later than the original and then diverges.
- `08-stress-300` becomes a sleep test as much as a performance test: if the pile never sleeps,
  the frame budget is gone and the defect is here, not in the solver.
