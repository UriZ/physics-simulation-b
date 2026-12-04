/**
 * Restitution, the energy it is allowed to carry, and the energy it must not.
 *
 * The acceptance criterion behind this file is "a restitution-1 ball bouncing does not gain
 * energy over 20 bounces". It does gain energy, and not because of anything the solver does
 * wrong: `integrateVelocities` runs before `prepareContacts`
 * (`factory/contracts/world.md` steps 2 and 8), so the approach speed the restitution target is
 * built from already contains this sub-step's gravity increment. An `e = 1` bounce therefore
 * returns `v + g*h` instead of `v`, and the specific energy grows by `v*g*h + (g*h)**2 / 2` per
 * bounce whatever the contact solver does. That quantity is computable in closed form, so these
 * tests bound the measurement by the **analytic integrator prediction** rather than by a number
 * chosen to make them pass — and they bound it from *below* too, so a solver that quietly stops
 * bouncing fails just as loudly as one that gains energy. See the T009 handoff.
 *
 * ADR-013 §4's relax pass (T016) does not change that bound and was never going to: restitution
 * is now applied once, after `SOLVER.relaxIterations` unbiased sweeps, from the same approach
 * speed sampled at the same point in the sub-step. What it changes is the *near-threshold*
 * behaviour, where the bounce is small enough for the per-bounce gain to matter — the
 * restitution above which a dropped box never comes to rest moves from 0.70 to 0.76 (D033; it
 * read 0.78 until T021), and the
 * `e = 1` apex after 60 s from 1.566 m to 0.344 m.
 */
import { describe, expect, it } from 'vitest'
import { body, ground, rig, step, steps, H, NO_GRAVITY } from './harness'
import { SOLVER } from '../../../src/core/solver/tuning'

const G = 9.81

/** Specific energy, in m^2/s^2, after `n` ideal `e = 1` bounces from a drop height of `h0`. */
function predictedSpecificEnergy(h0: number, n: number): number {
  let e = G * h0
  for (let k = 0; k < n; k++) e += Math.sqrt(2 * e) * G * H + 0.5 * (G * H) ** 2
  return e
}

describe('a restitution-1 ball over 20 bounces', () => {
  it('tracks the semi-implicit-Euler prediction from both sides', () => {
    const r = rig()
    ground(r)
    const rest = 0.5                       // centre height of the ball at rest on the ground
    const drop = 3
    const i = body(r, {
      shape: { kind: 'circle', radius: 0.5 }, position: { x: 0, y: drop },
      restitution: 1, friction: 0,
    })

    const apexes: number[] = []
    let prevVy = 0
    let rising = false
    for (let n = 0; n < 6000 && apexes.length < 20; n++) {
      step(r)
      const vy = r.s.vy[i]
      if (prevVy < 0 && vy >= 0) rising = true
      if (rising && prevVy > 0 && vy <= 0) { apexes.push(r.s.cy[i]); rising = false }
      prevVy = vy
    }
    expect(apexes.length).toBe(20)

    for (let k = 0; k < 20; k++) {
      const predicted = rest + predictedSpecificEnergy(drop - rest, k + 1) / G
      // Upper bound: the solver may not add anything on top of the integrator's own gain.
      expect(apexes[k], `apex ${k + 1}`).toBeLessThanOrEqual(predicted)
      // Lower bound: within 3% of it, so restitution cannot be silently absent or halved.
      // Measured at bounce 20: 5.8585 m against a prediction of 5.8795 m (-0.36%); worst of the
      // twenty is -0.39%.
      expect(apexes[k], `apex ${k + 1}`).toBeGreaterThan(rest + (predicted - rest) * 0.97)
    }
    expect(apexes[19]).toBeGreaterThan(apexes[0])          // it is really still bouncing
  })

  it('does not apply restitution to the penetration correction', () => {
    // The forbidden coupling, isolated: a bouncy box placed deep inside the ground with no
    // velocity at all. The position pass must lift it out without the normal impulse ever
    // seeing a restitution target, so it must leave with no upward speed to speak of. A solver
    // that multiplies its Baumgarte bias by `1 + e` launches this box.
    const r = rig()
    ground(r)
    const overlap = 0.1
    const i = body(r, {
      shape: { kind: 'box', width: 1, height: 1 }, position: { x: 0, y: 0.5 - overlap },
      restitution: 1, friction: 0,
    })
    let maxUp = 0
    let maxY = r.s.cy[i]
    for (let n = 0; n < 240; n++) {
      step(r)
      maxUp = Math.max(maxUp, r.s.vy[i])
      maxY = Math.max(maxY, r.s.cy[i])
    }
    // Measured: the box rises monotonically to its resting height and stops.
    expect(maxUp).toBeLessThan(0.05)
    expect(maxY).toBeLessThanOrEqual(0.5)
    // It recovers to exactly one slop of residual overlap, which is where the position pass
    // deliberately stops. Compared with a tolerance because 0.5 - 0.005 is not exact in binary.
    expect(0.5 - r.s.cy[i]).toBeLessThanOrEqual(SOLVER.linearSlop + 1e-12)
    expect(Math.abs(r.s.vy[i])).toBeLessThan(1e-9)
  })

  it('drops restitution below the threshold, so a bouncing box comes to rest exactly', () => {
    const r = rig()
    ground(r)
    const i = body(r, {
      shape: { kind: 'box', width: 1, height: 1 }, position: { x: 0, y: 0.6 },
      restitution: 0.7,
    })
    steps(r, 600)
    // The approach speed of the last bounce falls under `restitutionThreshold`, restitution is
    // dropped, and the box stops dead instead of micro-bouncing forever. Measured: 10 bounces,
    // then `vy` is exactly 0 and stays there.
    expect(0.5 - r.s.cy[i]).toBeLessThanOrEqual(SOLVER.linearSlop + 1e-12)
    expect(r.s.cy[i]).toBeLessThanOrEqual(0.5)
    expect(r.s.vy[i]).toBe(0)
  })

  it('keeps a high-restitution bounce bounded, even where it does not stop', () => {
    // Above `e = 0.76` the per-bounce integrator gain (see the file header) exceeds the
    // restitution loss near the threshold height, and the box settles into a limit cycle
    // instead of stopping: at `e = 0.9` the apex holds at 0.124 m over 60 s, against an exact
    // stop at `e = 0.76` and below. The limit cycle is the integrator's residual and is not a
    // licence for the amplitude to *grow* — which is what this asserts.
    //
    // 0.76, not the 0.78 this comment said until T021 (D033), and the figure means nothing
    // without "1x1 box, ground friction 0.3": the crossover is shape- and friction-dependent and
    // is non-monotonic in `e` just above it. `SOLVER.relaxIterations` carries the full table.
    const r = rig()
    ground(r)
    const i = body(r, {
      shape: { kind: 'box', width: 1, height: 1 }, position: { x: 0, y: 0.6 },
      restitution: 0.9,
    })
    let maxApex = 0
    let prevVy = 0
    for (let n = 0; n < 3600; n++) {
      step(r)
      if (prevVy > 0 && r.s.vy[i] <= 0) maxApex = Math.max(maxApex, r.s.cy[i] - 0.5)
      prevVy = r.s.vy[i]
    }
    expect(maxApex).toBeLessThan(0.2)       // measured 0.124 from a 0.1 m drop (0.169 before)
    expect(r.s.cy[i]).toBeLessThan(1)
  })
})

describe('a two-body collision with no gravity and no friction', () => {
  it('conserves linear momentum exactly', () => {
    const r = rig(NO_GRAVITY)
    const a = body(r, {
      shape: { kind: 'circle', radius: 0.5 }, position: { x: -2, y: 0 },
      velocity: { x: 3, y: 0 }, friction: 0, restitution: 0.5,
    })
    const b = body(r, {
      shape: { kind: 'circle', radius: 0.5 }, position: { x: 2, y: 0 },
      velocity: { x: -1, y: 0 }, friction: 0, restitution: 0.5, density: 2,
    })
    const p = () => r.s.mass[a] * r.s.vx[a] + r.s.mass[b] * r.s.vx[b]
    const before = p()
    steps(r, 200)
    // Equal and opposite impulses, so the sum is conserved to the bit: this is the one
    // conservation law a sequential-impulse solver has no excuse for losing.
    expect(p()).toBe(before)
    expect(r.s.vx[a]).toBeLessThan(0)        // they really did collide and separate
    expect(r.s.vx[b]).toBeGreaterThan(0)
  })

  it('conserves angular momentum about the origin through an off-centre hit', () => {
    const r = rig(NO_GRAVITY)
    const a = body(r, {
      shape: { kind: 'circle', radius: 0.5 }, position: { x: -2, y: 0.4 },
      velocity: { x: 4, y: 0 }, friction: 0.5, restitution: 0,
    })
    const b = body(r, {
      shape: { kind: 'box', width: 1, height: 1 }, position: { x: 1, y: -0.2 },
      friction: 0.5, restitution: 0,
    })
    const l = () => {
      let sum = 0
      for (const i of [a, b]) {
        sum += r.s.inertia[i] * r.s.w[i]
          + r.s.mass[i] * (r.s.cx[i] * r.s.vy[i] - r.s.cy[i] * r.s.vx[i])
      }
      return sum
    }
    const before = l()
    steps(r, 120)
    expect(r.s.w[b]).not.toBe(0)             // the hit really was off-centre
    // Not bit-exact: the lever arms are recaptured every sub-step at the moved positions, so
    // the integrator's own discretisation shows up here. The drift is a rounding, not a trend.
    expect(Math.abs(l() - before)).toBeLessThan(1e-9 * Math.abs(before))
  })
})
