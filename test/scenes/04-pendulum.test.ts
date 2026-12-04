/**
 * §6 `04-pendulum`: measured period against `2*pi*sqrt(L/g)`, and the joint length held.
 *
 * The period is measured from **interpolated zero crossings** of the bob's x position, not from
 * the sub-step the sign flips on: at 2.0064 s the period is 120.4 sub-steps, so a crossing
 * quantised to a whole sub-step has ±0.4% of quantisation error on its own — the same order as
 * the thing being measured. Linear interpolation between the two straddling samples removes it.
 *
 * Measured over 1200 sub-steps (20 s, ~10 periods): period 2.00679 s against the closed form
 * 2.006067 s, i.e. **+0.036%**, stable to 5 decimal places across every one of the 18 periods.
 * Joint length error peaks at 3.2e-7 m. Amplitude decays from 0.0872 m to 0.0853 m over 20 s
 * (-2.2%), which is the rigid-joint position pass's residual, not a leak in the integrator.
 */
import { describe, expect, it } from 'vitest'
import { PENDULUM, bobStart, idealPeriod } from '../../tools/scenes/04-pendulum'
import { H, bodyOf, expectFinite, loadBenchmark, speed, steps } from './harness'
import type { WorldInternal } from '../../src/core/index'

/** Interpolated times at which the bob crosses x = 0. */
function crossings(w: WorldInternal, n: number): { times: number[]; maxLengthError: number } {
  const times: number[] = []
  let maxLengthError = 0
  let prev = bodyOf(w, 'bob').position.x
  for (let i = 1; i <= n; i++) {
    w.step()
    const b = bodyOf(w, 'bob')
    const r = Math.hypot(b.position.x - PENDULUM.anchor.x, b.position.y - PENDULUM.anchor.y)
    maxLengthError = Math.max(maxLengthError, Math.abs(r - PENDULUM.length))
    const x = b.position.x
    if ((prev > 0 && x <= 0) || (prev < 0 && x >= 0)) {
      times.push((i - 1 + prev / (prev - x)) * H)
    }
    prev = x
  }
  return { times, maxLengthError }
}

describe('04-pendulum', () => {
  it('starts at rest length, so step 0 has no constraint error to absorb', () => {
    const w = loadBenchmark('04-pendulum')
    const b = bodyOf(w, 'bob')
    const p = bobStart()
    expect(b.position.x).toBeCloseTo(p.x, 6)
    expect(b.position.y).toBeCloseTo(p.y, 6)
    expect(speed(b)).toBe(0)
    // `length` is omitted from the scene's joint, so it resolved to the current separation
    // (TRAPS, T005). One step must not jerk the bob radially.
    w.step()
    const after = bodyOf(w, 'bob')
    const r = Math.hypot(after.position.x, after.position.y - PENDULUM.anchor.y)
    expect(r).toBeCloseTo(PENDULUM.length, 6)
  })

  it('swings with the small-angle period 2*pi*sqrt(L/g) within 0.5%', () => {
    const w = loadBenchmark('04-pendulum')
    const { times } = crossings(w, 1200)
    // ~10 periods in 20 s means ~20 half-period crossings.
    expect(times.length).toBeGreaterThanOrEqual(18)
    const ideal = idealPeriod()
    expect(ideal).toBeCloseTo(2.006067, 6)

    const periods: number[] = []
    for (let i = 2; i < times.length; i++) periods.push(times[i] - times[i - 2])
    // Every period, not just the mean: a period that drifted over the run would average out.
    for (const p of periods) {
      expect(Math.abs(p - ideal) / ideal).toBeLessThan(0.005)
    }
    const mean = periods.reduce((a, b) => a + b, 0) / periods.length
    // Measured 2.00679 s, +0.036%. 0.2% is a 5x margin and still far tighter than the 0.48%
    // finite-amplitude correction would be at 20 degrees, so the test is about the solver.
    expect(Math.abs(mean - ideal) / ideal).toBeLessThan(0.002)
  })

  it('holds the 1 m joint length to a micrometre for 20 s', () => {
    const w = loadBenchmark('04-pendulum')
    const { maxLengthError } = crossings(w, 1200)
    // Measured 3.2e-7 m. ADR-002: a rigid distance joint gets no velocity bias, so this is
    // entirely the position pass's convergence.
    expect(maxLengthError).toBeLessThan(1e-5)
  })

  it('neither sleeps nor grows: amplitude decays by under 5% over 20 s', () => {
    const w = loadBenchmark('04-pendulum')
    const start = Math.abs(bobStart().x)
    let amplitude = 0
    for (let i = 1; i <= 1200; i++) {
      w.step()
      const b = bodyOf(w, 'bob')
      expectFinite(b)
      // A sleeping bob would hang frozen at an extreme and the period test would read nothing.
      expect(b.asleep).toBe(false)
      if (i > 1140) amplitude = Math.max(amplitude, Math.abs(b.position.x))
    }
    // Measured 0.08528 m against 0.087156 m at release: -2.2%.
    expect(amplitude).toBeLessThan(start)
    expect(amplitude).toBeGreaterThan(start * 0.95)
  })

  it('the cosmetic mount never touches the bob', () => {
    const w = loadBenchmark('04-pendulum')
    let contacts = 0
    w.on('contactBegin', () => { contacts++ })
    steps(w, 1200)
    expect(contacts).toBe(0)
  })
})
