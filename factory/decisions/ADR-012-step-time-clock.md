# ADR-012 — `WorldStats.stepTimeMs` and the injected clock

**Status**: accepted · **Author**: orchestrator · **Date**: 2026-12-04
**Prompted by**: `core-architect` request on T001

## Context

§2 requires `WorldStats.stepTimeMs` — "duration of the most recent step". §1.4 forbids
`Date.now()` in the step path. `performance.now()` is not named in §1.4, but it is the same kind
of thing, and reading a wall clock inside `src/core/` would make the core's behaviour depend on
something outside the scene. The `constraints` gate bans both inside `src/core/`.

The architect resolved it with `WorldOptions.clock?: () => number`, defaulting to `() => 0`, and
asked for assent because the consequence is that `stats().stepTimeMs` reads `0` in bare Node.

## Decision

Accepted, with one addition.

1. `WorldOptions` gains an optional `clock?: () => number`. §2 permits additional exports and the
   conformance fixture type-checks `WorldOptions` with only the three spec fields, so an optional
   fourth does not break the surface.
2. Default is `() => 0`. This keeps the oracle deterministic: if the default read a real clock,
   `stats()` would vary run to run and a determinism oracle comparing serialised world state
   would have to special-case it.
3. **Addition:** the clock is injected by *callers outside the core*, and every caller that wants
   a real number must do so. Three do, and all three are outside `src/core/`:
   - the app (`ui-dev`), so the §5 MUST debug overlay shows a real step time;
   - the `scenes` gate driver, so `08-stress-300` reports a measured figure;
   - any performance oracle or benchmark.

   This is why the restriction costs nothing real: the §1.3 boundary is on `src/core/`, and
   measuring from outside it is both legal and more honest, since the measurement then includes
   exactly what the caller asked to measure.

## Consequences

- `stats().stepTimeMs === 0` is the correct, documented value with no clock injected. It is not a
  stub, and `STATUS.md` must say so in one line rather than claiming a working timer
  unconditionally — otherwise the `spec-auditor` would be right to downgrade it.
- `ui-dev` must pass `clock: () => performance.now()` into `createWorld`/`loadScene`. This is in
  its brief, not left to be discovered.
- The alternative considered and rejected: let the core call `performance.now()` directly. It
  reads a value from outside the scene inside the step path, which is the thing §1.4 exists to
  prevent, and it would make the `constraints` gate's cleanest rule a special case.
