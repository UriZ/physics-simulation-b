/**
 * Solver tuning. Every number the contact solve reads lives here and nowhere else (ADR-002);
 * `solver-surgeon` owns this file and is the only role that changes a value in it.
 *
 * `linearSlop` is **not** a literal here. The narrowphase already owns one
 * (`src/core/collide/tuning.ts`) and the two must agree exactly — a solver that leaves 5 mm of
 * overlap alone while the narrowphase reports separations against a different slop produces a
 * stack that creeps by the difference. Re-declaring the number would make that agreement a
 * convention someone has to remember; importing it makes it structural, so there is exactly one
 * place to edit and no way for the two to drift apart.
 *
 * `isolatedModules` is on, so this is an `as const` object and not a `const enum`, matching
 * `COLLIDE` and `BROAD`.
 */
import { COLLIDE } from '../collide/tuning'

export const SOLVER = {
  /** Gauss-Seidel sweeps over the contact (and joint) constraints per sub-step. */
  velocityIterations: 8,
  /** Sweeps of the pseudo-position pass per sub-step. */
  positionIterations: 3,
  /** Fraction of the remaining overlap the position pass removes per iteration. */
  baumgarte: 0.2,
  /** Metres of overlap left uncorrected, so a resting stack stops converging instead of
   *  buzzing. Single source of truth: `COLLIDE.linearSlop`. */
  linearSlop: COLLIDE.linearSlop,
  /** Metres of positional correction allowed per position iteration, per contact point. Caps
   *  the recovery from a deep overlap so a badly initialised scene does not explode. */
  maxLinearCorrection: 0.2,
  /** Radians of angular correction allowed per position iteration. Used by the joint position
   *  pass (`src/core/joints/solve.ts`); contacts correct linearly only. */
  maxAngularCorrection: (8 / 180) * Math.PI,
  /** Metres per second of approach speed below which restitution is dropped to zero. Without
   *  it a box with any restitution at all micro-bounces on the ground forever. */
  restitutionThreshold: 0.5,
} as const
