/**
 * The handful of 2-vector operations the app needs. Twenty lines rather than an import, because
 * §1.3 makes `src/core/math/vec2.ts` private to the core — only `src/core/index.ts` is public —
 * and §1.2 bans a linear-algebra dependency outright.
 *
 * Nothing here is in the step path, so these allocate freely; the render hot loop writes its
 * arithmetic out by hand instead (see `render.ts`).
 */
import type { Vec2 } from '../core'

export const v = (x: number, y: number): Vec2 => ({ x, y })

export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y })
export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y })
export const scale = (a: Vec2, k: number): Vec2 => ({ x: a.x * k, y: a.y * k })
export const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y
export const cross = (a: Vec2, b: Vec2): number => a.x * b.y - a.y * b.x
export const len = (a: Vec2): number => Math.hypot(a.x, a.y)
export const dist = (a: Vec2, b: Vec2): number => Math.hypot(b.x - a.x, b.y - a.y)

/** `R(angle) * p + origin`. The body-local → world direction. */
export function toWorld(p: Vec2, origin: Vec2, angle: number): Vec2 {
  const c = Math.cos(angle), s = Math.sin(angle)
  return { x: origin.x + c * p.x - s * p.y, y: origin.y + s * p.x + c * p.y }
}

/** `R(-angle) * (p - origin)`. The exact inverse of `toWorld`. */
export function toLocal(p: Vec2, origin: Vec2, angle: number): Vec2 {
  const c = Math.cos(angle), s = Math.sin(angle)
  const dx = p.x - origin.x, dy = p.y - origin.y
  return { x: c * dx + s * dy, y: -s * dx + c * dy }
}

/** A finite number, or the fallback. Every number arriving from the DOM or from JSON. */
export const num = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback

export const clamp = (x: number, lo: number, hi: number): number =>
  x < lo ? lo : x > hi ? hi : x
