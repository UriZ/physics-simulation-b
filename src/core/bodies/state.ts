/**
 * The §2 `BodyState` projection, and the origin ⇄ centre-of-mass transform.
 *
 * `BodyState.position` is the **body origin**, not the centre of mass. The two differ only for a
 * polygon whose point list is not centred on its own centroid — an off-centre ramp triangle, for
 * instance — and `cx, cy` is the authoritative state in both cases.
 *
 * The zero-`localC` case (every circle, every box) is handled by a plain assignment rather than
 * by adding a rotated zero, so `position` is bit-identical to `cx, cy` there and a `-0` in a
 * scene file survives the round-trip.
 */
import type { BodyState, Vec2 } from '../types'
import type { BodyStore } from './store'
import { BodyFlag } from './flags'

export function readBodyState(s: BodyStore, i: number): BodyState {
  const flags = s.flags[i]
  return {
    id: s.id[i],
    position: originOf(s, i),
    angle: s.angle[i],
    velocity: { x: s.vx[i], y: s.vy[i] },
    angularVelocity: s.w[i],
    mass: s.mass[i],
    inertia: s.inertia[i],
    // A static body is never reported asleep: "asleep" describes a dynamic body that stopped
    // (`factory/contracts/islands.md`).
    asleep: (flags & BodyFlag.Asleep) !== 0 && (flags & BodyFlag.Static) === 0,
    tags: s.tags[i].slice(),
  }
}

/** The body origin: `c - R(angle) * localC`. */
export function originOf(s: BodyStore, i: number): Vec2 {
  const lcx = s.localCx[i], lcy = s.localCy[i]
  if (lcx === 0 && lcy === 0) return { x: s.cx[i], y: s.cy[i] }
  const a = s.angle[i]
  const c = Math.cos(a), sn = Math.sin(a)
  return { x: s.cx[i] - (c * lcx - sn * lcy), y: s.cy[i] - (sn * lcx + c * lcy) }
}

/** Places the body by its origin: `c = p + R(angle) * localC`. */
export function setOrigin(s: BodyStore, i: number, p: Vec2): void {
  const lcx = s.localCx[i], lcy = s.localCy[i]
  if (lcx === 0 && lcy === 0) {
    s.cx[i] = p.x
    s.cy[i] = p.y
    return
  }
  const a = s.angle[i]
  const c = Math.cos(a), sn = Math.sin(a)
  s.cx[i] = p.x + (c * lcx - sn * lcy)
  s.cy[i] = p.y + (sn * lcx + c * lcy)
}
