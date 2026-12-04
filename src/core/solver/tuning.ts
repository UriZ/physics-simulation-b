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
  /** Gauss-Seidel sweeps over the contact (and joint) constraints per sub-step, with the
   *  restitution and speculative targets active (`useBias: true`).
   *
   *  Chosen on T016's measurements. The ten-box stack is a one-variable problem in the *total*
   *  sweep count (`velocityIterations + relaxIterations`): the first window where all ten boxes
   *  hold under both `SLEEP` tolerances for the 31 consecutive sub-steps sleeping needs falls at
   *  sub-step 584 (9.73 s) at 8 sweeps, 284 (4.73 s) at 20, **134 (2.23 s) at 28**, and 86
   *  (1.43 s) at 36. `positionIterations` moves none of it.
   *
   *  28 total rather than 36 is a frame-budget judgement, not a settling one. Median solve-path
   *  step time over two 300-body stress piles, worst of the two: 0.84 ms at 200 bodies and
   *  1.61 ms at 300 for 24+4, against 0.97 ms and 2.21 ms for 32+4. Derated 3.5x for the §5
   *  "2019-era laptop", 24+4 spends 2.9 ms of a 16.7 ms frame at the 200-body MUST and 5.7 ms at
   *  300; 32+4 spends 3.4 ms and 7.7 ms, which is where the solver stops being a fraction of the
   *  frame. The extra 0.8 s of settling buys the rest of the frame back. */
  velocityIterations: 24,
  /** Sweeps with the bias dropped (`useBias: false`), run after the biased sweeps and before
   *  `applyRestitution` — the middle stage of Box2D 3.x's solve → relax → restitution scheme
   *  (ADR-013 §4), so the bounce impulse is not re-converged against the positional target.
   *
   *  Measured on a 1x1 box dropped 0.1 m and run 60 s: the restitution above which the box never
   *  comes to rest moves from **0.70 with no relax pass to 0.76 with four**, and the `e = 1` apex
   *  after 60 s falls from 1.566 m to 0.344 m. 2 relax sweeps reach 0.75, 4 reach 0.76, 6 reach
   *  0.76 and cost 0.3 ms more at 300 bodies, so 4 is where the curve flattens. It does not and
   *  cannot reach `e = 1`: that residual is the integrator's (ADR-013 §4), not the solver's.
   *
   *  **The endpoint said 0.78 until T021 and that was wrong; it is 0.76, and the number is
   *  meaningless without its configuration** (D033, re-measured here). The crossover is
   *  shape- and friction-dependent — 0.76 for a 1x1 box, **0.71 for a 0.5 m disc** — and it is
   *  **not monotonic in `e`**, which is how a scan produced 0.78 in the first place. Re-measured
   *  in this module's own test harness with `vy === 0` over 7200 sub-steps, highest `e` that
   *  reaches rest, per ground friction:
   *
   *    friction 0.3:  0.760 settles (sub-step 345), 0.765 and everything above never does.
   *    friction 0.5:  0.765 settles (4377), 0.770 and 0.775 never, **0.780 settles (1309)**,
   *                   0.790 and above never.
   *
   *  So 0.78 is a non-monotone island at friction 0.5 and not a boundary — which is why
   *  `contacts.test.ts`'s `dropped(0.78)` legitimately passes while `restitution-energy.test.ts`
   *  legitimately records that 0.78 does not settle in the §2 world at friction 0.3. Quote 0.76
   *  with "1x1 box, ground friction 0.3" attached, or the next person re-measures it as wrong
   *  again. T016's *decision* is untouched: the 0.70 -> 0.76 gain from the relax pass is real and
   *  is the reason this pass exists. */
  relaxIterations: 4,
  /** Passes of `applyRestitution` per sub-step — the third stage of ADR-013 §4's scheme.
   *
   *  One pass is enough whenever the `ContactArray` order runs *with* the collision wave, which
   *  is why `05-newtons-cradle` (striker at body index 0, contacts ascending) is fixed at 1. It
   *  is not enough when the wave runs against that order. Measured on five free touching `e = 1`
   *  discs struck from the high-index end, far/incident: **0.545 at 1 pass, 0.599 at 2, 0.627 at
   *  4, 0.627 at 8** — saturated at one pass per contact the chain has to cross. The cradle
   *  itself is bit-identical at 1, 2, 4, 8 and 16.
   *
   *  4 therefore buys order-independence for a five-body chain and nothing beyond it. It is also
   *  very nearly free: `applyRestitution` stops as soon as a pass applies no impulse, so a scene
   *  with no restitution and every settled pile pays for exactly one pass over the contacts. */
  restitutionIterations: 4,
  /** Sweeps of the pseudo-position pass per sub-step. Measured to make **no difference at all**
   *  to stack settling — 1, 2, 3, 4 and 8 all give first sleep at the same sub-step and an
   *  overlap inside 0.00001 m of each other (T009, re-derived by its gate). Left at the
   *  contract's value because the only lever is the velocity sweep count.
   *
   *  **For resting and stacked bodies the pass is inert *bit-identically*, not approximately**
   *  (D034, reproduced in T021). At `positionIterations: 0` a single resting box, a four-box pile
   *  landing from a 0.05 m gap and the ten-box stack report every double and the first-all-asleep
   *  sub-step (134) unchanged to the last bit. The reason is structural: the biased velocity solve
   *  plus the speculative limit already hold `sep >= -slop` in any configuration that reaches
   *  rest, so there is nothing left for this pass to correct, and the whole of §4's "no visible
   *  sinking" is earned by the velocity solve.
   *
   *  Two consequences. **No overlap-based test on a resting or stacked configuration can ever
   *  constrain this number** — "the stack is unchanged" is not evidence the pass is removable.
   *  And it is emphatically *not* dead code: it is the only thing that recovers a badly
   *  initialised scene, which the §5 UI and hand-authored JSON both produce routinely. Two boxes
   *  spawned 0.3 m overlapped recover to 0.00501 m with the pass and stay at **0.30000 m —
   *  no recovery at all — without it**. `test/oracle/resting.test.ts`'s first describe block is
   *  the one that kills both mutants; the rest of that file cannot. */
  positionIterations: 3,
  /** Fraction of the remaining overlap the position pass removes per iteration. */
  baumgarte: 0.2,
  /** Metres of overlap left uncorrected, so a resting stack stops converging instead of
   *  buzzing. Single source of truth: `COLLIDE.linearSlop`. */
  linearSlop: COLLIDE.linearSlop,
  /** Metres of positional correction allowed per position iteration, per contact point. Caps
   *  the recovery from a deep overlap so a badly initialised scene does not explode. Also the
   *  joint position pass's limit — `src/core/joints/solve.ts` reads it from here. */
  maxLinearCorrection: 0.2,
  /** Radians of angular correction allowed per position iteration. Used by the joint position
   *  pass (`src/core/joints/solve.ts`) only; contacts correct linearly. */
  maxAngularCorrection: (8 / 180) * Math.PI,
  /** Metres per second of approach speed below which restitution is dropped to zero. Without
   *  it a box with any restitution at all micro-bounces on the ground forever. */
  restitutionThreshold: 0.5,
} as const
