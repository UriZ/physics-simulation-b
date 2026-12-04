---
id: T013
title: Eight benchmark scenes with behavioural assertions
stage: scenes
owner: scene-author
status: ready
attempt: 1
base: 6705f1e24c8cd5897d40cfd15a0fb841faf20317
budget: 3
allowed:
  - scenes/**
  - tools/scenes/**
  - test/scenes/**
forbidden: []
depends_on:
  - T012
contracts: []
---

## Brief

Author the eight `SPEC.md` §6 benchmark scenes, plus the per-scene assertion that each one
actually demonstrates the phenomenon its name claims. The filenames are **required exactly**:
`scenes/01-projectile.json` … `scenes/08-stress-300.json`, because the scene menu addresses them
by stem and the automated evaluation uses those stems.

Read `SPEC.md` §3 (scene format) and §6 (the table), then `src/core/index.ts` for the real API,
then `factory/state/TRAPS.md`.

### Author by construction, not by hand

Write generators under `tools/scenes/` that emit the JSON, and commit **both** the generators and
their output. Ten stacked boxes and three hundred poured bodies are not hand-editable, and the
generator is what makes a scene reviewable and regenerable. Keep them deterministic — seed any
scatter from a fixed constant, never `Math.random()`, so regenerating produces a byte-identical
file.

**Hand-authored scenes must have no `state` block.** `serialize()` emits one (ADR-011); authored
scenes do not have one and `loadScene` must work without it. Your eight files are the only test of
that path.

### Numbers you do not have to derive

- `06-attractor`: `fields.md` fixes the radial magnitudes as `strength`, `strength/r`,
  `strength/r²`. For `inverseSquare`, a circular orbit at radius `r` needs tangential speed
  **`v = sqrt(strength / r)`** — T007 pinned this and verified the closed forms numerically
  (`strength = 12` gives `3` at `r = 2` and `0.75` at `r = 4`). Use it rather than tuning by eye.
- `03-ramp-friction`: `atan(0.5) ≈ 26.565°`. So with friction 0.5 the **10° and 25° boxes must
  not slide and the 40° box must**. That is the entire point of the scene — if all three stick or
  all three slide, the scene is wrong even if it loads.
- `04-pendulum`: period `2π√(L/g)`; at L=1 that is ≈ 2.006 s. A distance joint's `length`
  defaults to the *current* anchor distance (`TRAPS.md`), which is what puts the bob at rest
  length on step 0.
- `05-newtons-cradle`: equal masses and **exactly touching** circles, restitution 1.0. If they
  start overlapping the solver pushes them apart on frame one and the transfer is ruined; if
  they start separated you get a cascade instead of a clean transfer.
- Any revolute joint needs **both** `motorSpeed` and `maxMotorTorque` — `maxMotorTorque: 0` means
  off, and §2 gives no default, so a motor without it is bit-identically a no-op (`TRAPS.md`).

### The assertions — `test/scenes/<stem>.test.ts`

This is the half that makes the role worth having. One test file per scene, asserting the named
phenomenon:

| Scene | Assert |
|---|---|
| 01 | trajectory matches the closed-form parabola within a stated tolerance; lands on the ground |
| 02 | all ten boxes still stacked and still after N steps; top box x-drift bounded |
| 03 | **the 10° and 25° boxes are static at the end; the 40° box has slid a real distance** — all three |
| 04 | measured period within a stated % of `2π√(L/g)`; joint length held |
| 05 | the far ball leaves with most of the incident speed; the middle three stay near-still |
| 06 | bodies stay in bounded orbits for thousands of steps — neither escaping nor collapsing |
| 07 | the chain topples; the sensor fires; score changes; a spawn appears; a destroy removes a body — **every rule observed firing**, not merely present in the JSON |
| 08 | exactly 300 dynamic bodies; none escape the container; no NaN after a long run; step time recorded |

For `08`, inject a clock (`{ clock: () => performance.now() }`) to get a real `stepTimeMs` — the
core never reads a clock (ADR-012) and callers outside it must supply one.

### If a scene cannot satisfy its property

**File a defect against the core and say so loudly in your handoff. Do not reshape the scene until
it passes.** If scene 02 only stands because the boxes are 2 m wide and 10 cm tall, that is not a
stack. Use plausible proportions. A stack that will not stand is a `solver-surgeon` task, and
hiding it in scene geometry is the one failure mode this role must not have.

### This machine is the §5 target hardware

`machdep.cpu.brand_string` is `Intel(R) Core(TM) i9-9880H`, `hw.model` is `MacBookPro16,1` — a
2019 16-inch MacBook Pro, which is exactly §5's "2019-era laptop". **Report measured frame and
step times raw; do not derate them.** T016 assumed Apple silicon and applied a 3.5x derate that
its gate had to undo. The solver currently costs 14.5% of a 16.67 ms frame at 200 bodies on a
dense pile, un-derated, so the §5 60 fps MUST has real headroom — but it is yours to spend.

## Acceptance

- [ ] `node factory/gates/gate.mjs scenes --task T013` exits 0 (all eight stems present, parse,
      load, step 600× with no NaN)
- [ ] All eight scenes generated by a committed, deterministic generator under `tools/scenes/`;
      regenerating produces byte-identical files
- [ ] No hand-authored scene contains a `state` block
- [ ] One assertion test per scene, each asserting the phenomenon in the table above
- [ ] `03-ramp-friction` asserts all three ramps individually with the `atan(0.5)` reasoning stated
- [ ] `07-domino-rules` observes every rule *firing*, with at least score, spawn and destroy
- [ ] `08-stress-300` has exactly 300 dynamic bodies and records a measured step time with an
      injected clock
- [ ] Any scene whose property fails is reported as a core defect, not worked around
