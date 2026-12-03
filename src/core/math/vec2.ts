/**
 * Allocating 2-vector helpers. For API boundaries, scene loading and tests — never for the
 * narrowphase or the solver, which use scalar locals (`factory/contracts/foundation.md`).
 */
import type { Vec2 } from '../types'

export function vec(x: number, y: number): Vec2 { return { x, y } }

export function add(a: Vec2, b: Vec2): Vec2 { return { x: a.x + b.x, y: a.y + b.y } }

export function sub(a: Vec2, b: Vec2): Vec2 { return { x: a.x - b.x, y: a.y - b.y } }

export function scale(a: Vec2, s: number): Vec2 { return { x: a.x * s, y: a.y * s } }

export function dot(a: Vec2, b: Vec2): number { return a.x * b.x + a.y * b.y }

/** The 2D scalar cross product `a.x*b.y - a.y*b.x`. Positive when b is CCW from a. */
export function cross(a: Vec2, b: Vec2): number { return a.x * b.y - a.y * b.x }

export function length(a: Vec2): number { return Math.sqrt(a.x * a.x + a.y * a.y) }

export function lengthSq(a: Vec2): number { return a.x * a.x + a.y * a.y }

/** The zero vector normalises to `{x:0, y:0}`, never NaN — the narrowphase relies on this for
 *  the exactly-concentric circle case. */
export function normalize(a: Vec2): Vec2 {
  const l = Math.sqrt(a.x * a.x + a.y * a.y)
  if (l === 0) return { x: 0, y: 0 }
  return { x: a.x / l, y: a.y / l }
}

export function perpLeft(a: Vec2): Vec2 { return { x: -a.y, y: a.x } }

export function perpRight(a: Vec2): Vec2 { return { x: a.y, y: -a.x } }
