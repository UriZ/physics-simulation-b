# ADR-011 — Serialisation: §3 fidelity and bit-exact round-trips in one file

**Status**: accepted · **Author**: core-architect · **Date**: 2026-12-04 · **Task**: T001

## Context

§3 fixes the scene file format and then demands something the format cannot express:
"`serialize()` followed by `loadScene()` must reproduce the exact simulation state, including
velocities, sleep state and score, such that both worlds then step identically." The §3 keys
describe a scene at rest — `BodyDesc` has no sleep timer, `JointDesc` has world anchors, and a
warm-started solver's accumulated impulses appear nowhere. Meanwhile §6 requires the eight
benchmark scenes to be hand-authorable JSON, and §2 permits extra exports.

## Decision

**`serialize()` emits the §3 format for authoring fidelity, plus one optional `state` block
carrying the exact internal doubles. `loadScene()` prefers `state` when it is present and
derives everything from the descs when it is not.**

In `state` (see `SceneState` in `factory/contracts/world.md`): per body the uid, centre of mass,
angle, velocities, sleep flag, sleep timer and the resolved density/restitution/friction; per
joint the accumulated impulses; per rule its interval timer; the sorted warm-start impulse
cache; the contact and sensor touching sets as uid pairs; the PRNG state; the accumulator; the
step count; the score; and the five id counters (ADR-008).

Descs keep their authored shape: a box stays `{kind:'box'}` and never becomes a 4-point polygon,
`material` names are preserved even when unresolved, and joint entries carry recomputed world
anchors for a human reader *plus* `localA`/`localB`/`refAngle` extensions that `loadScene` uses
in preference.

## Why each of those is actually required

- **Centre of mass rather than the desc's `position`**: for an off-centre polygon the origin is
  derived from the COM, and the world → origin → world conversion is not bit-exact in doubles.
- **Warm-start and joint impulses**: without them the first step after a load differs from the
  step the save was taken before, which is exactly what the §2 conformance probe measures (it
  round-trips after 90 steps and then steps both worlds 120 more times).
- **Touching sets**: without them a loaded world re-fires `contactBegin` for every existing
  contact, so `07-domino-rules` re-scores and the two worlds diverge in *score*, not position.
- **Sleep timers**: a loaded world would otherwise sleep up to 0.5 s later than the original.
- **Id counters**: a loaded world would re-issue `b0` and collide with an existing body.

## Alternatives rejected

- **A separate binary/state-only snapshot API** next to `serialize()`. Cleaner separation, and
  it fails the SPEC: §3 names `serialize()`/`loadScene()` as the pair that must be exact.
- **Reconstructing the state from the descs alone** and accepting "visually identical". The
  conformance probe compares raw doubles. Not an option.
- **Making the extension fields required.** Would make the eight hand-authored benchmark scenes
  invalid, and §6 requires them to be hand-authored JSON.

## Consequences

- Scene files written by the app are larger and noisier than hand-authored ones. Acceptable;
  `scene-author` writes the benchmark eight by hand with no `state` block.
- `loadScene` has two paths (with and without `state`) and both need an oracle test. The
  no-`state` path is what the benchmark scenes and the §5 file-loading UI exercise.
- Any new mutable number added to the engine later must be added to `SceneState` in the same
  commit, or the round-trip test goes red. That is the intended tripwire.
