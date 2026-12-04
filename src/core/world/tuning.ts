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
   * Fraction of a *pair's* summed minimum shape width that one micro-step of relative travel may
   * cover before `subStep` splits itself (D032; the derivation is in `substep.ts`). The sufficient
   * condition is 0.5 — the approach-side half of the crossing span is where a penetrating sample
   * still gets the correct contact normal — so 0.25 carries 2x of margin against it.
   *
   * It is the cost knob as much as the safety knob, and the cost is not this pair's: a micro-step
   * re-solves the **whole world**. Measured on this machine (Intel i9-9880H, raw, un-derated),
   * 300-body stress pile, step time p50: 0.25 leaves every shipped scene and both stress piles at
   * one micro-step and so bit-identical, while 0.10 starts sub-stepping a settling pile and costs
   * ~8% there for no measurable tunnelling gain.
   */
  tunnelSafeFraction: 0.25,
  /**
   * Hard cap on micro-steps inside one fixed sub-step, and therefore on the worst-case cost of
   * one `step()`. 16 is a frame-budget choice, not a physics one: it is where a 300-body scene
   * with one body dragged at 50 m/s still fits a 16.67 ms frame (measured p50 6.7 ms against
   * 2.4 ms at rest), and it covers everything §4 and ADR-010 are about with room over — measured
   * zero tunnelling at every phase up to 60 m/s of closing speed on 0.1 m geometry and up to
   * 120 m/s into a 0.1 m wall. At 8 the 45 m/s head-on case starts tunnelling again; at 32 the
   * envelope reaches 200 m/s and the worst-case frame doubles.
   */
  maxMicroSteps: 16,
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
