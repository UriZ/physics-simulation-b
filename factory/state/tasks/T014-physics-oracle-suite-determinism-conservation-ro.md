---
id: T014
title: Physics oracle suite: determinism, conservation, round-trip, settle, roll
stage: oracle
owner: invariant-engineer
status: ready
attempt: 1
base: 6705f1e24c8cd5897d40cfd15a0fb841faf20317
budget: 3
allowed:
  - test/oracle/**
forbidden: []
depends_on:
  - T012
contracts: []
---

## Brief

Build `test/oracle/` — the executable physics oracle. This is your role's main deliverable and the
`invariants` gate runs it on every later handoff.

Read `SPEC.md` §1.4, §2, §3 and §4, then `src/core/index.ts`, then `factory/state/TRAPS.md` (long
now, and most of it is directly relevant to writing tests that do not fail for non-physics
reasons), then `factory/state/DEFECTS.md`.

Write against the **public §2 API only**. Do not import internals. The oracle's value is that it
tests what the engine promises, not how it is built — and it must keep passing when
`solver-surgeon` retunes constants underneath it.

### Each file is one property, with a stated tolerance and a stated reason for that tolerance

A tolerance you cannot justify is a bug you are hiding. D015 exists because a tolerance was 200×
the measured error and therefore could not detect a regression.

Required properties:

- **Determinism / bit-identity (§1.4)** — two worlds from the same scene, N steps, every field of
  every body compared with `Object.is` on raw doubles, not `toBeCloseTo`. Also: N steps in one go
  vs N separate calls; and the same world built by `addBody` in a different *call* order but the
  same declared order. Catch `-0` vs `0` deliberately — see `TRAPS.md`, axis-aligned normals
  produce `-0` and `Object.is` distinguishes it.
- **Serialise round-trip (§3)** — `loadScene(w.serialize())` bit-identical at t0 **and** after 300
  further steps. Velocities, sleep state and score explicitly. This is the requirement most likely
  to be subtly broken.
- **Conservation** — free fall against the closed form; momentum conserved in a two-body collision
  with no gravity or friction; angular momentum about the contact point for a rolling disc.
- **Restitution energy — read `factory/decisions/ADR-013` before writing this one.** An earlier
  version of this brief asked that "energy in a restitution-1.0 bounce must not grow". That is
  **unachievable** under semi-implicit Euler and asking for it would have produced either a false
  failure or a quietly loosened tolerance. T009 measured apex growth 3.1145 → 5.8613 m over 20
  bounces at `e = 1` and proved it is the *integrator's* gain, not the solver's: gravity is
  integrated before the restitution reference is captured, so an `e = 1` bounce returns `v + g*h`,
  gaining `v*g*h + (g*h)²/2` of specific energy per bounce. Measured apex 20 came in 0.31% *below*
  that closed form at every bounce.
  So assert the two properties that are both true and strong: **(a)** energy growth is bounded by
  the closed-form per-bounce recurrence **from both sides** — strictly stronger than "must not
  grow", since it also catches a solver that loses energy — and **(b)** `e <= 0.7` comes to rest
  with velocity exactly `0`. T009 measured the settle/limit-cycle crossover between `e = 0.70` and
  `e = 0.75`; if `solver-surgeon`'s relax pass (T016) moves it, update the bound and say so.
- **No sinking, no jitter (§4)** — a resting box's penetration stays under the declared slop and
  its per-step position delta falls below a hard bound. Assert the bound, not "looks stable".
- **Rolling, not sliding (§4)** — a disc on a slope above `atan(μ)` rolls (compare `ω·r` against
  contact-point velocity); below the friction angle it stays put. Make it a property over ~12
  angles, not one example. This single test catches most friction sign and torque-arm errors.
- **Stack settle** — ten boxes: every body asleep or below a velocity floor within a stated number
  of steps, no body's x drifting past a stated bound. **If this fails, that is a `solver-surgeon`
  defect, not a tolerance to loosen.**
- **Sleep integrity (D007)** — *no body is ever asleep with non-zero velocity*, asserted globally
  over a long multi-body run. This is the oracle I promised instead of an in-module guard, because
  it catches the bug wherever it originates rather than hiding a pipeline fault.
- **Sensors, rules, events, joints** — every `EventName` fires with a correct payload; all six
  `RuleAction`s have an effect observable through the public API; rigid vs soft distance joints
  behave differently and both converge; revolute motor reaches speed and limits hold.
- **Anti-tunnelling** — a small fast body against a thin wall at a speed that would cross it in one
  step must not pass through. Note the known limitation in `TRAPS.md`: there is no *angular*
  sweeping, so do not assert a spinning thin plank cannot tunnel — assert the linear case and
  record the gap.
- **API conformance (§2)** — the exported surface name by name, and that the module imports
  cleanly in bare Node with no DOM.

### Rules specific to you

- **Prove each oracle can fail.** Break the thing it tests — flip a sign, zero a term — in a
  scratch copy **outside the repo**, confirm red, revert. Say in your handoff which oracles you
  verified this way. A test that cannot fail reads as coverage and is worse than nothing; D004,
  D008 and D011 all exist because that verification was skipped.
- **Never mutate the working tree.** A `git add -A` of mine once swept an in-tree mutation into
  HEAD as shipped code. Scratch copies only.
- **You do not fix the implementation.** A red oracle becomes a `factory/state/DEFECTS.md` entry
  with a minimal repro command, the measured number, the expected number and a severity. Keeping
  that separation is what stops tests being tuned until they pass.
- **Budget: the whole suite under 30 seconds** — the gate runs it on every handoff. Use the minimum
  step count that shows the property.

## Acceptance

- [ ] `node factory/gates/gate.mjs oracle --task T014` exits 0
- [ ] Every property above has a file; each tolerance has a comment stating its derivation
- [ ] Determinism and round-trip use raw-double comparison (`Object.is`), never `toBeCloseTo`
- [ ] Roll-vs-slide is a property over multiple angles, not a single example
- [ ] The D007 sleep-integrity invariant is asserted globally
- [ ] Each oracle verified able to fail, by mutation in a scratch copy outside the repo; the list
      is in your handoff
- [ ] Suite runs in under 30 s; state the measured time
- [ ] Any failure is filed as a defect with a repro, not worked around
