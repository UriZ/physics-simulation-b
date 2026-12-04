/**
 * §6 `03-ramp-friction`: three identical boxes, three ramps, friction 0.5 — and the whole point
 * is a **contrast**, so all three are asserted individually.
 *
 * Coulomb friction holds a block on an incline while `tan(theta) <= mu`. With `mu = 0.5` the
 * critical angle is `atan(0.5) = 26.565°`, so:
 *
 *   |  theta | tan(theta) | verdict                    |
 *   |--------|-----------|-----------------------------|
 *   |    10° |     0.176 | holds, with margin          |
 *   |    25° |     0.466 | holds, 1.6° below critical  |
 *   |    40° |     0.839 | slides, a = g(sin - mu cos) |
 *
 * A scene where all three stick, or all three slide, is wrong even though it loads — and so is a
 * test that only asserts "something moved". 25° is deliberately the hard case: a solver whose
 * friction cone was 10% too loose would slide it and pass a 20° test.
 *
 * Measured over 600 sub-steps: 10° moved 1.43e-8 m, 25° moved 1.34e-10 m (both asleep by
 * sub-step 60 and then bit-stable), 40° slid 7.60 m — down the ramp, out onto the ground, and to
 * rest. Predicted ramp acceleration at 40° is `9.81 * (sin40 - 0.5 cos40) = 2.55 m/s^2`, and the
 * measured speed at sub-step 60 (1 s) is 2.55 m/s.
 */
import { describe, expect, it } from 'vitest'
import { RAMP, blockId, boxCentre, upSlope } from '../../tools/scenes/03-ramp-friction'
import { bodyOf, expectFinite, loadBenchmark, speed, steps } from './harness'

const G = 9.81
/** Index into `RAMP.angles`. */
const AT_10 = 0, AT_25 = 1, AT_40 = 2

/** Straight-line distance the block has moved from where the scene put it. */
function displacement(w: ReturnType<typeof loadBenchmark>, i: number): number {
  const b = bodyOf(w, blockId(i))
  const start = boxCentre(i)
  return Math.hypot(b.position.x - start.x, b.position.y - start.y)
}

/** Signed distance down-slope, so a block that slid *up* would read negative. */
function downSlope(w: ReturnType<typeof loadBenchmark>, i: number): number {
  const b = bodyOf(w, blockId(i))
  const start = boxCentre(i)
  const u = upSlope(i)
  return -((b.position.x - start.x) * u.x + (b.position.y - start.y) * u.y)
}

describe('03-ramp-friction', () => {
  it('straddles the critical angle atan(0.5) = 26.565 degrees', () => {
    // The scene's premise, asserted so a future edit to the angles cannot silently void it.
    expect(RAMP.criticalDeg).toBeCloseTo(26.565, 3)
    expect(RAMP.angles).toEqual([10, 25, 40])
    expect(Math.tan((10 * Math.PI) / 180)).toBeLessThan(RAMP.friction)
    expect(Math.tan((25 * Math.PI) / 180)).toBeLessThan(RAMP.friction)
    expect(Math.tan((40 * Math.PI) / 180)).toBeGreaterThan(RAMP.friction)
    const w = loadBenchmark('03-ramp-friction')
    // Identical boxes, as §6 requires.
    for (const i of [AT_10, AT_25, AT_40]) {
      expect(bodyOf(w, blockId(i)).mass).toBeCloseTo(RAMP.boxSize * RAMP.boxSize, 12)
    }
  })

  it('the 10 degree box does not slide', () => {
    const w = loadBenchmark('03-ramp-friction')
    steps(w, 600)
    const b = bodyOf(w, blockId(AT_10))
    expectFinite(b)
    // Measured 1.43e-8 m. The bound is 1 mm: three orders under anything visible, and five
    // orders under the 40 degree box's travel.
    expect(displacement(w, AT_10)).toBeLessThan(1e-3)
    expect(b.asleep).toBe(true)
    expect(speed(b)).toBe(0)
  })

  it('the 25 degree box does not slide, 1.6 degrees below the critical angle', () => {
    const w = loadBenchmark('03-ramp-friction')
    steps(w, 600)
    const b = bodyOf(w, blockId(AT_25))
    expectFinite(b)
    // Measured 1.34e-10 m.
    expect(displacement(w, AT_25)).toBeLessThan(1e-3)
    expect(b.asleep).toBe(true)
    expect(speed(b)).toBe(0)
  })

  it('the 40 degree box slides a real distance, at g(sin - mu cos)', () => {
    const w = loadBenchmark('03-ramp-friction')
    const predicted = G * (Math.sin((40 * Math.PI) / 180)
                           - RAMP.friction * Math.cos((40 * Math.PI) / 180))
    expect(predicted).toBeCloseTo(2.55, 2)

    steps(w, 60)
    // After 1 s of sliding: speed = a*t, distance = a*t^2/2. 8% tolerance covers the first few
    // sub-steps spent breaking static friction and spinning up the contact.
    const b1 = bodyOf(w, blockId(AT_40))
    expect(speed(b1)).toBeGreaterThan(predicted * 0.92)
    expect(speed(b1)).toBeLessThan(predicted * 1.08)
    expect(downSlope(w, AT_40)).toBeGreaterThan((predicted / 2) * 0.85)

    steps(w, 540)
    const b = bodyOf(w, blockId(AT_40))
    expectFinite(b)
    // Measured 7.60 m: 6.5 m of ramp (it started 2.5 m up-slope of an 8 m ramp) and then out
    // onto the ground, where friction 0.5 on the flat brings it to rest.
    expect(displacement(w, AT_40)).toBeGreaterThan(1)
    expect(b.position.y).toBeLessThan(boxCentre(AT_40).y - 1)
    expect(b.asleep).toBe(true)
  })

  it('all three verdicts hold in the same run — the contrast, not three separate facts', () => {
    const w = loadBenchmark('03-ramp-friction')
    steps(w, 600)
    const d = [displacement(w, AT_10), displacement(w, AT_25), displacement(w, AT_40)]
    expect(d[AT_10]).toBeLessThan(1e-3)
    expect(d[AT_25]).toBeLessThan(1e-3)
    expect(d[AT_40]).toBeGreaterThan(1)
    // Four orders of magnitude of separation between "held" and "slid".
    expect(d[AT_40] / Math.max(d[AT_10], d[AT_25])).toBeGreaterThan(1e4)
  })
})
