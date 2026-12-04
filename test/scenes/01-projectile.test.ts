/**
 * §6 `01-projectile`: the trajectory is the assertion.
 *
 * The tolerance is derived, not guessed. The engine integrates semi-implicit Euler
 * (`v += g*h` then `x += v*h`), so after `n` sub-steps the exact height is
 *
 *     y_n = y0 + vy*n*h - g*h^2*n*(n+1)/2
 *
 * while the continuous parabola at `t = n*h` is `y0 + vy*t - g*t^2/2`. The difference is exactly
 * `g*h*t/2` — a *bias*, linear in `t`, not an error that could be reduced by a better solve, and
 * it reaches 0.237 m over the 2.9 s flight at `h = 1/60`. So this file asserts the discrete form
 * to float precision (which is the real claim: nothing but gravity is acting on the ball) and the
 * continuous parabola to `g*h*t/2 + 1e-9`, which is the whole and only discrepancy.
 *
 * Measured: landing at sub-step 175, x ≈ 3.27 m, apex y ≈ 10.99 m.
 */
import { describe, expect, it } from 'vitest'
import { LAUNCH } from '../../tools/scenes/01-projectile'
import { H, bodyOf, expectFinite, loadBenchmark, recorder } from './harness'

const G = 9.81
/** Measured: the first sub-step at which the ball's manifold is a real touch. */
const LAND_STEP = 175

describe('01-projectile', () => {
  it('follows the semi-implicit Euler free-fall trajectory to float precision while airborne', () => {
    const w = loadBenchmark('01-projectile')
    // The same integration the engine runs, written out independently.
    let vx = LAUNCH.vx, vy = LAUNCH.vy, x = LAUNCH.x0, y = LAUNCH.y0
    for (let n = 1; n < LAND_STEP - 2; n++) {
      w.step()
      vy -= G * H
      x += vx * H
      y += vy * H
      const b = bodyOf(w, 'ball')
      expect(b.position.x).toBeCloseTo(x, 10)
      expect(b.position.y).toBeCloseTo(y, 10)
      expect(b.velocity.x).toBeCloseTo(vx, 12)
      expect(b.velocity.y).toBeCloseTo(vy, 10)
      // Gravity exerts no torque on a free body, so a launched circle must not spin up.
      expect(b.angularVelocity).toBe(0)
    }
  })

  it('matches the closed-form parabola within the integrator bias g*h*t/2', () => {
    const w = loadBenchmark('01-projectile')
    let worst = 0
    for (let n = 1; n < LAND_STEP - 2; n++) {
      w.step()
      const t = n * H
      const b = bodyOf(w, 'ball')
      // Horizontal motion is exact: no force acts along x, so Euler and the closed form agree.
      expect(b.position.x).toBeCloseTo(LAUNCH.x0 + LAUNCH.vx * t, 10)
      const parabola = LAUNCH.y0 + LAUNCH.vy * t - 0.5 * G * t * t
      const err = Math.abs(b.position.y - parabola)
      expect(err).toBeLessThanOrEqual((G * H * t) / 2 + 1e-9)
      worst = Math.max(worst, err)
    }
    // The bias is reached, not merely bounded: a tolerance nothing comes near is not a tolerance.
    expect(worst).toBeGreaterThan(0.2)
  })

  it('reaches an apex consistent with vy^2 / 2g and then descends', () => {
    const w = loadBenchmark('01-projectile')
    let apex = -Infinity
    for (let n = 1; n < LAND_STEP - 2; n++) {
      w.step()
      apex = Math.max(apex, bodyOf(w, 'ball').position.y)
    }
    // The continuous apex is 10.990 m; measured 10.873 m, 0.116 m lower — the same `g*h*t/2`
    // bias as above, evaluated at the apex time `vy/g = 1.427 s`. So the comparison is to one
    // decimal place of a metre, not to the closed form exactly.
    const continuous = LAUNCH.y0 + (LAUNCH.vy * LAUNCH.vy) / (2 * G)
    expect(continuous - apex).toBeGreaterThan(0)
    expect(continuous - apex).toBeLessThanOrEqual((G * H * (LAUNCH.vy / G)) / 2 + 1e-9)
    expect(bodyOf(w, 'ball').velocity.y).toBeLessThan(0)
  })

  it('lands on the ground: one contactBegin, normal straight up, and it stays down', () => {
    const w = loadBenchmark('01-projectile')
    const ev = recorder(w)
    for (let n = 1; n <= 600; n++) w.step()
    const b = bodyOf(w, 'ball')
    expectFinite(b)

    expect(ev.contactBegin.length).toBe(1)
    const [hit] = ev.contactBegin
    // The manifold is ground->ball (store index order), so the normal points +Y.
    expect([hit.a, hit.b].sort()).toEqual(['ball', 'ground'])
    expect(hit.impulse).toBeGreaterThan(0)

    // Resting height is the radius less the contact overlap the solver leaves. Measured 0.01698 m
    // of overlap while the ball is still rolling at 4.58 m/s — about 3.4x `COLLIDE.linearSlop`.
    expect(b.position.y).toBeGreaterThan(LAUNCH.radius - 0.02)
    expect(b.position.y).toBeLessThanOrEqual(LAUNCH.radius)
    expect(b.velocity.y).toBe(0)
    // Still on the ground, not off the end of it: the 200 m plate spans ±100.
    expect(Math.abs(b.position.x)).toBeLessThan(100)
  })

  it('rolls rather than slides after landing: v = -w*r within 5%', () => {
    const w = loadBenchmark('01-projectile')
    for (let n = 1; n <= 400; n++) w.step()
    const b = bodyOf(w, 'ball')
    // §4 MUST: rolling driven by friction. A sliding ball would keep w = 0.
    expect(b.angularVelocity).toBeLessThan(-1)
    // Measured: vx 4.5836 against -w*r = 4.7447, i.e. 3.4% of residual slip.
    const rolling = -b.angularVelocity * LAUNCH.radius
    expect(Math.abs(b.velocity.x - rolling) / rolling).toBeLessThan(0.05)
  })
})
