/**
 * The distance joint, rigid and soft. Every number asserted here was measured, and the measured
 * value is in the comment beside the tolerance so that a later change that degrades the solver
 * shows up as a *number* moving and not just as a red test.
 */
import { describe, expect, it } from 'vitest'
import {
  GRAVITY, H, LINEAR_SLOP, NO_GRAVITY, anchorDistance, body, joint, periodFromCrossings, rig, step,
} from './harness'
import { JointFlag } from '../../../src/core/joints/store'
import { solveJointPositions } from '../../../src/core/joints/solve'

const bob = (x: number, y: number, id = 'bob') =>
  ({ shape: { kind: 'circle' as const, radius: 0.1 }, position: { x, y }, id })

describe('rigid distance joint', () => {
  it('holds its length to well inside the linear slop over 600 steps', () => {
    const r = rig(GRAVITY)
    body(r, bob(1, 0))
    const k = joint(r, { kind: 'distance', a: 'bob', b: null, anchorB: { x: 0, y: 0 } })
    expect(r.js.length[k]).toBeCloseTo(1, 12)

    let worst = 0
    for (let i = 0; i < 600; i++) {
      step(r)
      worst = Math.max(worst, Math.abs(anchorDistance(r, k) - 1))
    }
    // Measured 2.2e-16 — a world-anchored single body converges exactly.
    expect(worst).toBeLessThan(LINEAR_SLOP)
    expect(worst).toBeLessThan(1e-9)
  })

  it('holds a two-link chain of dynamic bodies inside the linear slop', () => {
    const r = rig(GRAVITY)
    body(r, { shape: { kind: 'box', width: 0.4, height: 0.4 }, position: { x: 0, y: 0 }, id: 'hub', static: true })
    body(r, bob(0.8, 0, 'm1'))
    body(r, bob(1.6, 0, 'm2'))
    const k1 = joint(r, { kind: 'distance', a: 'm1', b: 'hub' })
    const k2 = joint(r, { kind: 'distance', a: 'm2', b: 'm1' })

    let worst = 0
    for (let i = 0; i < 600; i++) {
      step(r)
      worst = Math.max(worst,
        Math.abs(anchorDistance(r, k1) - 0.8), Math.abs(anchorDistance(r, k2) - 0.8))
    }
    // Measured 8.4e-4: the coupled pair is the harder case, still inside the slop.
    expect(worst).toBeLessThan(LINEAR_SLOP)
  })

  it('matches the analytic pendulum period 2*PI*sqrt(L/g) to within 0.02%', () => {
    // `04-pendulum`: a 1 m joint from a world anchor, released at a small angle. The anchor is
    // the bob's own centre of mass, so the joint applies no torque and this is a point-mass
    // pendulum — exactly the body the analytic formula describes.
    const L = 1
    const theta0 = 0.05
    const r = rig(GRAVITY)
    body(r, bob(L * Math.sin(theta0), -L * Math.cos(theta0)))
    joint(r, { kind: 'distance', a: 'bob', b: null, anchorB: { x: 0, y: 0 } })

    const xs: number[] = []
    for (let i = 0; i < 600; i++) {
      step(r)
      xs.push(r.s.cx[0])
    }
    const measured = periodFromCrossings(xs)
    const analytic = 2 * Math.PI * Math.sqrt(L / 9.81)
    // Measured 2.0061531 s against the analytic 2.0060667 s: 0.0043% high. The bound used to be
    // 1%, 200x the real error, which cannot detect a regression (D015). 0.02% is 4.6x the
    // measured error — enough headroom for a retune of the iteration counts — and it is below
    // every regression measured against this configuration: deleting the rigid position pass
    // gives 0.032%, integrating positions at 0.999h gives 0.054%, and a rest length 0.1% short
    // gives -0.046%. All three pass at the 0.1% the defect asked for, so the bound is 0.02%.
    expect(Math.abs(measured - analytic) / analytic).toBeLessThan(0.0002)
  })

  it('neither gains nor loses pendulum amplitude over 10 s', () => {
    const r = rig(GRAVITY)
    body(r, bob(Math.sin(0.05), -Math.cos(0.05)))
    joint(r, { kind: 'distance', a: 'bob', b: null, anchorB: { x: 0, y: 0 } })
    const xs: number[] = []
    for (let i = 0; i < 600; i++) {
      step(r)
      xs.push(r.s.cx[0])
    }
    const first = Math.max(...xs.slice(0, 120))
    const last = Math.max(...xs.slice(480))
    // Measured 0.049987 -> 0.049965, i.e. -0.04% over 10 s. A Baumgarte velocity bias here
    // would pump amplitude up instead.
    expect(Math.abs(last - first) / first).toBeLessThan(0.01)
  })

  it('never produces NaN for a zero-length constraint', () => {
    const r = rig(GRAVITY)
    body(r, bob(0, 0, 'z'))
    const k = joint(r, { kind: 'distance', a: 'z', b: null })
    expect(r.js.length[k]).toBe(0)
    for (let i = 0; i < 120; i++) step(r)
    expect(Number.isFinite(r.s.cx[0] + r.s.cy[0] + r.s.vx[0] + r.s.vy[0] + r.s.w[0])).toBe(true)
    expect(anchorDistance(r, k)).toBeLessThan(1e-12)
  })

  it('uses zero inverse mass for both infinite-mass ends rather than Infinity arithmetic', () => {
    const r = rig(GRAVITY)
    body(r, { ...bob(1, 0, 'wall'), static: true })
    const k = joint(r, { kind: 'distance', a: 'wall', b: null, anchorB: { x: 0, y: 0 }, length: 0.5 })
    for (let i = 0; i < 60; i++) step(r)
    expect(r.s.cx[0]).toBe(1)
    expect(r.s.cy[0]).toBe(0)
    expect(r.s.vx[0]).toBe(0)
    expect(r.js.axialMass[k]).toBe(0)
    expect(r.js.jAxial[k]).toBe(0)
  })
})

describe('soft distance joint', () => {
  const spring = (hz: number, damping: number) => {
    const r = rig(NO_GRAVITY)
    body(r, bob(1.2, 0, 'm'))
    const k = joint(r, {
      kind: 'distance', a: 'm', b: null, anchorB: { x: 0, y: 0 },
      length: 1, stiffness: hz, damping,
    })
    return { r, k }
  }

  it('is a separate code path: the Soft flag is set and the position pass leaves it alone', () => {
    const { r, k } = spring(2, 0)
    expect(r.js.flags[k] & JointFlag.Soft).toBe(JointFlag.Soft)
    // A rigid joint would be projected back to its rest length by one position iteration.
    const before = anchorDistance(r, k)
    const residual = solveJointPositions(r.js, r.s, r.list, 0, 1)
    expect(anchorDistance(r, k)).toBe(before)
    expect(residual).toBe(0)
  })

  it('oscillates at approximately the stated Hz', () => {
    const { r, k } = spring(1, 0)
    const errors: number[] = []
    for (let i = 0; i < 1200; i++) {
      step(r)
      errors.push(anchorDistance(r, k) - 1)
    }
    const measured = periodFromCrossings(errors)
    // Measured 1.00365 s for a 1 Hz spring: 0.4% long. The discrete soft constraint's effective
    // frequency is atan(h*omega)/h, which is below omega, so the period is always slightly long;
    // at 2 Hz it is 1.4% and at 4 Hz 5.7%. Hence the 2% bound at 1 Hz.
    expect(Math.abs(measured - 1)).toBeLessThan(0.02)
  })

  it('decays, and decays faster with a higher damping ratio', () => {
    const amp = (damping: number): number => {
      const { r, k } = spring(2, damping)
      const errors: number[] = []
      for (let i = 0; i < 300; i++) {
        step(r)
        errors.push(Math.abs(anchorDistance(r, k) - 1))
      }
      return Math.max(...errors.slice(120, 240))     // amplitude between t = 2 s and t = 4 s
    }
    const a0 = amp(0)
    const a02 = amp(0.2)
    const a05 = amp(0.5)
    // Measured: 2.3e-3 (zeta 0, the scheme's own numerical damping), 8.5e-5, 2.6e-7.
    expect(a0).toBeLessThan(0.2)
    expect(a02).toBeLessThan(a0)
    expect(a05).toBeLessThan(a02)
  })

  it('treats damping 1 as critical: no overshoot past the rest length', () => {
    const { r, k } = spring(2, 1)
    let minError = Number.POSITIVE_INFINITY
    for (let i = 0; i < 300; i++) {
      step(r)
      minError = Math.min(minError, anchorDistance(r, k) - 1)
    }
    // Started 0.2 m long. Measured minimum error 4.4e-16: it approaches the rest length and
    // stops. At damping 0.5 the same run undershoots by 2.3e-2 and crosses zero 15 times.
    expect(minError).toBeGreaterThan(-1e-9)
    expect(anchorDistance(r, k) - 1).toBeLessThan(1e-6)
  })

  it('sags under gravity instead of holding its rest length', () => {
    const r = rig(GRAVITY)
    body(r, bob(0, -1, 'm'))
    const k = joint(r, { kind: 'distance', a: 'm', b: null, anchorB: { x: 0, y: 0 }, stiffness: 1, damping: 1 })
    for (let i = 0; i < 600; i++) step(r)
    const sag = anchorDistance(r, k) - 1
    // A soft joint at rest stretches by g / omega^2 = 9.81 / (2*PI)^2 = 0.2485 m.
    expect(sag).toBeCloseTo(9.81 / (2 * Math.PI) ** 2, 2)
  })
})

describe('warm starting', () => {
  it('accumulates an impulse across sub-steps and keeps it as serialisable state', () => {
    const r = rig(GRAVITY)
    body(r, bob(0, -1, 'm'))
    const k = joint(r, { kind: 'distance', a: 'm', b: null, anchorB: { x: 0, y: 0 } })
    for (let i = 0; i < 120; i++) step(r)
    // A 1 kg*m^-2 disc of radius 0.1 hanging still: the joint carries m*g*h per sub-step. The
    // impulse is applied as `+J*u` to B and `-J*u` to A with `u` pointing A -> B, so holding a
    // bob up against a world anchor above it is a *negative* jAxial.
    const expected = -r.s.mass[0] * 9.81 * H
    expect(r.js.jAxial[k]).toBeCloseTo(expected, 6)
  })

  it('reproduces a run bit-identically from the same initial state', () => {
    const run = (): number[] => {
      const r = rig(GRAVITY)
      body(r, bob(Math.sin(0.4), -Math.cos(0.4), 'm'))
      body(r, bob(Math.sin(0.4) * 2, -Math.cos(0.4) * 2, 'm2'))
      joint(r, { kind: 'distance', a: 'm', b: null, anchorB: { x: 0, y: 0 } })
      joint(r, { kind: 'distance', a: 'm2', b: 'm' })
      for (let i = 0; i < 300; i++) step(r)
      return [r.s.cx[0], r.s.cy[0], r.s.cx[1], r.s.cy[1], r.js.jAxial[0], r.js.jAxial[1]]
    }
    const a = run()
    const b = run()
    for (let i = 0; i < a.length; i++) expect(Object.is(a[i], b[i])).toBe(true)
  })
})
