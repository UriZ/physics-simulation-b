/**
 * ORACLE: conservation laws — free fall against the closed form, linear momentum in a two-body
 * collision, and angular momentum about the contact point for a rolling disc.
 *
 * Each of the three is checked against the **integrator's own closed form**, not against the
 * continuous-time textbook result. That distinction is the whole point of this file: semi-implicit
 * Euler at `h = 1/60` is 0.47% away from `y = v0 t + g t^2 / 2` after 5 s, which is a property of
 * the chosen integrator (ADR-002) and not an error. An oracle written against the continuous form
 * would need a 1% tolerance and would then be unable to see a real 0.5% regression; written
 * against the discrete form it needs 1e-12 and sees everything.
 *
 * Tolerances, all derived from measurement on the shipped tree:
 *
 *  - free fall: worst absolute deviation over 300 sub-steps is **8.5e-14 m** (position) and
 *    **9.9e-14 m/s** (velocity), which is float accumulation over 300 additions. Bound 1e-11,
 *    about 100x the measured error — small enough that the 0.47% continuous-vs-discrete gap
 *    cannot hide in it, so a solver that quietly integrated at `0.999h` (measured elsewhere at
 *    0.054%, D015) fails here by nine orders of magnitude.
 *  - momentum: drift measured **exactly 0** over 200 sub-steps of a collision. Bounded at
 *    `1e-12 * |p0|` rather than asserted as `0`, because an exact-float-zero assertion in this
 *    suite is a hostage to the next solver retune (`factory/state/TRAPS.md` warns twice) and
 *    1e-12 relative is still 1e9 times stronger than any physically meaningful bound.
 *  - rolling: angular acceleration measured **0.20% above** the analytic `2 g sin(a) / 3 r`.
 *    That offset is systematic and constant across 60, 120 and 240 sub-steps, so the bound is
 *    0.5% — 2.5x the measured error, which leaves room for an iteration retune and is far below
 *    the 33% error a solver that applied friction without torque would produce.
 */
import { describe, expect, it } from 'vitest'
import { circle, createWorld, G, H, steps } from './harness'

describe('ORACLE conservation: free fall against the integrator closed form', () => {
  it('tracks the semi-implicit Euler closed form to 1e-11 over 300 sub-steps', () => {
    // Semi-implicit Euler integrates velocity first, so after n sub-steps
    //   v_n = v0 + n g h              and      y_n = y0 + h * sum_{k=1..n} v_k
    //                                              = y0 + h (n v0 + g h n(n+1)/2).
    // The `n(n+1)/2` rather than `n(n-1)/2` is the signature of "velocity first": an engine that
    // integrated position first would be one sub-step of gravity behind at every sample.
    const w = createWorld()
    const v0x = 3, v0y = 7
    const id = w.addBody(circle('shot', 0, 0, 0.1, { velocity: { x: v0x, y: v0y } }))
    expect(id).toBe('shot')

    let worstPos = 0, worstVel = 0
    for (let n = 1; n <= 300; n++) {
      w.step()
      const b = w.getBody('shot')!
      const vy = v0y + n * -G * H
      const y = H * (n * v0y + -G * H * (n * (n + 1) / 2))
      const x = v0x * n * H
      worstPos = Math.max(worstPos, Math.abs(b.position.y - y), Math.abs(b.position.x - x))
      worstVel = Math.max(worstVel, Math.abs(b.velocity.y - vy), Math.abs(b.velocity.x - v0x))
    }
    expect(worstPos).toBeLessThan(1e-11)        // measured 8.5e-14
    expect(worstVel).toBeLessThan(1e-11)        // measured 9.9e-14

    // The discrete form is *not* the continuous one, and the oracle knows the difference. If this
    // ever stops holding, the engine changed integrator and the closed form above is stale.
    const t = 300 * H
    const continuous = v0y * t - 0.5 * G * t * t
    const discrete = w.getBody('shot')!.position.y
    expect(Math.abs(discrete - continuous) / Math.abs(continuous)).toBeGreaterThan(0.004)
    expect(Math.abs(discrete - continuous) / Math.abs(continuous)).toBeLessThan(0.006)
  })
})

describe('ORACLE conservation: linear momentum in a two-body collision', () => {
  it('conserves total momentum to 1e-12 relative with no gravity and no friction', () => {
    // Gravity and friction are external forces, so they must be off for momentum to be conserved
    // at all — a test that left gravity on would be measuring `p + m g t` and would need a
    // tolerance big enough to swallow the thing it is checking.
    const w = createWorld({ gravity: { x: 0, y: 0 } })
    w.addBody(circle('light', -3, 0, 0.5, { velocity: { x: 4, y: 0 }, friction: 0, restitution: 0.6 }))
    w.addBody(circle('heavy', 3, 0, 0.5,
      { velocity: { x: -1, y: 0 }, friction: 0, restitution: 0.6, density: 3 }))

    const momentum = (): [number, number] => {
      let px = 0, py = 0
      for (const b of w.bodies()) { px += b.mass * b.velocity.x; py += b.mass * b.velocity.y }
      return [px, py]
    }
    const [px0, py0] = momentum()
    expect(px0).toBeGreaterThan(0)

    let worst = 0
    let collided = false
    for (let n = 0; n < 200; n++) {
      w.step()
      const [px, py] = momentum()
      worst = Math.max(worst, Math.abs(px - px0), Math.abs(py - py0))
      if (w.getBody('light')!.velocity.x < 0) collided = true
    }
    // Not vacuous: the two really did collide and exchange momentum.
    expect(collided).toBe(true)
    expect(worst).toBeLessThan(1e-12 * Math.abs(px0))     // measured exactly 0

    // Restitution 0.6 means the separation speed is 0.6x the approach speed. Checked here rather
    // than in `restitution-energy.test.ts` because this is the one configuration with no gravity
    // contaminating the reference (ADR-013 §4: with gravity the reference carries `g*h`).
    const a = w.getBody('light')!, b = w.getBody('heavy')!
    expect((b.velocity.x - a.velocity.x) / 5).toBeCloseTo(0.6, 6)
  })
})

describe('ORACLE conservation: angular momentum of a rolling disc about the contact point', () => {
  it('spins up at 2 g sin(a) / 3 r, within 0.5% over 240 sub-steps', () => {
    // A disc rolling without slipping has angular momentum `L = (I + m r^2) omega` about its
    // contact point, and gravity's torque about that point is `m g r sin(a)`. With `I = m r^2/2`
    // for a disc, `dL/dt = m g r sin(a)` gives `alpha = 2 g sin(a) / 3 r`, independent of mass
    // and of the friction coefficient — which is what makes it a real oracle rather than a
    // restatement of the solver: nothing in the engine's tuning appears on the right-hand side.
    //
    // mu = 0.8 at 20 degrees: `tan(20) = 0.36` is well inside the disc's rolling-without-slipping
    // condition `tan(a) <= 3 mu`, so the cone never saturates and the no-slip assumption holds.
    const R = 0.4, deg = 20, mu = 0.8
    const a = (deg / 180) * Math.PI
    const nx = -Math.sin(a), ny = Math.cos(a)
    const w = createWorld()
    w.addBody({
      shape: { kind: 'box', width: 80, height: 1 }, position: { x: 0, y: -0.5 },
      id: 'slope', static: true, angle: a, friction: mu, restitution: 0,
    })
    w.addBody(circle('disc', nx * R, ny * R, R, { friction: mu, restitution: 0 }))

    const b0 = w.getBody('disc')!
    // The disc's own moment of inertia, as the engine computed it, must be m r^2 / 2 — the
    // closed form above is wrong for any other value.
    expect(b0.inertia).toBeCloseTo(0.5 * b0.mass * R * R, 12)

    const alpha = (2 / 3) * G * Math.sin(a) / R
    for (const n of [60, 120, 240]) {
      while (w.stats().steps < n) w.step()
      const b = w.getBody('disc')!
      const t = n * H
      expect(Math.abs(b.angularVelocity / (alpha * t) - 1)).toBeLessThan(0.005)   // measured 0.002
      // Rolling, not sliding: `omega r` tracks `|v|`. The sign matters — rolling downhill on a
      // CCW-inclined slope is CCW, so a friction impulse applied with the wrong torque sign
      // gives the right `|omega|` and the wrong direction.
      expect(b.angularVelocity).toBeGreaterThan(0)
      // Measured `omega r / |v| = 1.0064` at every sample: the disc spins 0.64% faster than pure
      // rolling, which is the solver's residual slip at 24 + 4 sweeps (`rolling.test.ts` measures
      // the same 0.0065 as a slip ratio). Bound 2%, roughly 3x it.
      const rollRatio = b.angularVelocity * R / Math.hypot(b.velocity.x, b.velocity.y)
      expect(Math.abs(rollRatio - 1)).toBeLessThan(0.02)
    }
  })

  it('conserves angular momentum about the contact point to the torque impulse it received', () => {
    // The integral form of the same statement, which catches a constant torque offset that the
    // ratio test above would absorb into its 0.5%: L(t) - L(0) must equal the accumulated
    // gravitational torque impulse `m g r sin(a) t`.
    const R = 0.4, deg = 15, mu = 0.8
    const a = (deg / 180) * Math.PI
    const nx = -Math.sin(a), ny = Math.cos(a)
    const w = createWorld()
    w.addBody({
      shape: { kind: 'box', width: 80, height: 1 }, position: { x: 0, y: -0.5 },
      id: 'slope', static: true, angle: a, friction: mu, restitution: 0,
    })
    w.addBody(circle('disc', nx * R, ny * R, R, { friction: mu, restitution: 0 }))
    steps(w, 1)                                  // let it seat on the surface
    const b1 = w.getBody('disc')!
    const m = b1.mass, I = b1.inertia
    const L = (wz: number): number => (I + m * R * R) * wz
    const L0 = L(b1.angularVelocity)
    const n = 240
    steps(w, n)
    const dL = L(w.getBody('disc')!.angularVelocity) - L0
    const impulse = m * G * R * Math.sin(a) * n * H
    expect(Math.abs(dL / impulse - 1)).toBeLessThan(0.005)
  })
})
