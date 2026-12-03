# ADR-003 — `step(dt)` semantics and the accumulator

**Status**: accepted · **Author**: core-architect · **Date**: 2026-12-04 · **Task**: T001

## Context

§1.4 requires a fixed timestep and bit-identical state for "the same scene plus the same number
of `step()` calls". §2 exposes `step(dt?: number)` and says an explicit `dt` must still advance
deterministically — "accumulate and run whole fixed sub-steps rather than integrating a variable
dt, or document your choice". The UI will call `step(frameDelta)` from `requestAnimationFrame`,
where the delta is wall-clock and therefore different on every machine.

## Decision

**Accumulate whole fixed sub-steps. The simulation never sees a variable `dt`.**

- `h = options.fixedTimeStep ?? 1/60`, fixed for the world's lifetime.
- `step()` with no argument runs **exactly one** sub-step and does not touch the accumulator.
  This is the path every test, oracle and `stepOnce()` call uses.
- `step(dt)` sets `accumulator += dt`, then runs `n = floor(accumulator / h)` sub-steps,
  `accumulator -= n * h`.
- `n` is capped at `MAX_SUBSTEPS = 8`. Beyond that the excess accumulator is dropped (the
  accumulator is set to the post-cap remainder modulo `h`) and the dropped amount is appended to
  `diagnostics()`. A stalled tab must not produce a 4-second catch-up spike.
- `dt <= 0`, `NaN` or `Infinity` runs zero sub-steps and leaves the accumulator unchanged.
- `stats().steps` counts **sub-steps**, so `step(1/30)` at `h = 1/60` advances it by 2.

## Alternatives rejected

- **Integrating the supplied `dt` directly.** One line of code, and it makes determinism
  impossible across machines: the same scene with the same number of `step()` calls would depend
  on frame timing. §1.4 forbids it in effect.
- **Interpolating render state between sub-steps.** Correct for smooth rendering and out of
  scope for the core: the UI can interpolate from two `bodies()` snapshots if it wants to.
- **Clamping `dt` instead of capping the sub-step count.** Equivalent in the common case, less
  explicit about what was dropped.

## Consequences

- The oracle must use `step()` with no argument for anything asserting bit-identity; `step(dt)`
  with a `dt` that is not a multiple of `h` leaves a residue in the accumulator, which is itself
  part of the serialised state (ADR-011).
- `stats().stepTimeMs` needs a clock the core is forbidden to have (§1.4 bans `performance.now`
  in `src/core`). Resolved by an optional `WorldOptions.clock` the UI injects; it defaults to a
  function returning 0 and may only be read for stats, never for state.
- Time scaling (a stretch item) multiplies `dt` on entry and nothing else. `h` never varies.
