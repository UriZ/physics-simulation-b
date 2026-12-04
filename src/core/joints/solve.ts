/**
 * Joint constraint solving: prepare, warm start, velocity iterations, position iterations.
 * Called from inside the solver's iteration loop (`factory/contracts/solver.md`); this module
 * holds the equations and nothing else.
 *
 * Three things in here are load-bearing and easy to get wrong:
 *
 *  - **Rigid and soft are different code paths.** A rigid distance joint drives the *velocity*
 *    error to zero with no bias at all and has its remaining *position* error removed by
 *    `solveJointPositions` — the pseudo-position pass of ADR-002, which adds no energy, which is
 *    why a 1 m pendulum comes out at `2*PI*sqrt(L/g)` rather than slowly gaining amplitude. A
 *    soft joint instead uses the Hz/damping-ratio conversion from `factory/contracts/joints.md`
 *    at the velocity level and is deliberately **skipped** by the position pass: a soft joint
 *    that gets its error projected away every step is a rigid joint with extra steps.
 *  - **Only `invMass`/`invInertia` appear below.** `mass` is `Infinity` for a static body and
 *    for the `b === -1` world end there is no row at all, so every impulse application is
 *    guarded by `b >= 0` and the static case falls out of a zero inverse mass by construction.
 *  - **Lever arms are captured at prepare time** (`rax..rby`), like contact points are, and are
 *    recomputed from the current transforms inside the position pass — where the transforms are
 *    exactly what is being changed.
 */
import type { BodyStore } from '../bodies/store'
import { SOLVER } from '../solver/tuning'
import type { JointStore } from './store'
import { JointFlag, JointKind } from './store'

// The position-pass correction limits. These used to be two local copies, because
// `src/core/solver/tuning.ts` did not exist when this module was written (T005 handoff
// `## Requests`); they now read the one owner of every solver number (ADR-002), so retuning one
// side cannot leave the other behind.
const MAX_LINEAR_CORRECTION = SOLVER.maxLinearCorrection     // metres per position iteration
const MAX_ANGULAR_CORRECTION = SOLVER.maxAngularCorrection   // radians per position iteration

/** Below this the axis is not normalised at all: the stored axis is reused (no `0/0`). */
const MIN_AXIS_LENGTH = 1e-9

/** Applies `+(px,py)` to B at `rB` and `-(px,py)` to A at `rA`. `b < 0` is the world: skipped. */
function applyPointImpulse(s: BodyStore, a: number, b: number, px: number, py: number,
                           rax: number, ray: number, rbx: number, rby: number): void {
  const imA = s.invMass[a]
  s.vx[a] -= px * imA
  s.vy[a] -= py * imA
  s.w[a] -= s.invInertia[a] * (rax * py - ray * px)
  if (b >= 0) {
    const imB = s.invMass[b]
    s.vx[b] += px * imB
    s.vy[b] += py * imB
    s.w[b] += s.invInertia[b] * (rbx * py - rby * px)
  }
}

/** Applies `+t` of angular impulse to A and `-t` to B. Positive `t` spins A counter-clockwise. */
function applyAxialImpulse(s: BodyStore, a: number, b: number, t: number): void {
  s.w[a] += s.invInertia[a] * t
  if (b >= 0) s.w[b] -= s.invInertia[b] * t
}

/**
 * Per-sub-step setup for every joint in the store: world lever arms, effective masses, the
 * distance axis, the constraint error, and — for a soft joint — the Hz/damping conversion,
 * which `factory/contracts/joints.md` requires be computed exactly once, here, at the fixed `h`.
 */
export function prepareJoints(js: JointStore, s: BodyStore, h: number): void {
  for (let k = 0; k < js.count; k++) {
    const a = js.a[k], b = js.b[k]
    const imA = s.invMass[a], iIA = s.invInertia[a]

    const ca = Math.cos(s.angle[a]), sa = Math.sin(s.angle[a])
    const rax = ca * js.lax[k] - sa * js.lay[k]
    const ray = sa * js.lax[k] + ca * js.lay[k]
    js.rax[k] = rax
    js.ray[k] = ray
    const pax = s.cx[a] + rax, pay = s.cy[a] + ray

    let rbx = 0, rby = 0, pbx: number, pby: number, imB = 0, iIB = 0
    if (b >= 0) {
      const cb = Math.cos(s.angle[b]), sb = Math.sin(s.angle[b])
      rbx = cb * js.lbx[k] - sb * js.lby[k]
      rby = sb * js.lbx[k] + cb * js.lby[k]
      pbx = s.cx[b] + rbx
      pby = s.cy[b] + rby
      imB = s.invMass[b]
      iIB = s.invInertia[b]
    } else {
      // The world end: the stored pair is the fixed world point, and its inverse mass is 0.
      pbx = js.lbx[k]
      pby = js.lby[k]
    }
    js.rbx[k] = rbx
    js.rby[k] = rby

    if (js.kind[k] === JointKind.Distance) {
      const dx = pbx - pax, dy = pby - pay
      const len = Math.sqrt(dx * dx + dy * dy)
      // A zero-length constraint reuses last sub-step's axis rather than normalising (0,0).
      if (len > MIN_AXIS_LENGTH) {
        js.ux[k] = dx / len
        js.uy[k] = dy / len
      }
      const ux = js.ux[k], uy = js.uy[k]
      const crA = rax * uy - ray * ux
      const crB = rbx * uy - rby * ux
      const kk = imA + imB + iIA * crA * crA + iIB * crB * crB
      js.axialMass[k] = kk > 0 ? 1 / kk : 0
      js.bias[k] = len - js.length[k]

      if ((js.flags[k] & JointFlag.Soft) !== 0) {
        // Hz + damping ratio -> the three per-iteration coefficients (`joints.md`).
        const omega = 2 * Math.PI * js.stiffness[k]
        const a1 = 2 * js.damping[k] + h * omega
        const a2 = h * omega * a1
        const a3 = 1 / (1 + a2)
        js.softBias[k] = omega / a1
        js.softMass[k] = a2 * a3
        js.softImpulse[k] = a3
      } else {
        js.softBias[k] = 0
        js.softMass[k] = 1
        js.softImpulse[k] = 0
      }
      continue
    }

    // --- revolute ---------------------------------------------------------------------
    const kAng = iIA + iIB
    js.axialMass[k] = kAng > 0 ? 1 / kAng : 0
    // Relative angle of A with respect to B, CCW positive, measured from the creation pose.
    js.bias[k] = s.angle[a] - (b >= 0 ? s.angle[b] : 0) - js.refAngle[k]

    // The 2x2 point-constraint mass matrix, stored inverted. Nothing is normalised here, so
    // two coincident anchors are fine.
    const m11 = imA + imB + iIA * ray * ray + iIB * rby * rby
    const m12 = -iIA * rax * ray - iIB * rbx * rby
    const m22 = imA + imB + iIA * rax * rax + iIB * rbx * rbx
    const det = m11 * m22 - m12 * m12
    if (det > 0) {
      const inv = 1 / det
      js.k11[k] = m22 * inv
      js.k12[k] = -m12 * inv
      js.k22[k] = m11 * inv
    } else {
      // Two infinite-mass ends (or a world anchor on a static body): contribute nothing.
      js.k11[k] = 0
      js.k12[k] = 0
      js.k22[k] = 0
    }
  }
}

/**
 * Re-applies last sub-step's accumulated impulses, which is what makes a joint chain converge
 * in a handful of iterations instead of sagging. The accumulated values are part of the
 * serialised state (`JointRuntimeState`), so a scene reload continues from the same point.
 */
export function warmStartJoints(js: JointStore, s: BodyStore): void {
  for (let k = 0; k < js.count; k++) {
    const a = js.a[k], b = js.b[k]
    if (js.kind[k] === JointKind.Distance) {
      const p = js.jAxial[k]
      applyPointImpulse(s, a, b, p * js.ux[k], p * js.uy[k],
                        js.rax[k], js.ray[k], js.rbx[k], js.rby[k])
      continue
    }
    applyPointImpulse(s, a, b, js.jAxial[k], js.jPointY[k],
                      js.rax[k], js.ray[k], js.rbx[k], js.rby[k])
    // `jUpper` is stored negative (the limit impulses are one-sided and opposite in sign), so
    // the three axial impulses sum directly.
    applyAxialImpulse(s, a, b, js.jMotor[k] + js.jLower[k] + js.jUpper[k])
  }
}

/**
 * One velocity iteration over `list[from .. from+count)`. The list holds ascending store
 * indices (the island's `joints` list), and that order is the deterministic solve order.
 */
export function solveJointVelocities(js: JointStore, s: BodyStore, h: number,
                                     list: Int32Array, from: number, count: number): void {
  const invH = h > 0 ? 1 / h : 0
  for (let t = from; t < from + count; t++) {
    const k = list[t]
    const a = js.a[k], b = js.b[k]
    const rax = js.rax[k], ray = js.ray[k], rbx = js.rbx[k], rby = js.rby[k]

    if (js.kind[k] === JointKind.Distance) {
      // Velocity of each anchor point: v + w x r.
      const vax = s.vx[a] - s.w[a] * ray
      const vay = s.vy[a] + s.w[a] * rax
      let vbx = 0, vby = 0
      if (b >= 0) {
        vbx = s.vx[b] - s.w[b] * rby
        vby = s.vy[b] + s.w[b] * rbx
      }
      const ux = js.ux[k], uy = js.uy[k]
      const cDot = ux * (vbx - vax) + uy * (vby - vay)
      let impulse: number
      if ((js.flags[k] & JointFlag.Soft) !== 0) {
        impulse = -js.softMass[k] * js.axialMass[k] * (cDot + js.softBias[k] * js.bias[k])
                  - js.softImpulse[k] * js.jAxial[k]
      } else {
        // Rigid: no bias at the velocity level. The position pass removes the drift, which is
        // what keeps the pendulum period right instead of pumping energy in through a Baumgarte
        // term that survives in the velocity state.
        impulse = -js.axialMass[k] * cDot
      }
      js.jAxial[k] += impulse
      applyPointImpulse(s, a, b, impulse * ux, impulse * uy, rax, ray, rbx, rby)
      continue
    }

    // --- revolute: motor, then limits, then the point constraint ----------------------
    const flags = js.flags[k]

    if ((flags & JointFlag.HasMotor) !== 0) {
      // `motorSpeed` is A relative to B, CCW positive.
      const cDot = s.w[a] - (b >= 0 ? s.w[b] : 0) - js.motorSpeed[k]
      let impulse = -js.axialMass[k] * cDot
      const max = js.maxMotorTorque[k] * h
      const old = js.jMotor[k]
      const next = Math.min(Math.max(old + impulse, -max), max)
      // `next` can be `-0` when the clamp bites at zero, and `-0` does not survive a JSON
      // round-trip (`factory/state/TRAPS.md`), so it must never be stored. `x === 0` is true
      // for `-0`, which is exactly the test needed here.
      js.jMotor[k] = next === 0 ? 0 : next
      impulse = js.jMotor[k] - old
      applyAxialImpulse(s, a, b, impulse)
    } else {
      js.jMotor[k] = 0
    }

    if ((flags & JointFlag.HasLimits) !== 0) {
      // Lower: C = rel - lower must stay >= 0, so the impulse is one-sided and >= 0. The
      // `max(C, 0) * invH` term is speculative: it allows exactly enough approach to reach the
      // limit this sub-step and no more, so the limit does not bounce.
      {
        const c = js.bias[k] - js.lowerLimit[k]
        const cDot = s.w[a] - (b >= 0 ? s.w[b] : 0)
        let impulse = -js.axialMass[k] * (cDot + Math.max(c, 0) * invH)
        const old = js.jLower[k]
        js.jLower[k] = Math.max(old + impulse, 0)
        impulse = js.jLower[k] - old
        applyAxialImpulse(s, a, b, impulse)
      }
      // Upper: C = upper - rel must stay >= 0. Same equation with the sign of the relative
      // rotation flipped; the stored impulse is kept negative so `jUpper <= 0` always.
      {
        const c = js.upperLimit[k] - js.bias[k]
        const cDot = (b >= 0 ? s.w[b] : 0) - s.w[a]
        let impulse = -js.axialMass[k] * (cDot + Math.max(c, 0) * invH)
        const old = -js.jUpper[k]
        const next = Math.max(old + impulse, 0)
        js.jUpper[k] = next === 0 ? 0 : -next        // never store `-0` (see the motor above)
        impulse = next - old
        applyAxialImpulse(s, a, b, -impulse)
      }
    } else {
      js.jLower[k] = 0
      js.jUpper[k] = 0
    }

    // The point constraint, solved as a 2x2 block: the two anchors must have equal velocity.
    // Read the angular velocities *after* the motor and the limits have changed them.
    {
      const vax = s.vx[a] - s.w[a] * ray
      const vay = s.vy[a] + s.w[a] * rax
      let vbx = 0, vby = 0
      if (b >= 0) {
        vbx = s.vx[b] - s.w[b] * rby
        vby = s.vy[b] + s.w[b] * rbx
      }
      const cdx = vbx - vax, cdy = vby - vay
      const px = -(js.k11[k] * cdx + js.k12[k] * cdy)
      const py = -(js.k12[k] * cdx + js.k22[k] * cdy)
      js.jAxial[k] += px
      js.jPointY[k] += py
      applyPointImpulse(s, a, b, px, py, rax, ray, rbx, rby)
    }
  }
}

/**
 * One position iteration. Moves `cx/cy/angle` directly (not through a velocity), so it adds no
 * momentum — the ADR-002 pseudo-position pass, specialised to joints, where the correction is
 * exact rather than a Baumgarte fraction.
 *
 * Returns the largest **linear** constraint error in metres seen *before* correction, so the
 * caller can test convergence. Soft distance joints are skipped entirely and contribute no
 * error: their position error is the simulation, not a defect. Revolute limit violations are
 * angular and are corrected here but are not folded into the returned metre value.
 */
export function solveJointPositions(js: JointStore, s: BodyStore,
                                    list: Int32Array, from: number, count: number): number {
  let worst = 0
  for (let t = from; t < from + count; t++) {
    const k = list[t]
    const a = js.a[k], b = js.b[k]
    const imA = s.invMass[a], iIA = s.invInertia[a]
    const imB = b >= 0 ? s.invMass[b] : 0
    const iIB = b >= 0 ? s.invInertia[b] : 0

    if (js.kind[k] === JointKind.Distance) {
      if ((js.flags[k] & JointFlag.Soft) !== 0) continue

      const ca = Math.cos(s.angle[a]), sa = Math.sin(s.angle[a])
      const rax = ca * js.lax[k] - sa * js.lay[k]
      const ray = sa * js.lax[k] + ca * js.lay[k]
      const pax = s.cx[a] + rax, pay = s.cy[a] + ray
      let rbx = 0, rby = 0, pbx: number, pby: number
      if (b >= 0) {
        const cb = Math.cos(s.angle[b]), sb = Math.sin(s.angle[b])
        rbx = cb * js.lbx[k] - sb * js.lby[k]
        rby = sb * js.lbx[k] + cb * js.lby[k]
        pbx = s.cx[b] + rbx
        pby = s.cy[b] + rby
      } else {
        pbx = js.lbx[k]
        pby = js.lby[k]
      }

      const dx = pbx - pax, dy = pby - pay
      const len = Math.sqrt(dx * dx + dy * dy)
      let ux = js.ux[k], uy = js.uy[k]
      if (len > MIN_AXIS_LENGTH) {
        ux = dx / len
        uy = dy / len
      }
      const err = len - js.length[k]
      if (Math.abs(err) > worst) worst = Math.abs(err)

      const crA = rax * uy - ray * ux
      const crB = rbx * uy - rby * ux
      const kk = imA + imB + iIA * crA * crA + iIB * crB * crB
      if (kk <= 0) continue
      const c = Math.min(Math.max(err, -MAX_LINEAR_CORRECTION), MAX_LINEAR_CORRECTION)
      const j = -c / kk
      const px = j * ux, py = j * uy
      s.cx[a] -= px * imA
      s.cy[a] -= py * imA
      s.angle[a] -= iIA * (rax * py - ray * px)
      if (b >= 0) {
        s.cx[b] += px * imB
        s.cy[b] += py * imB
        s.angle[b] += iIB * (rbx * py - rby * px)
      }
      continue
    }

    // --- revolute: the angular limit first, then the point constraint -----------------
    if ((js.flags[k] & JointFlag.HasLimits) !== 0 && iIA + iIB > 0) {
      const rel = s.angle[a] - (b >= 0 ? s.angle[b] : 0) - js.refAngle[k]
      let c = 0
      if (rel < js.lowerLimit[k]) {
        c = Math.max(rel - js.lowerLimit[k], -MAX_ANGULAR_CORRECTION)
      } else if (rel > js.upperLimit[k]) {
        c = Math.min(rel - js.upperLimit[k], MAX_ANGULAR_CORRECTION)
      }
      if (c !== 0) {
        const impulse = -c / (iIA + iIB)
        s.angle[a] += iIA * impulse
        if (b >= 0) s.angle[b] -= iIB * impulse
      }
    }

    {
      const ca = Math.cos(s.angle[a]), sa = Math.sin(s.angle[a])
      const rax = ca * js.lax[k] - sa * js.lay[k]
      const ray = sa * js.lax[k] + ca * js.lay[k]
      const pax = s.cx[a] + rax, pay = s.cy[a] + ray
      let rbx = 0, rby = 0, pbx: number, pby: number
      if (b >= 0) {
        const cb = Math.cos(s.angle[b]), sb = Math.sin(s.angle[b])
        rbx = cb * js.lbx[k] - sb * js.lby[k]
        rby = sb * js.lbx[k] + cb * js.lby[k]
        pbx = s.cx[b] + rbx
        pby = s.cy[b] + rby
      } else {
        pbx = js.lbx[k]
        pby = js.lby[k]
      }

      const cx = pbx - pax, cy = pby - pay
      const err = Math.sqrt(cx * cx + cy * cy)
      if (err > worst) worst = err

      const m11 = imA + imB + iIA * ray * ray + iIB * rby * rby
      const m12 = -iIA * rax * ray - iIB * rbx * rby
      const m22 = imA + imB + iIA * rax * rax + iIB * rbx * rbx
      const det = m11 * m22 - m12 * m12
      if (det <= 0) continue
      const inv = 1 / det
      const px = -(m22 * inv * cx + -m12 * inv * cy)
      const py = -(-m12 * inv * cx + m11 * inv * cy)
      s.cx[a] -= px * imA
      s.cy[a] -= py * imA
      s.angle[a] -= iIA * (rax * py - ray * px)
      if (b >= 0) {
        s.cx[b] += px * imB
        s.cy[b] += py * imB
        s.angle[b] += iIB * (rbx * py - rby * px)
      }
    }
  }
  return worst
}
