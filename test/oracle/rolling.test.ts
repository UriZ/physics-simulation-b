/**
 * ORACLE: §4 MUST, "full rotational dynamics: torque from off-centre impulses, angular velocity,
 * rolling driven by friction. A circle on a slope above the friction angle must roll, not slide."
 *
 * Written as a **property over twelve angles each**, not as one example. The single-example
 * version of this test passes for a solver whose friction torque arm is wrong by a constant
 * factor, because one angle gives one equation and the error hides in the tolerance; twelve
 * angles spanning 27 to 56 degrees give twelve, and the measured slip ratio has to stay flat
 * across all of them.
 *
 * The two halves need **different shapes**, which is the trap this requirement sets. A rigid disc
 * never stays put on a slope at any angle: `tan(theta) <= mu` is a *block* result, and the disc's
 * condition is `tan(theta) <= 3 mu` for rolling *without slipping*, which is about how it rolls
 * rather than whether it moves. So:
 *
 *  - a **disc** is used for "rolls, not slides", over 12 angles from 27 to 56 degrees at mu = 0.5
 *    (friction angle 26.6, rolling limit 56.3), plus one angle above the rolling limit to prove
 *    the cone is a real limit and not effectively infinite;
 *  - a **block** is used for "stays put below the friction angle / slides above it", over 12
 *    angles from 5 to 41 degrees at mu = 0.9 (friction angle 42.0), plus 6 above.
 *
 * Tolerances. The slip ratio `|v + omega x r| / |v|` at the contact point is measured at
 * **0.0063 to 0.0068** across all twelve rolling angles — remarkably flat, which is what makes a
 * tight bound honest. Bound **0.02**, about 3x the measurement: a solver that applies friction as
 * a pure linear impulse with no torque gives a slip ratio of 1.0 (50x the bound), one that
 * measures the lever arm from the body origin rather than the centre of mass gives a wrong and
 * angle-dependent ratio, and the measured values have 3x of retuning headroom.
 */
import { describe, expect, it } from 'vitest'
import { box, circle, contactPointSpeed, createWorld, speedOf, steps } from './harness'
import type { World } from './harness'

/** A static slope through the origin, inclined `deg` degrees counter-clockwise. */
function slope(deg: number, mu: number): { w: World; nx: number; ny: number; a: number } {
  const a = (deg / 180) * Math.PI
  const w = createWorld()
  w.addBody({
    shape: { kind: 'box', width: 80, height: 1 }, position: { x: 0, y: -0.5 },
    id: 'slope', static: true, angle: a, friction: mu, restitution: 0,
  })
  return { w, nx: -Math.sin(a), ny: Math.cos(a), a }
}

/** Places a disc resting on the slope, runs it, and reports the rolling measurements. */
function roll(deg: number, mu: number, radius = 0.4, n = 120) {
  const { w, nx, ny } = slope(deg, mu)
  w.addBody(circle('disc', nx * radius, ny * radius, radius, { friction: mu, restitution: 0 }))
  steps(w, n)
  const b = w.getBody('disc')!
  const v = speedOf(b)
  return {
    v, w: b.angularVelocity,
    slipRatio: contactPointSpeed(b, nx, ny, radius) / v,
    rollRatio: Math.abs(b.angularVelocity) * radius / v,
  }
}

/** Places a block flat on the slope, runs it, and reports how far it moved. */
function block(deg: number, mu: number, n = 300) {
  const { w, nx, ny, a } = slope(deg, mu)
  const hh = 0.25
  w.addBody(box('block', nx * hh, ny * hh, 1, 0.5, { angle: a, friction: mu, restitution: 0 }))
  const p0 = w.getBody('block')!.position
  steps(w, n)
  const b = w.getBody('block')!
  return {
    moved: Math.hypot(b.position.x - p0.x, b.position.y - p0.y),
    speed: speedOf(b), asleep: b.asleep,
  }
}

// 27 to 56 degrees at mu = 0.5: every one above the 26.57-degree friction angle (a block would
// slide at all of them) and every one inside the disc's 56.31-degree rolling limit.
const ROLL_ANGLES = [27.5, 30, 33, 36, 39, 42, 45, 48, 51, 54, 55, 56]
// 5 to 41 degrees at mu = 0.9: every one below the 41.99-degree friction angle.
const STICK_ANGLES = [5, 8, 12, 16, 20, 24, 28, 32, 36, 38, 40, 41]

describe('ORACLE §4: a disc on a slope above the friction angle rolls rather than slides', () => {
  it(`rolls at all ${ROLL_ANGLES.length} angles from 27.5 to 56 degrees`, () => {
    const slips: number[] = []
    for (const deg of ROLL_ANGLES) {
      const m = roll(deg, 0.5)
      slips.push(m.slipRatio)

      // It is moving at all: a disc that stuck would make the slip ratio meaningless (0/0).
      expect(m.v, `${deg}deg: the disc did not move`).toBeGreaterThan(3)
      // Rolling downhill on a CCW-inclined slope is CCW. The sign is what distinguishes a
      // correct friction torque from one applied with the arm reversed, which produces the right
      // magnitude and spins the disc backwards into the hill.
      expect(m.w, `${deg}deg: spin direction`).toBeGreaterThan(0)
      // The contact point is nearly stationary: rolling, not sliding. Measured 0.0063-0.0068.
      expect(m.slipRatio, `${deg}deg: slip ratio`).toBeLessThan(0.02)
      // And `omega r` matches `|v|`, which is the same statement read off the other variable.
      expect(Math.abs(m.rollRatio - 1), `${deg}deg: omega r / |v|`).toBeLessThan(0.02)
    }
    // Flat across the range, which is the property a single example cannot express: the slip
    // ratio must not drift with angle, which is what a lever-arm error would do. Measured spread
    // 0.00626 to 0.00678, a factor of 1.08; bound 1.5.
    expect(Math.max(...slips) / Math.min(...slips)).toBeLessThan(1.5)
  })

  it('slips once the slope exceeds the disc rolling condition tan(theta) > 3 mu', () => {
    // mu = 0.1 at 45 degrees: `tan(45) = 1` is 3.3x the 0.3 rolling limit, so the friction cone
    // saturates and the disc must spin slower than it travels. Without this the rolling test
    // above is satisfied by a solver with effectively infinite friction, which would also "roll"
    // at every angle and would be wrong.
    const m = roll(45, 0.1)
    expect(m.slipRatio).toBeGreaterThan(0.5)        // measured 0.78
    expect(m.rollRatio).toBeLessThan(0.5)           // measured 2.75 against 12.49
    expect(m.w).toBeGreaterThan(0)                  // friction is still acting, just not enough
  })
})

describe('ORACLE §4: a block below the friction angle stays put, above it slides', () => {
  it(`stays put at all ${STICK_ANGLES.length} angles from 5 to 41 degrees (mu = 0.9)`, () => {
    for (const deg of STICK_ANGLES) {
      const m = block(deg, 0.9)
      // Total movement is the settle onto the surface and nothing more. Measured 0.0 m at 5
      // degrees rising smoothly to 0.118 m at 41 — the block sinks one slop into the slope and
      // the sink has a downhill component, which grows with `sin(theta)`. Bound 0.15 m, which is
      // 1.3x the worst measurement and 58x below the 8.7 m the same block travels one degree
      // above the friction angle. The two regimes are nowhere near each other.
      expect(m.moved, `${deg}deg: moved`).toBeLessThan(0.15)
      // And it stopped, rather than creeping slowly. Measured exactly 0 at every angle (it is
      // asleep, and sleeping zeroes velocity outright), bound 1e-12 — many orders below
      // `SLEEP.linearTolerance` and still far stronger than anything physical.
      expect(m.speed, `${deg}deg: speed`).toBeLessThan(1e-12)
      expect(m.asleep, `${deg}deg: asleep`).toBe(true)
    }
  })

  it('slides at every angle above the friction angle, and it accelerates', () => {
    // The friction angle for mu = 0.9 is 41.99 degrees. One degree above it the block runs 2.9 m
    // in 5 s, and the distance rises monotonically with the slope: 2.93, 8.70, 23.07, 37.85,
    // 54.13, 69.43 m at 43, 45, 50, 55, 60 and 65 degrees. Monotonicity is the real assertion —
    // a solver with a constant friction error slides at the wrong rate but still monotonically,
    // while one that clamps the cone wrongly does not.
    let previous = 0
    for (const deg of [43, 45, 50, 55, 60, 65]) {
      const m = block(deg, 0.9)
      expect(m.speed, `${deg}deg: speed`).toBeGreaterThan(1)
      expect(m.moved, `${deg}deg: moved`).toBeGreaterThan(Math.max(1, previous))
      previous = m.moved
    }
  })

  it('and friction, not the angle, is what decides: 20 degrees slides at mu = 0.3', () => {
    // The same 20 degrees that holds at mu = 0.9 (0.025 m) runs 7.4 m at mu = 0.3, whose friction
    // angle is 16.7 degrees. Without this pair the two tests above are satisfied by an engine
    // that ignores `friction` entirely and keys off the slope alone.
    expect(block(20, 0.9).moved).toBeLessThan(0.05)
    expect(block(20, 0.3).moved).toBeGreaterThan(1)
  })
})
