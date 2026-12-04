/**
 * The world's named numbers. There are deliberately few: `factory/contracts/world.md` puts every
 * numeric physics constant in the module that owns it, so what is left here is the §2 defaults,
 * the sub-step cap and two capacity bounds.
 *
 * `-9.81` on Y is SPEC §1.5 and is checked by the `constraints` gate against the *code*, not the
 * comments.
 */
export const WORLD = {
  /** §2 default gravity. +Y is up, so a free body falls. */
  gravityX: 0,
  gravityY: -9.81,
  /** §2 default fixed timestep, in seconds. */
  fixedTimeStep: 1 / 60,
  /** §2 default PRNG seed. */
  seed: 0,
  /**
   * Fixed sub-steps one `step(dt)` call may run (ADR-003). A stalled tab must not produce a
   * four-second catch-up spike, so the excess accumulator is dropped and reported through
   * `diagnostics()` rather than simulated.
   */
  maxSubSteps: 8,
  /**
   * Cap on `diagnostics()`. Scene JSON is untrusted and `step(dt)` can drop time every frame for
   * as long as a tab is throttled, so an uncapped list is an unbounded leak. Past the cap the
   * list stops growing and its last entry says so.
   */
  maxDiagnostics: 256,
  /**
   * Exclusive upper bound on a body uid. It is the solver's warm-start packing bound
   * (`src/core/solver/warmstart.ts`: `ua < 2**19`), restated because that module keeps it
   * private. Exceeding it makes `warmStartKey` throw from inside `step()`, so the world refuses
   * the body at `addBody` instead — half a million bodies in one world's lifetime.
   */
  maxUid: 2 ** 19,
  /**
   * Exclusive upper bound on a contact feature id, restated from the same packing
   * (`fid < 2**13`). Only `loadScene` needs it: a warm-start entry out of range would make
   * `warmStartKey` throw, so such an entry is dropped at the boundary instead.
   */
  maxFid: 2 ** 13,
} as const
