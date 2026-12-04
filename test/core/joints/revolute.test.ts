/**
 * The revolute joint: the point constraint, the motor (including its torque cap) and the angle
 * limits in both directions. The sign convention — `motorSpeed` and `limits` describe A
 * relative to B, counter-clockwise positive — is asserted explicitly, because a sign error here
 * is invisible until a motor runs backwards in a scene.
 */
import { describe, expect, it } from 'vitest'
import {
  GRAVITY, H, LINEAR_SLOP, NO_GRAVITY, anchorDistance, body, joint, relativeAngle, rig, step,
} from './harness'

/** A 2 m x 0.2 m arm whose left end sits at the origin, so gravity torques it about a hinge there. */
const arm = (id = 'arm') =>
  ({ shape: { kind: 'box' as const, width: 2, height: 0.2 }, position: { x: 1, y: 0 }, id })

describe('revolute point constraint', () => {
  it('keeps the two anchors coincident, hinged to the world, under gravity', () => {
    const r = rig(GRAVITY)
    body(r, arm())
    const k = joint(r, { kind: 'revolute', a: 'arm', b: null, anchor: { x: 0, y: 0 } })
    let worst = 0
    for (let i = 0; i < 600; i++) {
      step(r)
      worst = Math.max(worst, anchorDistance(r, k))
    }
    // Measured 2.8e-17. The arm swings freely about the hinge; the hinge does not drift.
    expect(worst).toBeLessThan(LINEAR_SLOP)
    expect(worst).toBeLessThan(1e-9)
  })

  it('keeps the anchors coincident between two dynamic bodies', () => {
    const r = rig(GRAVITY)
    body(r, { shape: { kind: 'box', width: 1, height: 0.2 }, position: { x: 0, y: 0 }, id: 'root', static: true })
    body(r, { shape: { kind: 'box', width: 1, height: 0.2 }, position: { x: 1, y: 0 }, id: 'link' })
    const k = joint(r, { kind: 'revolute', a: 'link', b: 'root', anchor: { x: 0.5, y: 0 } })
    let worst = 0
    for (let i = 0; i < 600; i++) {
      step(r)
      worst = Math.max(worst, anchorDistance(r, k))
    }
    // Measured 1.6e-16.
    expect(worst).toBeLessThan(LINEAR_SLOP)
    expect(worst).toBeLessThan(1e-9)
  })

  it('produces no NaN when both ends have infinite mass', () => {
    const r = rig(GRAVITY)
    body(r, { ...arm('wall'), static: true })
    const k = joint(r, { kind: 'revolute', a: 'wall', b: null, anchor: { x: 0, y: 0 }, motorSpeed: 3, maxMotorTorque: 10 })
    for (let i = 0; i < 60; i++) step(r)
    expect(r.s.w[0]).toBe(0)
    expect(r.s.angle[0]).toBe(0)
    expect(r.js.axialMass[k]).toBe(0)
    expect(r.js.k11[k]).toBe(0)
    expect(Number.isFinite(r.js.jAxial[k] + r.js.jPointY[k] + r.js.jMotor[k])).toBe(true)
  })
})

describe('revolute motor', () => {
  it('hits the target speed exactly in one sub-step when hinged at the centre of mass', () => {
    // Anchored at the COM the point constraint applies no torque, so the motor equation is
    // isolated: one iteration must produce exactly the target speed.
    const r = rig(NO_GRAVITY)
    body(r, { shape: { kind: 'box', width: 2, height: 0.2 }, position: { x: 0, y: 0 }, id: 'arm' })
    joint(r, { kind: 'revolute', a: 'arm', b: null, anchor: { x: 0, y: 0 }, motorSpeed: 2, maxMotorTorque: 50 })
    step(r)
    // Positive motorSpeed spins A counter-clockwise, so the angle must increase.
    expect(r.s.w[0]).toBe(2)
    expect(r.s.angle[0]).toBe(2 * H)
  })

  it('reaches the target speed within 0.15 s when hinged off-centre', () => {
    const r = rig(NO_GRAVITY)
    body(r, arm())
    joint(r, { kind: 'revolute', a: 'arm', b: null, anchor: { x: 0, y: 0 }, motorSpeed: 2, maxMotorTorque: 50 })
    for (let i = 0; i < 9; i++) step(r)
    // Hinged at the end, motor and point constraint are coupled, so 8 Gauss-Seidel iterations
    // leave a residual: measured w = 2.000249 at 0.15 s, settling at 2.0002416 (0.012% high).
    expect(Math.abs(r.s.w[0] - 2)).toBeLessThan(0.002)
    expect(r.s.angle[0]).toBeGreaterThan(0)
    for (let i = 0; i < 120; i++) step(r)
    expect(Math.abs(r.s.w[0] - 2)).toBeLessThan(0.002)
    expect(r.s.angle[0] / (2 * 129 * H)).toBeCloseTo(1, 2)
  })

  it('runs clockwise for a negative target speed', () => {
    const r = rig(NO_GRAVITY)
    body(r, arm())
    joint(r, { kind: 'revolute', a: 'arm', b: null, anchor: { x: 0, y: 0 }, motorSpeed: -2, maxMotorTorque: 50 })
    for (let i = 0; i < 60; i++) step(r)
    expect(Math.abs(r.s.w[0] + 2)).toBeLessThan(0.002)
    expect(r.s.angle[0]).toBeLessThan(0)
  })

  it('reaches the target speed within 1 s while lifting the arm against gravity', () => {
    const r = rig(GRAVITY)
    body(r, arm())
    joint(r, { kind: 'revolute', a: 'arm', b: null, anchor: { x: 0, y: 0 }, motorSpeed: 1, maxMotorTorque: 500 })
    for (let i = 0; i < 60; i++) step(r)
    // Measured w = 1.0000302 after 1 s, angle 0.99966 rad: the motor wins against the load.
    expect(Math.abs(r.s.w[0] - 1)).toBeLessThan(0.01)
    expect(r.s.angle[0]).toBeGreaterThan(0.9)
  })

  it('respects maxMotorTorque: the cap binds and the arm loses to gravity', () => {
    const r = rig(GRAVITY)
    body(r, arm())
    const k = joint(r, { kind: 'revolute', a: 'arm', b: null, anchor: { x: 0, y: 0 }, motorSpeed: 1, maxMotorTorque: 0.5 })
    let worstImpulse = 0
    for (let i = 0; i < 300; i++) {
      step(r)
      worstImpulse = Math.max(worstImpulse, Math.abs(r.js.jMotor[k]))
    }
    // |jMotor| <= maxMotorTorque * h every sub-step, exactly: measured 0.0083333 == 0.5/60.
    expect(worstImpulse).toBeLessThanOrEqual(0.5 * H + 1e-15)
    expect(worstImpulse).toBeCloseTo(0.5 * H, 15)
    // 0.5 N*m cannot hold a 0.4 kg arm with a 1 m lever (~3.9 N*m), so it falls instead of
    // reaching the 1 rad/s target. Measured angle -1.06 rad, w 0.23 rad/s.
    expect(r.s.angle[0]).toBeLessThan(-0.5)
    expect(r.s.w[0]).not.toBeCloseTo(1, 1)
  })

  it('contributes exactly zero impulse when maxMotorTorque is 0', () => {
    const run = (motor: boolean): number[] => {
      const r = rig(GRAVITY)
      body(r, arm())
      const k = joint(r, {
        kind: 'revolute', a: 'arm', b: null, anchor: { x: 0, y: 0 },
        motorSpeed: motor ? 10 : 0,
      })
      for (let i = 0; i < 120; i++) step(r)
      return [r.s.angle[0], r.s.w[0], r.js.jMotor[k]]
    }
    const withMotorSpeed = run(true)
    const without = run(false)
    expect(withMotorSpeed[2]).toBe(0)
    // A motorSpeed with no maxMotorTorque is a motor that is off (§2 / joints.md), so the two
    // runs must be bit-identical.
    expect(Object.is(withMotorSpeed[0], without[0])).toBe(true)
    expect(Object.is(withMotorSpeed[1], without[1])).toBe(true)
  })
})

describe('revolute limits', () => {
  const limited = (gravityY: number) => {
    const r = rig({ x: 0, y: gravityY })
    body(r, arm())
    const k = joint(r, {
      kind: 'revolute', a: 'arm', b: null, anchor: { x: 0, y: 0 }, limits: [-0.25, 0.25],
    })
    let worstViolation = 0
    for (let i = 0; i < 400; i++) {
      step(r)
      const rel = relativeAngle(r, k)
      worstViolation = Math.max(worstViolation, rel - 0.25, -0.25 - rel)
    }
    return { r, k, worstViolation, rel: relativeAngle(r, k) }
  }

  it('holds the lower limit under a load pushing down', () => {
    const { r, k, worstViolation, rel } = limited(-9.81)
    // Measured violation 1.08e-3 rad, well inside the 0.01 rad the contract allows.
    expect(worstViolation).toBeLessThan(0.01)
    expect(rel).toBeCloseTo(-0.25, 3)
    expect(r.js.jLower[k]).toBeGreaterThan(0)       // one-sided: the lower limit only pushes up
    expect(r.js.jUpper[k]).toBe(0)
  })

  it('holds the upper limit under a load pushing up', () => {
    const { r, k, worstViolation, rel } = limited(9.81)
    expect(worstViolation).toBeLessThan(0.01)
    expect(rel).toBeCloseTo(0.25, 3)
    expect(r.js.jUpper[k]).toBeLessThan(0)          // stored negative, per joints.md
    expect(r.js.jLower[k]).toBe(0)
  })

  /**
   * The same arm under 10 g. One g is not enough load to separate the two halves of the limit
   * from each other (D016): with the position pass's angular correction deleted the velocity
   * limit alone still holds -0.25 to within 2.2e-4 rad, which passes both assertions above.
   * At 10 g the steady-state error the velocity solve leaves behind is 2.2e-3 rad, an order
   * above the 2.2e-4 the full solve leaves, so the clamp is tested rather than merely exercised.
   *
   * The bounds are the measured numbers plus headroom, not contract limits: worst violation
   * 2.233e-3 rad transient and a resting angle exact to 1e-6. At 100 g the shipped solve itself
   * exceeds 1e-2 rad (measured 1.44e-2), which is a fixed-iteration-count limitation and the
   * same class as D014 — do not raise the load here expecting it to hold.
   */
  it('holds the lower limit under ten times gravity', () => {
    const { r, k, worstViolation, rel } = limited(-98.1)
    expect(worstViolation).toBeLessThan(3e-3)
    expect(rel).toBeCloseTo(-0.25, 3)
    expect(r.js.jLower[k]).toBeGreaterThan(0)
  })

  it('leaves the joint free between the limits', () => {
    const r = rig(GRAVITY)
    body(r, arm())
    const k = joint(r, {
      kind: 'revolute', a: 'arm', b: null, anchor: { x: 0, y: 0 }, limits: [-1.2, 1.2],
    })
    for (let i = 0; i < 20; i++) step(r)
    // A third of a second of free fall about the hinge: nowhere near the limit, so no impulse.
    expect(relativeAngle(r, k)).toBeLessThan(-0.05)
    expect(relativeAngle(r, k)).toBeGreaterThan(-1.2)
    expect(r.js.jLower[k]).toBe(0)
    expect(r.js.jUpper[k]).toBe(0)
  })

  it('holds a motor driving straight into a limit', () => {
    const r = rig(NO_GRAVITY)
    body(r, arm())
    const k = joint(r, {
      kind: 'revolute', a: 'arm', b: null, anchor: { x: 0, y: 0 },
      motorSpeed: 3, maxMotorTorque: 100, limits: [-0.5, 0.5],
    })
    let worstViolation = 0
    for (let i = 0; i < 300; i++) {
      step(r)
      worstViolation = Math.max(worstViolation, relativeAngle(r, k) - 0.5)
    }
    expect(worstViolation).toBeLessThan(0.01)
    expect(relativeAngle(r, k)).toBeCloseTo(0.5, 2)
    expect(r.js.jUpper[k]).toBeLessThan(0)
    expect(anchorDistance(r, k)).toBeLessThan(LINEAR_SLOP)
  })

  it('measures the limits against the creation pose, not the world frame', () => {
    const r = rig(GRAVITY)
    // The arm starts rotated 1 rad; limits of +/-0.25 are relative to *that*.
    body(r, { shape: { kind: 'box', width: 2, height: 0.2 }, position: { x: 1, y: 0 }, angle: 1, id: 'arm' })
    const k = joint(r, {
      kind: 'revolute', a: 'arm', b: null, anchor: { x: 0, y: 0 }, limits: [-0.25, 0.25],
    })
    for (let i = 0; i < 400; i++) step(r)
    expect(r.js.refAngle[k]).toBe(1)
    expect(r.s.angle[0]).toBeCloseTo(1 - 0.25, 2)
    expect(relativeAngle(r, k)).toBeCloseTo(-0.25, 2)
  })
})
