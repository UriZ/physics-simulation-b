/**
 * Coulomb friction as a single cone, and the §4 MUST it exists to satisfy: "a circle on a slope
 * above the friction angle must roll, not slide".
 *
 * The rolling requirement is a statement about the *torque* the tangent impulse applies, so it
 * is really a test of the lever arm: `r` is measured from the centre of mass, and a solver that
 * measures it from the body origin — or applies friction linearly with no torque at all — slides
 * a disc down the slope with `w = 0`. The measurement used throughout is the speed of the disc's
 * material contact point against the static slope: zero means rolling, `|v|` means sliding.
 *
 * Note that the two halves of this pair need *different shapes*, and the T009 brief asked for
 * both on a disc. A rigid disc never stays put on a slope at any angle: the classical
 * stays-put-below-`atan(mu)` result is a block result. `tan(theta) <= 3 * mu` is the disc's
 * rolling-without-slipping condition, which is the one tested here.
 */
import { describe, expect, it } from 'vitest'
import { body, rig, steps } from './harness'

/** A static slope through the origin, inclined `deg` degrees CCW. */
function slope(deg: number, mu: number) {
  const r = rig()
  const a = (deg / 180) * Math.PI
  body(r, {
    shape: { kind: 'box', width: 60, height: 1 }, position: { x: 0, y: -0.5 },
    static: true, angle: a, friction: mu,
  })
  return { r, a, nx: -Math.sin(a), ny: Math.cos(a) }
}

describe('a circle on a slope above the friction angle', () => {
  /** Places a disc resting on the slope, runs it, and reports the rolling measurements. */
  function roll(deg: number, mu: number, radius = 0.4) {
    const { r, nx, ny } = slope(deg, mu)
    const i = body(r, {
      shape: { kind: 'circle', radius }, position: { x: nx * radius, y: ny * radius },
      friction: mu,
    })
    steps(r, 120)
    const v = Math.hypot(r.s.vx[i], r.s.vy[i])
    // The contact point is one radius down the surface normal; its velocity is v + w x r.
    const rx = -nx * radius, ry = -ny * radius
    const slip = Math.hypot(r.s.vx[i] - r.s.w[i] * ry, r.s.vy[i] + r.s.w[i] * rx)
    return { v, w: r.s.w[i], slip, wr: Math.abs(r.s.w[i]) * radius }
  }

  it('rolls: the contact point is nearly stationary and omega*r matches |v|', () => {
    // 45 degrees with mu = 0.5: well above the friction angle (26.6 deg), where a block would
    // slide, and inside the disc's rolling condition tan(theta) <= 3*mu.
    const m = roll(45, 0.5)
    expect(m.v).toBeGreaterThan(5)                     // measured 9.197 m/s after 2 s
    expect(m.w).toBeGreaterThan(0)                     // rolling downhill is CCW on this slope
    expect(m.slip / m.v).toBeLessThan(0.02)            // measured 0.0067
    expect(Math.abs(m.wr - m.v) / m.v).toBeLessThan(0.02)   // measured 9.258 vs 9.197
  })

  it('rolls on a shallower slope too, with the same slip ratio', () => {
    const m = roll(30, 0.4)
    expect(m.slip / m.v).toBeLessThan(0.02)            // measured 0.0065
    expect(Math.abs(m.wr - m.v) / m.v).toBeLessThan(0.02)
  })

  it('slips when the slope exceeds the disc rolling condition tan(theta) > 3*mu', () => {
    // mu = 0.1 at 45 degrees: tan(theta) is 3.3x the rolling limit, so the cone saturates and
    // the disc spins slower than it travels. This is what proves the cone is a real limit and
    // not effectively infinite friction.
    const m = roll(45, 0.1)
    expect(m.slip / m.v).toBeGreaterThan(0.5)          // measured 0.78
    expect(m.wr).toBeLessThan(m.v * 0.5)               // measured 2.749 against 12.486
    expect(m.w).toBeGreaterThan(0)                     // it still spins up: friction is acting
  })
})

describe('a block on a slope', () => {
  /** Places a box flat on the slope, runs it, and reports how far it moved. */
  function block(deg: number, mu: number) {
    const { r, a, nx, ny } = slope(deg, mu)
    const hh = 0.25
    const i = body(r, {
      shape: { kind: 'box', width: 1, height: 0.5 }, position: { x: nx * hh, y: ny * hh },
      angle: a, friction: mu,
    })
    const x0 = r.s.cx[i], y0 = r.s.cy[i]
    steps(r, 300)
    return { moved: Math.hypot(r.s.cx[i] - x0, r.s.cy[i] - y0), speed: Math.hypot(r.s.vx[i], r.s.vy[i]) }
  }

  // The two "stays put" bounds below are `< STUCK`, not `=== 0`.
  //
  // They were written as `expect(m.speed).toBe(0)` and they held on the shipped configuration,
  // which is why T016 changed nothing — but it measured that they die under **five of its sixteen**
  // solver mutants, every one a reordering or an iteration-count change rather than a physics
  // error, and reconstructed the speeds at 24 + 1 sweeps as **1.42e-17** and **3.25e-18** m/s.
  // `factory/state/TRAPS.md` warns twice about exact-float-zero assertions; this was the instance,
  // and the next tuning pass would have tripped it.
  //
  // 1e-12 m/s is 5e-11 of `SLEEP.linearTolerance` and 1e-12 of any speed this scene produces, so
  // it is still a far stronger claim than anything physical: the block slides 8.7 m at 3.47 m/s
  // one degree above the friction angle, which is 3.5e12 times this bound. What it buys is
  // immunity to the last few bits of a Gauss-Seidel reordering.
  const STUCK = 1e-12

  it('stays put below the friction angle', () => {
    // 20 degrees with mu = 0.9 (friction angle 42 deg). Static friction holds it: the only
    // movement is the initial settle onto the surface.
    const m = block(20, 0.9)
    expect(m.speed).toBeLessThan(STUCK)                // measured 1.42e-17 at 24 + 1 sweeps
    expect(m.moved).toBeLessThan(0.05)                 // measured 0.025 m of settling
  })

  it('stays put just below the friction angle', () => {
    const m = block(35, 0.9)
    expect(m.speed).toBeLessThan(STUCK)                // measured 3.25e-18 at 24 + 1 sweeps
    expect(m.moved).toBeLessThan(0.15)                 // measured 0.085 m
  })

  it('slides above the friction angle', () => {
    const m = block(45, 0.9)                           // friction angle 42 deg
    expect(m.speed).toBeGreaterThan(1)                 // measured 3.47 m/s
    expect(m.moved).toBeGreaterThan(1)                 // measured 8.70 m
  })

  it('slides on a shallow slope when friction is low', () => {
    const m = block(20, 0.3)                           // friction angle 16.7 deg
    expect(m.speed).toBeGreaterThan(1)                 // measured 2.95 m/s
    expect(m.moved).toBeGreaterThan(1)                 // measured 7.40 m
  })
})

describe('the combination rules', () => {
  it('uses the geometric mean of the two frictions and the larger restitution', () => {
    const r = rig()
    body(r, {
      shape: { kind: 'box', width: 10, height: 1 }, position: { x: 0, y: -0.5 },
      static: true, friction: 0.8, restitution: 0.1,
    })
    body(r, {
      shape: { kind: 'box', width: 1, height: 1 }, position: { x: 0, y: 0.5 },
      friction: 0.2, restitution: 0.6,
    })
    steps(r, 2)
    expect(r.contacts.count).toBe(1)
    expect(r.contacts.items[0].friction).toBe(Math.sqrt(0.8 * 0.2))
    expect(r.contacts.items[0].restitution).toBe(0.6)
  })
})
