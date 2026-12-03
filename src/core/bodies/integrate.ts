/**
 * Semi-implicit Euler integration over the body store.
 *
 * Nothing in this file reads `mass` or `inertia`. They are `Infinity` for a static body, so
 * `mass * x` would be `Infinity * 0 === NaN` and one NaN poisons every body it touches within a
 * single step. Only `invMass`/`invInertia` appear here, and they are `0` for a static body.
 *
 * Gravity enters as an acceleration, not as a force, so a heavy body and a light body fall
 * identically. Static and sleeping bodies are skipped entirely
 * (`factory/contracts/islands.md`: sleeping bodies skip velocity and position integration).
 */
import type { Vec2 } from '../types'
import type { BodyStore } from './store'
import { BodyFlag } from './flags'

const FROZEN = BodyFlag.Static | BodyFlag.Asleep

export function integrateVelocities(s: BodyStore, gravity: Vec2, h: number): void {
  const gx = gravity.x, gy = gravity.y
  for (let i = 0; i < s.count; i++) {
    if ((s.flags[i] & FROZEN) !== 0) continue
    const im = s.invMass[i]
    s.vx[i] += (gx + s.fx[i] * im) * h
    s.vy[i] += (gy + s.fy[i] * im) * h
    s.w[i] += s.torque[i] * s.invInertia[i] * h
  }
}

export function integratePositions(s: BodyStore, h: number): void {
  for (let i = 0; i < s.count; i++) {
    if ((s.flags[i] & FROZEN) !== 0) continue
    s.cx[i] += s.vx[i] * h
    s.cy[i] += s.vy[i] * h
    s.angle[i] += s.w[i] * h
  }
}

/** Clears the accumulators for every body, static ones included, to exactly `0`. */
export function clearForces(s: BodyStore): void {
  s.fx.fill(0, 0, s.count)
  s.fy.fill(0, 0, s.count)
  s.torque.fill(0, 0, s.count)
}

/**
 * Applies an impulse at a world point: linear change plus the torque from the lever arm about
 * the centre of mass. A static body is a no-op. A sleeping body does receive the impulse —
 * waking it is the caller's job (`factory/contracts/islands.md`).
 */
export function applyImpulseAt(s: BodyStore, i: number, ix: number, iy: number,
                               px: number, py: number): void {
  const im = s.invMass[i]
  if (im === 0) return
  s.vx[i] += ix * im
  s.vy[i] += iy * im
  const rx = px - s.cx[i], ry = py - s.cy[i]
  s.w[i] += (rx * iy - ry * ix) * s.invInertia[i]
}
