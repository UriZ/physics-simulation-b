/**
 * Shape geometry the application needs and the §2 surface does not provide: local vertices for
 * drawing, area for the inspector's mass ⇄ density conversion, an AABB for the debug layer, and
 * point containment for picking.
 *
 * This duplicates arithmetic that exists inside `src/core/shapes/`, which is deliberate and not
 * free: §1.3 makes those modules private to the core, and the app needs the same numbers for
 * presentation. The duplication is bounded to this file and pinned by `test/app/geom.test.ts`.
 * The one place it has to agree with the core exactly is `shapeArea`, because the inspector
 * converts a mass the user typed into a density the core multiplies by *its* area — the two
 * formulas are the ones in `src/core/shapes/massprops.ts` and the test asserts a body's reported
 * mass comes back to what was asked for.
 *
 * `BodyState` carries no shape (§2 has no shape accessor at all), so every function here takes
 * the `ShapeDesc` from `BodyIndex`'s cache — see `sim.ts`.
 */
import type { ShapeDesc, Vec2 } from '../core'
import type { WorldRect } from './camera'
import { toLocal } from './vec'

/** A box's four corners, counter-clockwise from the bottom-left, in the body's local frame. */
export function boxPoints(width: number, height: number): Vec2[] {
  const hx = width / 2, hy = height / 2
  return [{ x: -hx, y: -hy }, { x: hx, y: -hy }, { x: hx, y: hy }, { x: -hx, y: hy }]
}

/** Local-frame vertices of a polygonal shape; `null` for a circle, which has none. */
export function localPoints(shape: ShapeDesc): Vec2[] | null {
  if (shape.kind === 'box') return boxPoints(shape.width, shape.height)
  if (shape.kind === 'polygon') return shape.points
  return null
}

/** Twice the signed area of a point ring. Positive for counter-clockwise. */
export function signedArea2(points: Vec2[]): number {
  let a2 = 0
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    a2 += points[j].x * points[i].y - points[i].x * points[j].y
  }
  return a2
}

/** The area in m², matching `src/core/shapes/massprops.ts` formula for formula. */
export function shapeArea(shape: ShapeDesc): number {
  if (shape.kind === 'circle') return Math.PI * shape.radius * shape.radius
  if (shape.kind === 'box') return shape.width * shape.height
  return Math.abs(signedArea2(shape.points)) / 2
}

/** The area centroid of a point ring, or the first point for a degenerate one. */
export function centroid(points: Vec2[]): Vec2 {
  const a2 = signedArea2(points)
  if (points.length === 0) return { x: 0, y: 0 }
  if (a2 === 0) return { x: points[0].x, y: points[0].y }
  let cx = 0, cy = 0
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const w = points[j].x * points[i].y - points[i].x * points[j].y
    cx += (points[j].x + points[i].x) * w
    cy += (points[j].y + points[i].y) * w
  }
  return { x: cx / (3 * a2), y: cy / (3 * a2) }
}

/** The largest distance from the body origin to any point of the shape. Used for cheap culling. */
export function boundingRadius(shape: ShapeDesc): number {
  if (shape.kind === 'circle') return shape.radius
  const pts = localPoints(shape)
  if (pts === null || pts.length === 0) return 0
  let r2 = 0
  for (const p of pts) r2 = Math.max(r2, p.x * p.x + p.y * p.y)
  return Math.sqrt(r2)
}

/**
 * The world-space AABB of a posed shape — the `debug-toggle-aabb` layer.
 *
 * This is the AABB of the *shape*, not of the broadphase proxy: `src/core/broadphase/tuning.ts`
 * fattens its proxies by a margin the app cannot read, so the drawn box is the tight one. Stated
 * rather than hidden, because an observer comparing this layer against broadphase behaviour
 * would otherwise be measuring the wrong rectangle (see `factory/state/TRAPS.md` on the 0.02 m
 * band).
 */
export function worldAabb(shape: ShapeDesc, origin: Vec2, angle: number): WorldRect {
  if (shape.kind === 'circle') {
    return {
      minX: origin.x - shape.radius, minY: origin.y - shape.radius,
      maxX: origin.x + shape.radius, maxY: origin.y + shape.radius,
    }
  }
  const pts = localPoints(shape) ?? []
  const c = Math.cos(angle), s = Math.sin(angle)
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const p of pts) {
    const x = origin.x + c * p.x - s * p.y
    const y = origin.y + s * p.x + c * p.y
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  if (!Number.isFinite(minX)) return { minX: origin.x, minY: origin.y, maxX: origin.x, maxY: origin.y }
  return { minX, minY, maxX, maxY }
}

/**
 * Whether a world point is inside a posed shape, with an optional screen-space slop converted to
 * metres by the caller so that a thin body is still clickable when zoomed out.
 *
 * The polygon test assumes convexity, which §2 guarantees for every shape the core accepted. A
 * concave point list would have been rejected by `makeShape` before it could reach this cache.
 */
export function containsPoint(shape: ShapeDesc, origin: Vec2, angle: number, p: Vec2,
                              slop = 0): boolean {
  if (shape.kind === 'circle') {
    const r = shape.radius + slop
    const dx = p.x - origin.x, dy = p.y - origin.y
    return dx * dx + dy * dy <= r * r
  }
  const pts = localPoints(shape)
  if (pts === null || pts.length < 3) return false
  const q = toLocal(p, origin, angle)
  // Counter-clockwise winding puts the interior on the left of every edge, so a point outside by
  // more than `slop` fails on at least one edge. `makeShape` reverses a clockwise list, but a
  // cached desc may still be clockwise, so the winding is taken from the ring itself.
  const flip = signedArea2(pts) < 0 ? -1 : 1
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const ex = pts[i].x - pts[j].x, ey = pts[i].y - pts[j].y
    const nlen = Math.hypot(ex, ey)
    if (nlen === 0) continue
    // Outward normal of edge j→i, scaled to unit length so `slop` stays in metres.
    const nx = (flip * ey) / nlen, ny = (-flip * ex) / nlen
    if ((q.x - pts[j].x) * nx + (q.y - pts[j].y) * ny > slop) return false
  }
  return true
}

/** A regular `n`-gon of circumradius `r`, counter-clockwise, as §2 requires. */
export function regularPolygon(n: number, r: number, phase = Math.PI / 2): Vec2[] {
  const sides = Math.max(3, Math.min(12, Math.round(n)))
  const pts: Vec2[] = []
  for (let i = 0; i < sides; i++) {
    const a = phase + (2 * Math.PI * i) / sides
    pts.push({ x: r * Math.cos(a), y: r * Math.sin(a) })
  }
  return pts
}

export const emptyRect = (): WorldRect =>
  ({ minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity })

export function growRect(r: WorldRect, o: WorldRect): void {
  if (o.minX < r.minX) r.minX = o.minX
  if (o.minY < r.minY) r.minY = o.minY
  if (o.maxX > r.maxX) r.maxX = o.maxX
  if (o.maxY > r.maxY) r.maxY = o.maxY
}

export const rectIsEmpty = (r: WorldRect): boolean => !(r.maxX >= r.minX && r.maxY >= r.minY)
