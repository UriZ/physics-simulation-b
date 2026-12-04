/**
 * The §4 SHOULD: "a stack of ten boxes that stays standing and still".
 *
 * **It stands. It is not yet still.** At the contract's `SOLVER.velocityIterations = 8` the stack
 * holds its height and its overlap indefinitely, but it keeps a long-period lateral oscillation
 * going: the first window in which all ten boxes stay under the `SLEEP` tolerances for the 31
 * consecutive sub-steps sleeping needs does not arrive until sub-step 584 (9.7 s), against the
 * 2 s that `test/core/islands/sleep.test.ts`'s skipped test wants. That is a tuning result and
 * it belongs to `solver-surgeon`; the numbers and the measured sensitivity to the iteration
 * count are in the T009 handoff, and `SOLVER` is shipped at the contract's values.
 *
 * So these tests assert what is true and must stay true — it stands, it does not sink, it does
 * not wander off, nothing goes non-finite — with bounds a later tuning pass can only improve.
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
    // Measured: the top box sits at 9.4818 against a placed 9.5 — 18 mm of total sink over ten
    // interfaces, under 2 mm each, well inside one slop.
    expect(0.5 + (N - 1) - r.s.cy[idx[N - 1]]).toBeLessThan(N * SOLVER.linearSlop)
    // Measured: a peak of 0.00515 m during the first second, while ten boxes released
    // simultaneously land on each other, then 0.0045 m from then on — under one slop at every
    // interface, which is the condition for "no visible sinking".
    expect(peakOverlap).toBeLessThan(2 * SOLVER.linearSlop)
    expect(maxOverlap).toBeLessThan(SOLVER.linearSlop)
    // Measured: 0.128 m of lateral excursion, oscillating rather than growing, and 0.018 rad
    // of tilt. Neither is "still"; both are bounded.
    expect(maxDrift).toBeLessThan(0.3)
    expect(maxTilt).toBeLessThan(0.05)
  })

  it('does settle below the sleep tolerances eventually, and the delay is the finding', () => {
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
    // Measured 584 sub-steps (9.7 s) at 8 velocity iterations; 146 (2.4 s) at 24 and 91 (1.5 s)
    // at 32. The bound here is deliberately loose: tightening it is the tuning task, and this
    // assertion must not be what forces the constant to change.
    expect(first).toBeLessThan(1200)
  })
})
