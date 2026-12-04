/**
 * ORACLE: §4 MUST "distance joint: both rigid and soft (stiffness/damping) behaviour", and §4
 * SHOULD "revolute joint with motor and angle limits".
 *
 * The property for the distance joint is that rigid and soft **behave differently and both
 * converge** — not that both exist. A soft joint whose `stiffness` was ignored is a rigid joint
 * and passes every test written only against the rigid one; a rigid joint implemented as a very
 * stiff spring passes every test written only against the soft one.
 *
 * Tolerances, measured on the shipped tree over 900 sub-steps of a pendulum released at 0.3 rad:
 *
 *  - **rigid**: the length band is `[1.0, 1.0]` and the worst deviation from the rest length is
 *    **2.22e-16 m** — one ULP. Bound **1e-12 m**, about 4500x the measurement, chosen so an
 *    iteration-count retune cannot trip it while any real drift fails: D014 records rigid chains
 *    violating `linearSlop` at six links, which is 2e13 times this bound. `factory/state/TRAPS.md`
 *    is explicit that if you see joint drift the fix is more position iterations and never a
 *    velocity bias (ADR-002), so this is the number that must stay small.
 *  - **soft**: at 2 Hz the length deviates by **0.105 m** (damping 0) and **0.067 m** (damping 1),
 *    and it sags to a steady 1.063 m rather than holding 1.0. Asserted as "at least 1000x the
 *    rigid deviation", which is a ratio rather than an absolute and so survives a stiffness
 *    retune; the measured ratio is 4.7e14.
 *  - **convergence**: both reach a steady state. The soft joint's late-window length band (sub-
 *    steps 1200-1800) is **0.0104 m** wide at damping 0, narrowing to **0.0057 m** at damping 1 —
 *    the damping monotonicity is the assertion, because `factory/state/TRAPS.md` records that the
 *    soft constraint damps even at `damping: 0` and so "ringing forever" is not available as a
 *    contrast.
 */
import { describe, expect, it } from 'vitest'
import { box, circle, createWorld, steps } from './harness'
import type { World } from './harness'

/** A bob on a 1 m joint from the world anchor at the origin, released at `angle` radians. */
function pendulum(angle: number, soft?: { stiffness: number; damping: number }) {
  const px = Math.sin(angle), py = -Math.cos(angle)
  const w = createWorld()
  w.addBody(circle('bob', px, py, 0.05, { restitution: 0, friction: 0 }))
  // `length` is omitted on purpose: it defaults to the *current* anchor distance
  // (`factory/state/TRAPS.md`), which is exactly 1 here, so the bob starts at rest length and
  // there is no startup transient to confuse the length measurements.
  w.addJoint({
    kind: 'distance', a: 'bob', b: null,
    anchorA: { x: px, y: py }, anchorB: { x: 0, y: 0 }, ...(soft ?? {}),
  })
  return w
}

/** Length statistics of the pendulum's joint over a window of sub-steps. */
function lengths(w: World, n: number, from = 0) {
  let lo = Infinity, hi = -Infinity, worst = 0
  for (let k = 1; k <= n; k++) {
    w.step()
    if (k <= from) continue
    const b = w.getBody('bob')!
    const L = Math.hypot(b.position.x, b.position.y)
    lo = Math.min(lo, L); hi = Math.max(hi, L)
    worst = Math.max(worst, Math.abs(L - 1))
  }
  return { lo, hi, worst, band: hi - lo }
}

describe('ORACLE §4: a rigid distance joint holds its length', () => {
  it('deviates by less than 1e-12 m over 900 sub-steps', () => {
    const w = pendulum(0.3)
    const m = lengths(w, 900)
    expect(m.worst).toBeLessThan(1e-12)          // measured 2.22e-16, one ULP
    // It is swinging, not frozen — otherwise holding the length is trivial.
    const b = w.getBody('bob')!
    expect(Math.abs(b.position.x)).toBeGreaterThan(0.01)
    expect(Math.hypot(b.velocity.x, b.velocity.y)).toBeGreaterThan(0.05)
  })

  it('holds its length under a 10x gravity load and a heavy bob', () => {
    // The rigid solve's convergence depends on the constraint force it has to produce, so a
    // configuration that loads it ten times harder is where an under-iterated position pass
    // starts to stretch. Measured 2.22e-16 m, still one ULP; bound 1e-9, loose on purpose
    // because the point is that the load does not matter, not how exact it is.
    const w = createWorld({ gravity: { x: 0, y: -98.1 } })
    w.addBody(circle('bob', 1, 0, 0.3, { density: 50, restitution: 0, friction: 0 }))
    w.addJoint({ kind: 'distance', a: 'bob', b: null, anchorA: { x: 1, y: 0 }, anchorB: { x: 0, y: 0 } })
    let worst = 0
    for (let k = 0; k < 600; k++) {
      w.step()
      const b = w.getBody('bob')!
      worst = Math.max(worst, Math.abs(Math.hypot(b.position.x, b.position.y) - 1))
    }
    expect(worst).toBeLessThan(1e-9)
  })

  it('a body-to-body rigid joint keeps two bodies at a fixed separation', () => {
    // `b: null` means the world, which is the case above. A joint between two *dynamic* bodies is
    // the other half, and it is where the two-sided impulse application (equal and opposite,
    // weighted by inverse mass) can be wrong in a way the world-anchored case cannot show.
    const w = createWorld({ gravity: { x: 0, y: 0 } })
    w.addBody(circle('a', -0.5, 0, 0.2, { velocity: { x: 0, y: 1 }, restitution: 0, friction: 0 }))
    w.addBody(circle('b', 0.5, 0, 0.2, { density: 4, restitution: 0, friction: 0 }))
    w.addJoint({ kind: 'distance', a: 'a', b: 'b' })
    let worst = 0
    let momentum = 0
    const ma = w.getBody('a')!.mass, mb = w.getBody('b')!.mass
    const p0 = ma * 1
    for (let k = 0; k < 600; k++) {
      w.step()
      const a = w.getBody('a')!, b = w.getBody('b')!
      worst = Math.max(worst, Math.abs(
        Math.hypot(a.position.x - b.position.x, a.position.y - b.position.y) - 1))
      momentum = Math.max(momentum,
        Math.abs(ma * a.velocity.y + mb * b.velocity.y - p0))
    }
    expect(worst).toBeLessThan(1e-12)
    // A joint applies internal forces only, so the pair's momentum is conserved. Measured drift
    // 2.78e-16 against a 0.126 kg m/s initial momentum — 2.2e-15 relative; bound 1e-12 relative,
    // for the same reason as `conservation.test.ts`.
    expect(momentum).toBeLessThan(1e-12 * Math.abs(p0))
  })
})

describe('ORACLE §4: a soft distance joint behaves differently and still converges', () => {
  it('stretches at least 1000x more than the rigid one at the same configuration', () => {
    const rigid = lengths(pendulum(0.3), 900)
    const soft = lengths(pendulum(0.3, { stiffness: 2, damping: 0 }), 900)
    // Measured 0.105 m against 2.22e-16 m — a ratio of 4.7e14. The assertion is a *ratio*, so a
    // stiffness retune moves both sides and the test still means "soft is not rigid".
    expect(soft.worst / rigid.worst).toBeGreaterThan(1000)
    expect(soft.worst).toBeGreaterThan(0.01)
    // And it sags: a 2 Hz spring under gravity settles longer than its rest length, which a rigid
    // joint never does. Measured steady length 1.063 m.
    expect(soft.hi).toBeGreaterThan(1.02)
  })

  it('converges to a steady band, and more damping makes the band narrower', () => {
    // "Both converge" is the half of the requirement an unstable soft solve fails. Measured
    // late-window (sub-steps 1200-1800) length bands: 0.01042 m at damping 0, 0.00861 at 0.3,
    // 0.00568 at 1. Monotone, which is what the damping ratio is supposed to do.
    //
    // `factory/state/TRAPS.md`: the soft constraint damps even at `damping: 0` — the per-step
    // decay is `(1 + 2 z h w + (h w)^2)^-1/2`, which is below 1 at `z = 0` — so the contrast is
    // *narrower band*, not "undamped rings forever". An oracle expecting a growing or constant
    // amplitude at damping 0 would be red for a reason that is not a defect.
    const bands = [0, 0.3, 1].map(d =>
      lengths(pendulum(0.3, { stiffness: 2, damping: d }), 1800, 1200).band)
    expect(bands[0]).toBeLessThan(0.05)                 // converged, not diverging
    expect(bands[0]).toBeGreaterThan(bands[1])
    expect(bands[1]).toBeGreaterThan(bands[2])
    expect(bands[2]).toBeLessThan(bands[0] * 0.8)       // measured ratio 0.55
  })

  it('a stiffer spring stretches less', () => {
    // The other axis of the soft constraint, and the one a solver that read `damping` as
    // `stiffness` would get backwards. Measured worst length deviation at damping 0.5:
    // 0.0696 m at 2 Hz, 0.0112 m at 5 Hz, 0.00294 m at 10 Hz — a factor of 6 and then 3.8.
    const worst = [2, 5, 10].map(hz =>
      lengths(pendulum(0.3, { stiffness: hz, damping: 0.5 }), 900).worst)
    expect(worst[0]).toBeGreaterThan(worst[1] * 2)
    expect(worst[1]).toBeGreaterThan(worst[2] * 2)
  })
})

describe('ORACLE §4 SHOULD: a revolute motor reaches speed and its limits hold', () => {
  /** A free-spinning arm pinned at the origin. */
  function arm(joint: Record<string, unknown>) {
    const w = createWorld({ gravity: { x: 0, y: 0 } })
    w.addBody(box('arm', 0, 0, 2, 0.2, { restitution: 0, friction: 0 }))
    w.addJoint({ kind: 'revolute', a: 'arm', b: null, anchor: { x: 0, y: 0 }, ...joint } as never)
    return w
  }

  it('reaches the commanded speed exactly, and keeps it', () => {
    // Measured `angularVelocity === 3` after 120 sub-steps, to the bit: with no load there is
    // nothing for the motor to fight, so the constraint drives the error to zero. Asserted to
    // 1e-12 rather than exactly, because a torque-limit retune would make it approximate.
    const w = arm({ motorSpeed: 3, maxMotorTorque: 50 })
    steps(w, 120)
    expect(Math.abs(w.getBody('arm')!.angularVelocity - 3)).toBeLessThan(1e-12)
    steps(w, 480)
    expect(Math.abs(w.getBody('arm')!.angularVelocity - 3)).toBeLessThan(1e-12)
    // It really turned: 600 sub-steps at 3 rad/s is 30 rad.
    expect(w.getBody('arm')!.angle).toBeGreaterThan(29)
  })

  it('does nothing without a maxMotorTorque, which is a §2 trap and not a bug', () => {
    // `joints.md` says `maxMotorTorque: 0` means off and §2 supplies no default, so
    // `{ motorSpeed: 5 }` alone is a motor that does nothing — bit-identically to no motor at all
    // (`factory/state/TRAPS.md`). Pinned here so that a scene author hitting it finds a test
    // saying it is intended rather than concluding motors are broken.
    const withSpeed = arm({ motorSpeed: 5 })
    const without = arm({})
    steps(withSpeed, 120); steps(without, 120)
    expect(withSpeed.getBody('arm')!.angularVelocity)
      .toBe(without.getBody('arm')!.angularVelocity)
    expect(withSpeed.getBody('arm')!.angle).toBe(0)
  })

  it('holds the upper limit against a motor driving into it', () => {
    // Measured: the angle range over 600 sub-steps is [0.05, 0.800000] and the final
    // `angularVelocity` is exactly 0 — the limit stops the motor dead rather than letting it
    // creep or bounce.
    const w = arm({ motorSpeed: 3, maxMotorTorque: 50, limits: [-0.2, 0.8] })
    let hi = -Infinity, lo = Infinity
    for (let k = 0; k < 600; k++) {
      w.step()
      const a = w.getBody('arm')!.angle
      hi = Math.max(hi, a); lo = Math.min(lo, a)
    }
    // 1e-9 of overshoot allowance: the limit is a velocity constraint plus a position pass, so
    // the angle can sit a hair past the stop for one sub-step. Measured overshoot 0.
    expect(hi).toBeLessThan(0.8 + 1e-9)
    expect(lo).toBeGreaterThan(-0.2 - 1e-9)
    expect(Math.abs(w.getBody('arm')!.angularVelocity)).toBeLessThan(1e-9)
    // And it actually reached the stop, so the bound is not satisfied by an arm that never moved.
    expect(hi).toBeGreaterThan(0.79)
  })

  it('holds the lower limit against gravity pulling into it', () => {
    // The mirror case with a real load: no motor, gravity on, and the arm falling onto its lower
    // stop. This is where a limit implemented as a one-sided constraint passes the motor test
    // above and fails.
    const w = createWorld()
    w.addBody(box('arm', 1, 0, 2, 0.2, { restitution: 0, friction: 0 }))
    w.addJoint({
      kind: 'revolute', a: 'arm', b: null, anchor: { x: 0, y: 0 },
      limits: [-0.5, 0.5], motorSpeed: 0, maxMotorTorque: 0,
    })
    let lo = Infinity
    for (let k = 0; k < 900; k++) {
      w.step()
      lo = Math.min(lo, w.getBody('arm')!.angle)
    }
    // Measured overshoot 3.06e-6 rad on the sub-step the falling arm hits the stop — 1.8e-4
    // degrees, invisible and inside `SOLVER.maxAngularCorrection`. Bound 1e-4 rad, 33x it: tight
    // enough that a limit implemented as a one-sided constraint (which lets the arm swing to
    // -1.57) fails by four orders, loose enough to survive a retune of the limit's bias.
    expect(lo).toBeGreaterThan(-0.5 - 1e-4)
    // It fell to the stop rather than hanging in the air.
    expect(lo).toBeLessThan(-0.49)
    // And the anchor held: the pin is still at the origin, so the arm's centre is one metre out.
    const b = w.getBody('arm')!
    expect(Math.hypot(b.position.x, b.position.y)).toBeCloseTo(1, 6)
  })
})
