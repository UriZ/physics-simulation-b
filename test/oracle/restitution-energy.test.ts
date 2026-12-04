/**
 * ORACLE: restitution energy. **Read `factory/decisions/ADR-013` §4 before changing anything
 * here.**
 *
 * The property this file does *not* assert is "energy in a restitution-1.0 bounce must not grow".
 * That is unachievable under semi-implicit Euler and asking for it would produce either a false
 * failure or a quietly loosened tolerance. `integrateVelocities` runs before the restitution
 * reference is captured (`world.md` steps 2 and 8), so an `e = 1` bounce returns `v + g h` and
 * gains `v g h + (g h)^2 / 2` of specific energy per bounce. That is the integrator's gain, not
 * the solver's, and Box2D has the same property.
 *
 * So the two properties asserted instead, both true and both strong:
 *
 *  **(a)** the apex after a bounce matches the closed-form per-bounce recurrence **from both
 *  sides**. Two-sided is strictly stronger than "must not grow": it also catches a solver that
 *  *loses* energy, which is the far more common regression and which "must not grow" would wave
 *  through. Measured on the shipped tree: a 0.5 m disc at `e = 1` tracks the recurrence within
 *  **[0.9986, 1.0034]** over 15 consecutive bounces, so the bound is **1%** — about 3x the
 *  measured 0.34% error, which leaves room for an iteration retune and is an order of magnitude
 *  below the 10% a dropped relax sweep or a mis-sampled reference velocity produces.
 *
 *  **(b)** a low-restitution drop comes to rest with velocity **exactly** zero. The crossover is
 *  measured below and it is not the figure my brief carried; see `CROSSOVER`.
 *
 * The test body is a **disc**, not a box. A box at `e = 1` tumbles — measured `omega = 14.5 rad/s`
 * after 20 bounces — and dumps its linear energy into rotation, so its apex sequence is noise
 * (ratios from 0.17 to 0.99 against the same recurrence) and no honest tolerance exists for it.
 * A disc on flat ground has no such channel: `omega` stays exactly 0 for the whole run.
 */
import { describe, expect, it } from 'vitest'
import { circle, createWorld, G, ground, H, steps } from './harness'
import { SOLVER } from '../../src/core/solver/tuning'

const R = 0.5

/**
 * Drops a disc from `drop` metres above the ground and returns the apex height (above the
 * surface) reached after each bounce, plus the final state.
 *
 * An apex is detected as the sub-step where `vy` crosses from positive to non-positive, so it is
 * the first sample at or after the true apex — the discretisation is one sub-step of `g h^2 / 2`
 * = 1.4 mm at worst, which is inside the 1% bound at every apex this test reads.
 */
function bounces(e: number, drop: number, n: number) {
  const w = createWorld()
  w.addBody(ground({ restitution: e }))
  w.addBody(circle('disc', 0, R + drop, R, { restitution: e, friction: 0.3 }))
  const apexes: number[] = []
  let prevVy = 0
  let sleptAt = -1
  for (let k = 1; k <= n; k++) {
    w.step()
    const b = w.getBody('disc')!
    if (prevVy > 0 && b.velocity.y <= 0) apexes.push(b.position.y - R)
    prevVy = b.velocity.y
    if (sleptAt < 0 && b.asleep) sleptAt = k
  }
  const b = w.getBody('disc')!
  return { apexes, sleptAt, vy: b.velocity.y, vx: b.velocity.x, w: b.angularVelocity,
    asleep: b.asleep, height: b.position.y - R }
}

/**
 * The integrator's apex recurrence. A disc at apex `h` arrives at the surface with
 * `v = sqrt(2 g h)`; the restitution reference is captured after this sub-step's gravity
 * increment, so it leaves at `v + g h` and reaches `(v + g h)^2 / 2 g`.
 */
const nextApex = (h: number): number => {
  const v = Math.sqrt(2 * G * h)
  return (v + G * H) ** 2 / (2 * G)
}

/**
 * The highest restitution at which a dropped body comes to rest, measured on the shipped tree
 * rather than taken from a handoff.
 *
 * **This is not the 0.78 my brief and `src/core/solver/tuning.ts` both state.** Three independent
 * re-measurements over 120 s (7200 sub-steps), filed as D033:
 *
 *  - a 1x1 box dropped 0.1 m on ground at friction 0.3 (T016's own configuration) sleeps at
 *    sub-step 147 / 508 / 770 / 830 / 365 for `e = 0.740` / `.745` / `.750` / `.755` / `.760`,
 *    and never for `0.765` upwards;
 *  - the same box on ground at friction 0.5 matches through 0.760, then sleeps at 3020 for 0.765
 *    and never for 0.770 upwards;
 *  - the same box in T016's *sleep-free* solver harness, judged as T016 judged it (`vy` reaching
 *    exactly 0), reaches zero at sub-step 108 / 122 / 345 for `e = 0.70` / `.74` / `.76` and never
 *    for `0.765`, `0.77`, `0.775`, `0.78`, `0.80`, `0.85`, `0.90`.
 *
 * The third rules out a measurement-method difference: the crossover is between **0.760 and
 * 0.765** in the harness T016 tuned against, so 0.78 is wrong rather than differently measured.
 *
 * This file's own body is a disc, and a disc's crossover is both lower and far cleaner: it sleeps
 * for every `e` up to and including **0.71** and never for 0.72 and up, identically from a 0.1 m
 * and a 1 m drop. The bound below is 0.70 — one step inside a monotone boundary, rather than on
 * the edge of the box's wildly non-monotonic 0.74-0.76 cliff (147, 508, 770, 830, 365 sub-steps),
 * where pinning the oracle would make it a coin flip after the next retune.
 */
const CROSSOVER = 0.70

describe('ORACLE restitution energy (ADR-013 §4): the two-sided closed-form bound', () => {
  it('tracks the integrator apex recurrence within 1% over 15 bounces at e = 1', () => {
    const r = bounces(1, 1, 1200)
    expect(r.apexes.length).toBeGreaterThanOrEqual(15)
    // A disc on flat ground has no rotational channel to lose energy into. If this ever fails the
    // test body started tumbling and the recurrence below no longer describes it.
    expect(r.w).toBe(0)

    const ratios: number[] = []
    for (let k = 1; k < r.apexes.length; k++) ratios.push(r.apexes[k] / nextApex(r.apexes[k - 1]))

    // Two-sided. The upper bound catches a solver that adds energy beyond the integrator's own
    // gain (a restitution reference sampled after the normal impulse, say); the lower bound
    // catches one that loses it (a relax sweep that re-converges the bounce away, a dropped
    // speculative limit, a restitution threshold set too high).
    for (const [k, ratio] of ratios.entries()) {
      expect(ratio, `bounce ${k + 1} apex / recurrence`).toBeGreaterThan(0.99)
      expect(ratio, `bounce ${k + 1} apex / recurrence`).toBeLessThan(1.01)
    }
    // And the gain really is a gain: 15 bounces at e = 1 take the apex from 1.07 m to 2.55 m.
    // Measured growth is the integrator's, which is why it is bounded rather than forbidden.
    expect(r.apexes[r.apexes.length - 1]).toBeGreaterThan(r.apexes[0] * 2)
  })

  it('does not grow faster than the recurrence compounded from the first apex', () => {
    // The per-bounce test above cannot see a 0.5%-per-bounce systematic drift, because each
    // prediction is re-based on the measured previous apex. This one compounds from apex 0, so a
    // systematic error accumulates: measured worst 1.008 at bounce 15, bound 10%.
    const r = bounces(1, 1, 1200)
    let predicted = r.apexes[0]
    let worst = 0
    for (let k = 1; k < r.apexes.length; k++) {
      predicted = nextApex(predicted)
      worst = Math.max(worst, Math.abs(r.apexes[k] / predicted - 1))
    }
    expect(worst).toBeLessThan(0.1)
  })

  it('restitution scales the rebound monotonically', () => {
    // Deliberately *not* asserted as "the apex is `e^2` times the drop". That textbook identity
    // is 14% out at `e = 0.3` on this engine (measured apex 0.0773 against 0.09) and 6% out at
    // `e = 0.7`, because the impulse is applied from a reference that already carries this
    // sub-step's gravity and from a position that already overlaps by up to one slop. A test
    // written at the tolerance that identity needs — 15% — could not detect a regression, which
    // is the D015 mistake. The exact speed-ratio statement is asserted instead in
    // `conservation.test.ts`, in the one configuration with no gravity to contaminate it.
    //
    // What is asserted here is the property no amount of discretisation blurs: the apex is
    // strictly increasing in `e`, over the whole usable range. Measured from a 1 m drop:
    // 0.0773, 0.1542, 0.2561, 0.3771, 0.5193 for e = 0.3 ... 0.7.
    let previous = 0
    for (const e of [0.3, 0.4, 0.5, 0.6, 0.7]) {
      const r = bounces(e, 1, 240)
      expect(r.apexes.length, `e = ${e} never left the ground`).toBeGreaterThan(0)
      expect(r.apexes[0], `e = ${e} apex`).toBeGreaterThan(previous * 1.3)
      previous = r.apexes[0]
    }
    // And `e = 0` does not leave the ground at all, which is what makes the chain above a real
    // range. "Does not leave the ground" rather than "records no apex": at `e = 0` the detector
    // does fire once, on the position pass pushing the disc out of a one-slop overlap, and the
    // apex it records is **below** the surface (measured -0.0067 m). A body recovering from
    // penetration is not a bounce.
    for (const h of bounces(0, 1, 240).apexes) expect(h).toBeLessThan(0)
  })

  it(`e <= ${CROSSOVER} comes to rest with velocity exactly 0`, () => {
    // Exactly zero, not "small": sleeping zeroes `vx`, `vy` and `w` outright
    // (`factory/state/TRAPS.md`), so a body that has genuinely settled reads 0 on the nose and a
    // body in a limit cycle never does. This is the one place in the suite where an exact-float
    // comparison is the *right* assertion rather than a hostage, because the zero is written by
    // an assignment and not reached by arithmetic.
    for (const e of [0, 0.2, 0.5, 0.65, CROSSOVER]) {
      const r = bounces(e, 1, 3600)
      expect(r.asleep, `e = ${e} never came to rest`).toBe(true)
      expect(Object.is(r.vx, 0), `e = ${e} vx`).toBe(true)
      expect(Object.is(r.vy, 0), `e = ${e} vy`).toBe(true)
      expect(Object.is(r.w, 0), `e = ${e} angularVelocity`).toBe(true)
      // And it is resting on the surface, not asleep in mid-air or sunk into the ground.
      // Measured: `e = 0` settles exactly one slop down (-0.005000000024 m) and every higher `e`
      // settles at 0 or within an ULP of it, so the bound is one slop with a hair of float room.
      expect(Math.abs(r.height)).toBeLessThan(1.001 * SOLVER.linearSlop)
    }
  })

  it('a bounce below the restitution threshold is dead, whatever e says', () => {
    // `SOLVER.restitutionThreshold` (0.5 m/s) is what stops a body with any restitution at all
    // micro-bouncing forever. Asserted as a property rather than by reading the constant: a disc
    // released from a height whose impact speed is under the threshold must not leave the ground
    // even at e = 1.
    const drop = 0.5 * (0.5 * SOLVER.restitutionThreshold) ** 2 / G    // impact speed = 0.5 * th
    const r = bounces(1, drop, 600)
    expect(r.apexes.length).toBe(0)
    expect(r.asleep).toBe(true)
    expect(Object.is(r.vy, 0)).toBe(true)
  })
})

describe('ORACLE restitution energy: the documented crossover is wrong (D033)', () => {
  // Marked `.fails` deliberately. The property asserted is the one `src/core/solver/tuning.ts`
  // and my brief both claim — "4 relax sweeps reach 0.78" — and it is false on the shipped tree.
  // Keeping it as an executing `.fails` rather than a comment means the day someone makes 0.78
  // settle, this test goes **red** and tells them to delete the `.fails` and the defect entry.
  // A skipped test or a deleted one would let that fix land unnoticed.
  it.fails('e = 0.78 does NOT come to rest in 120 s — see D033', () => {
    const w = createWorld()
    w.addBody(ground({ restitution: 0.78 }))
    w.addBody({
      shape: { kind: 'box', width: 1, height: 1 }, position: { x: 0, y: 0.6 },
      id: 'crate', restitution: 0.78, friction: 0.3,
    })
    steps(w, 7200)
    expect(w.getBody('crate')!.asleep).toBe(true)
  })

  it('a box settles at 0.76 and never at 0.78, which is what D033 is filed on', () => {
    // An executable record of the measurement, kept one step either side of the exact crossover
    // because the crossover is friction-sensitive: with the ground at friction 0.5 (this
    // helper's default) `e = 0.765` settles at sub-step 3020, and with the ground at 0.3 it
    // never does. 0.76-settles and 0.78-never holds at both, with room to spare.
    const settles = (e: number): boolean => {
      const w = createWorld()
      w.addBody(ground({ restitution: e }))
      w.addBody({
        shape: { kind: 'box', width: 1, height: 1 }, position: { x: 0, y: 0.6 },
        id: 'crate', restitution: e, friction: 0.3,
      })
      for (let k = 0; k < 7200; k++) {
        w.step()
        if (w.getBody('crate')!.asleep) return true
      }
      return false
    }
    expect(settles(0.76)).toBe(true)
    expect(settles(0.78)).toBe(false)
  })
})
