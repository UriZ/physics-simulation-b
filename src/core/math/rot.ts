/**
 * Rotations. Angles are radians, CCW positive, +Y up (SPEC §1.5).
 *
 *   R(a) = [ cos a  -sin a ]
 *          [ sin a   cos a ]
 */
import type { Vec2 } from '../types'

export function rotate(p: Vec2, angle: number): Vec2 {
  const c = Math.cos(angle), s = Math.sin(angle)
  return { x: c * p.x - s * p.y, y: s * p.x + c * p.y }
}

export function unrotate(p: Vec2, angle: number): Vec2 {
  const c = Math.cos(angle), s = Math.sin(angle)
  return { x: c * p.x + s * p.y, y: -s * p.x + c * p.y }
}

/** Body-local offset to world: `origin + R(angle) * local`. */
export function toWorld(local: Vec2, origin: Vec2, angle: number): Vec2 {
  const c = Math.cos(angle), s = Math.sin(angle)
  return { x: origin.x + (c * local.x - s * local.y), y: origin.y + (s * local.x + c * local.y) }
}

/** World point to body-local offset: `R(-angle) * (world - origin)`. */
export function toLocal(world: Vec2, origin: Vec2, angle: number): Vec2 {
  const c = Math.cos(angle), s = Math.sin(angle)
  const dx = world.x - origin.x, dy = world.y - origin.y
  return { x: c * dx + s * dy, y: -s * dx + c * dy }
}

/** Wrapped to (-PI, PI]. `-PI` maps to `PI`. */
export function normalizeAngle(a: number): number {
  const TAU = Math.PI * 2
  let r = a % TAU
  if (r > Math.PI) r -= TAU
  else if (r <= -Math.PI) r += TAU
  return r
}
