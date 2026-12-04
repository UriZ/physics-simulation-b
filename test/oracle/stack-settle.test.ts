/**
 * ORACLE: §4 SHOULD, "a stack of ten boxes that stays standing and still", asserted through the
 * §2 surface.
 *
 * `test/core/solver/stack.test.ts` already asserts this against the solver harness. This file is
 * not a duplicate of it: the harness runs the solve path with no sleeping, no event pipeline, no
 * islands pruning and no `removeBody`, so it measures the solver, while this measures the engine
 * the app actually drives. The two have already disagreed once — the restitution crossover in
 * `restitution-energy.test.ts` — so the distinction is not theoretical.
 *
 * Measured on the shipped tree, ten 1x1 boxes released touching from `y = 0.5`:
 *
 *  - every box reports `asleep` by sub-step **134 (2.233 s)**;
 *  - deepest overlap from sub-step 60 on: **0.000740 m**, 15% of one `linearSlop` across nine
 *    interfaces;
 *  - peak overlap including the landing: **0.000990 m**;
 *  - lateral excursion **0.0299 m**, tilt **0.00459 rad**, top box at **9.49576 m** against a
 *    placed 9.5.
 *
 * **If this file goes red, that is a `solver-surgeon` defect and not a tolerance to loosen.** The
 * bounds below are set at 1.1x to 4x the measured values, and every one of them has the
 * regression it is meant to catch named next to it.
 */
import { describe, expect, it } from 'vitest'
import { box, createWorld, ground, speedOf, stackOverlap } from './harness'
import { SOLVER } from '../../src/core/solver/tuning'
import { SLEEP } from '../../src/core/islands/tuning'

const N = 10
const IDS = Array.from({ length: N }, (_, k) => `s${k}`)

function stack() {
  const w = createWorld()
  w.addBody(ground())
  for (let k = 0; k < N; k++) {
    w.addBody(box(IDS[k], 0, 0.5 + k, 1, 1, { restitution: 0, friction: 0.5 }))
  }
  return w
}

describe('ORACLE §4: ten boxes stay standing and come to rest', () => {
  it('has every box asleep by sub-step 150', () => {
    const w = stack()
    let allAsleep = -1
    for (let n = 1; n <= 1200 && allAsleep < 0; n++) {
      w.step()
      if (IDS.every(id => w.getBody(id)!.asleep)) allAsleep = n
    }
    // Measured 134 sub-steps (2.233 s) at the shipped 24 biased + 4 relax sweeps.
    //
    // The bound is **150, not 120.** 150 has 1.12x margin and matches what
    // `test/core/solver/stack.test.ts` uses, where 20 + 5 sweeps gives 143 and still passes while
    // 16 + 4 gives 206 and does not — so it is a regression guard rather than a restatement of
    // the current constant. 120 would be red: it is the "within 2 s" that the skipped test in
    // `test/core/islands/sleep.test.ts` carried in its *title*, no §4 requirement asks for it,
    // and writing a bound known to fail is worse than having no test.
    expect(allAsleep).toBeGreaterThan(0)
    expect(allAsleep).toBeLessThan(150)
  })

  it('stays standing, bounded and finite over 600 sub-steps', () => {
    const w = stack()
    let peak = 0, steady = 0, drift = 0, tilt = 0
    for (let n = 1; n <= 600; n++) {
      w.step()
      const ov = stackOverlap(w, IDS)
      peak = Math.max(peak, ov)
      if (n >= 60) steady = Math.max(steady, ov)
      for (const id of IDS) {
        const b = w.getBody(id)!
        drift = Math.max(drift, Math.abs(b.position.x))
        tilt = Math.max(tilt, Math.abs(b.angle))
      }
    }

    // Every box is still in the pile, in order, one box-height apart.
    for (let k = 0; k < N; k++) {
      const b = w.getBody(IDS[k])!
      expect(b.position.y, `${IDS[k]} fell`).toBeGreaterThan(0.5 + k - 0.05)
      expect(b.position.y, `${IDS[k]} rose`).toBeLessThanOrEqual(0.5 + k)
      expect(Number.isFinite(b.position.x) && Number.isFinite(b.angle)).toBe(true)
    }
    // Measured: peak 0.000990 m, steady 0.000740 m — 15% of one slop. Bound 0.5 and 0.4 slop,
    // which is 2.5x and 2.7x the measurements. A cold-started solve leaves 0.0149 m on a
    // *five*-box pile (`warmstart.test.ts`), so warm starting going dead fails this by 3x.
    expect(peak).toBeLessThan(0.5 * SOLVER.linearSlop)
    expect(steady).toBeLessThan(0.4 * SOLVER.linearSlop)
    // Measured: the top box sits at 9.49576 against a placed 9.5 — 4.2 mm of total sink across
    // ten interfaces, inside one slop for the whole pile.
    expect(0.5 + (N - 1) - w.getBody(IDS[N - 1])!.position.y).toBeLessThan(2 * SOLVER.linearSlop)
    // Measured: 0.0299 m of lateral excursion and 0.00459 rad of tilt, both decaying to rest
    // rather than merely bounded — the sleep assertion above is what establishes "decaying".
    expect(drift).toBeLessThan(0.06)
    expect(tilt).toBeLessThan(0.01)
  })

  it('stays asleep for 600 further sub-steps once settled, bit-for-bit', () => {
    // "Stays standing and still" is a statement about the long run, and the failure it guards
    // against is a pile that wakes itself: one body nudged out of tolerance wakes its island,
    // which re-solves, which nudges another. Measured: the pile's §2 state is *identical* across
    // 600 sub-steps of sleep, because sleeping zeroes velocity exactly and nothing writes to a
    // sleeper (ADR-006).
    const w = stack()
    for (let n = 0; n < 200; n++) w.step()
    expect(IDS.every(id => w.getBody(id)!.asleep)).toBe(true)

    const freeze = (): string => JSON.stringify(IDS.map(id => {
      const b = w.getBody(id)!
      return [b.position.x, b.position.y, b.angle, b.velocity.x, b.velocity.y, b.angularVelocity]
    }))
    const before = freeze()
    for (let n = 0; n < 600; n++) w.step()
    expect(freeze()).toBe(before)
    for (const id of IDS) {
      const b = w.getBody(id)!
      expect(b.asleep, `${id} woke up on its own`).toBe(true)
      expect(speedOf(b)).toBe(0)
      expect(Math.abs(b.angularVelocity)).toBeLessThan(SLEEP.angularTolerance)
    }
  })
})
