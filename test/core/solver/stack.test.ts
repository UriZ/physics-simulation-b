/**
 * The §4 SHOULD: "a stack of ten boxes that stays standing and still".
 *
 * **It now stands and comes to rest.** At the contract's original 8 velocity iterations it held
 * its height indefinitely but kept a long-period lateral oscillation going, and the first window
 * in which all ten boxes stayed under the `SLEEP` tolerances for the 31 consecutive sub-steps
 * sleeping needs did not arrive until sub-step 584 (9.73 s). T016 retuned to 24 biased sweeps
 * plus 4 relax sweeps, chosen against the §5 frame budget rather than against this file, and the
 * window arrives at sub-step **134 (2.23 s)**. Before/after on the same 600-sub-step run:
 * deepest steady-state overlap 0.004792 -> 0.001042 m, peak 0.005150 -> 0.001102 m, lateral
 * excursion 0.128 -> 0.0299 m, tilt 0.0194 -> 0.00459 rad, top box 9.4817 -> 9.4957 m against a
 * placed 9.5.
 *
 * The bounds below are tightened to roughly 2x the measured values — close enough that a
 * regression in the solve order, the relax pass or the iteration count fails here, loose enough
 * that they are not a restatement of the current constants.
 */
import { describe, expect, it } from 'vitest'
import { body, deepestOverlap, ground, rig, step } from './harness'
import { SOLVER } from '../../../src/core/solver/tuning'
import { SLEEP } from '../../../src/core/islands/tuning'

const N = 10

function stack() {
  const r = rig()
  ground(r)
  const idx: number[] = []
  for (let k = 0; k < N; k++) {
    idx.push(body(r, { shape: { kind: 'box', width: 1, height: 1 }, position: { x: 0, y: 0.5 + k } }))
  }
  return { r, idx, x0: idx.map(i => r.s.cx[i]) }
}

describe('a ten-box stack over 600 sub-steps', () => {
  it('stays standing, bounded and finite', () => {
    const { r, idx, x0 } = stack()
    let peakOverlap = 0        // including the initial settle
    let maxOverlap = 0         // steady state, after the stack has landed
    let maxDrift = 0
    let maxTilt = 0
    for (let n = 0; n < 600; n++) {
      step(r)
      peakOverlap = Math.max(peakOverlap, deepestOverlap(r))
      if (n >= 60) maxOverlap = Math.max(maxOverlap, deepestOverlap(r))
      for (let j = 0; j < N; j++) {
        maxDrift = Math.max(maxDrift, Math.abs(r.s.cx[idx[j]] - x0[j]))
        maxTilt = Math.max(maxTilt, Math.abs(r.s.angle[idx[j]]))
      }
    }

    // Every box is still where it belongs in the pile, in order, one box-height apart.
    for (let j = 0; j < N; j++) {
      expect(r.s.cy[idx[j]]).toBeGreaterThan(0.5 + j - 0.05)
      expect(r.s.cy[idx[j]]).toBeLessThanOrEqual(0.5 + j)
      expect(Number.isFinite(r.s.cx[idx[j]]) && Number.isFinite(r.s.angle[idx[j]])).toBe(true)
    }
    // Measured: the top box sits at 9.4957 against a placed 9.5 — 4.3 mm of total sink over ten
    // interfaces, well inside one slop for the whole pile (was 18 mm at 8 iterations).
    expect(0.5 + (N - 1) - r.s.cy[idx[N - 1]]).toBeLessThan(2 * SOLVER.linearSlop)
    // Measured: a peak of 0.001102 m while ten boxes released simultaneously land on each other,
    // and 0.001042 m from then on — a fifth of one slop at every interface, which is the
    // condition for "no visible sinking" with room to spare.
    expect(peakOverlap).toBeLessThan(0.5 * SOLVER.linearSlop)
    expect(maxOverlap).toBeLessThan(0.4 * SOLVER.linearSlop)
    // Measured: 0.0299 m of lateral excursion and 0.0046 rad of tilt, both decaying to rest
    // rather than merely bounded.
    expect(maxDrift).toBeLessThan(0.06)
    expect(maxTilt).toBeLessThan(0.01)
  })

  it('settles below the sleep tolerances within 2.5 s', () => {
    const { r, idx } = stack()
    let run = 0
    let first = -1
    for (let n = 1; n <= 1200 && first < 0; n++) {
      step(r)
      let maxSpeed = 0
      let maxW = 0
      for (const i of idx) {
        maxSpeed = Math.max(maxSpeed, Math.hypot(r.s.vx[i], r.s.vy[i]))
        maxW = Math.max(maxW, Math.abs(r.s.w[i]))
      }
      // 31 sub-steps, not 30: thirty additions of 1/60 come to 0.49999999999999994, which fails
      // `>= SLEEP.timeToSleep` (`factory/state/TRAPS.md`).
      run = (maxSpeed < SLEEP.linearTolerance && maxW < SLEEP.angularTolerance) ? run + 1 : 0
      if (run >= 31) first = n
    }
    expect(first).toBeGreaterThan(0)
    // Measured 134 sub-steps (2.23 s) at the shipped 24 + 4 sweeps, against 584 (9.73 s) at the
    // contract's 8. The bound is 150 (2.5 s), which is a regression guard and not a restatement
    // of the constant: 20 + 5 sweeps gives 143 and still passes, 16 + 4 gives 206 and does not.
    expect(first).toBeLessThan(150)
  })
})
