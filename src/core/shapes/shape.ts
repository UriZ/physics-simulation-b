/**
 * The internal, normalised shape. One per body.
 *
 * A §2 `box` becomes a `polygon` here; the body keeps its original `BodyDesc` so `serialize()`
 * re-emits a box and never a 4-point polygon. Polygon vertices come out counter-clockwise and
 * centroid-relative; the shift is derived from the point list alone, never from the body's
 * position, which is what makes the §3 round-trip exact.
 *
 * The outward normal of the edge `p -> q` is `normalize(q.y - p.y, -(q.x - p.x))` — the *right*
 * perpendicular. With CCW winding that points away from the interior. Backwards here and every
 * contact normal in the engine inverts.
 */
import type { ShapeDesc } from '../types'
import type { Aabb } from '../math/aabb'
import { massProps } from './massprops'

export interface Shape {
  kind: 'circle' | 'polygon'
  radius: number                        // circle radius; 0 for polygons
  vx: Float64Array; vy: Float64Array    // polygon vertices, local frame, CCW, centroid-relative
  nx: Float64Array; ny: Float64Array    // outward unit edge normals, nx[i] for edge i -> i+1
  count: number                         // vertex count; 0 for circles
  boundingRadius: number                // max |vertex| (circle: radius)
}

/** The solver's warm-start key packs a 6-bit feature index (`factory/contracts/collide.md`). */
const MAX_VERTICES = 64

const EMPTY = new Float64Array(0)

export function makeShape(desc: ShapeDesc): Shape {
  if (desc.kind === 'circle') {
    const r = desc.radius
    if (!Number.isFinite(r) || r <= 0) {
      throw new RangeError(`circle radius must be a finite positive number, got ${r}`)
    }
    // Finite extents are not enough: `r = 1e200` overflows the area to Infinity. The polygon
    // path below has always rejected a non-finite area; the two closed forms did not, which is
    // the asymmetry behind D001. Mass overflow that survives a *finite* area is caught in
    // `pushBody` instead, because it also depends on the density.
    if (!Number.isFinite(Math.PI * r * r)) {
      throw new RangeError(`circle radius ${r} overflows its area`)
    }
    return { kind: 'circle', radius: r, vx: EMPTY, vy: EMPTY, nx: EMPTY, ny: EMPTY, count: 0, boundingRadius: r }
  }

  if (desc.kind === 'box') {
    const w = desc.width, h = desc.height
    if (!Number.isFinite(w) || w <= 0) throw new RangeError(`box width must be a finite positive number, got ${w}`)
    if (!Number.isFinite(h) || h <= 0) throw new RangeError(`box height must be a finite positive number, got ${h}`)
    if (!Number.isFinite(w * h)) throw new RangeError(`box ${w} by ${h} overflows its area`)
    const hw = w / 2, hh = h / 2
    // The exact order fixed by factory/contracts/foundation.md. Already CCW, already centred.
    return fromVertices(
      new Float64Array([-hw, hw, hw, -hw]),
      new Float64Array([-hh, -hh, hh, hh]),
    )
  }

  const pts = desc.points
  if (!Array.isArray(pts)) throw new RangeError('polygon points must be an array')
  const n = pts.length
  if (n < 3) throw new RangeError(`polygon needs at least 3 points, got ${n}`)
  if (n > MAX_VERTICES) throw new RangeError(`polygon exceeds the ${MAX_VERTICES}-vertex cap, got ${n}`)
  for (let i = 0; i < n; i++) {
    const p = pts[i]
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) {
      throw new RangeError(`polygon point ${i} is not a finite Vec2`)
    }
  }

  const mp = massProps(desc)
  if (!(mp.area > 0) || !Number.isFinite(mp.area)) {
    throw new RangeError('polygon has zero or non-finite area (collinear or repeated points)')
  }

  const vx = new Float64Array(n)
  const vy = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    vx[i] = pts[i].x - mp.cx
    vy[i] = pts[i].y - mp.cy
  }
  return fromVertices(vx, vy)
}

/**
 * Finishes a centroid-relative vertex list: normalises winding to CCW, rejects a non-convex or
 * degenerate outline, then derives the outward edge normals and the bounding radius.
 */
function fromVertices(vx: Float64Array, vy: Float64Array): Shape {
  const n = vx.length

  // Twice the signed area over the cyclic edge list. Negative means the author wound clockwise;
  // scene JSON is untrusted input, so reverse rather than reject (foundation.md).
  let a2 = 0
  for (let i = 0; i < n; i++) {
    const j = i + 1 === n ? 0 : i + 1
    a2 += vx[i] * vy[j] - vy[i] * vx[j]
  }
  if (a2 < 0) {
    for (let i = 0, j = n - 1; i < j; i++, j--) {
      const tx = vx[i]; vx[i] = vx[j]; vx[j] = tx
      const ty = vy[i]; vy[i] = vy[j]; vy[j] = ty
    }
  }

  let brSq = 0
  for (let i = 0; i < n; i++) {
    const d = vx[i] * vx[i] + vy[i] * vy[i]
    if (d > brSq) brSq = d
  }

  // Convexity on the final vertices, so the Shape the engine sees is the thing that was checked.
  // The tolerance absorbs the rounding of the centroid shift on an exactly-collinear triple;
  // anything more negative than this is a genuinely reflex corner.
  const convexTol = -1e-12 * Math.max(1, brSq)
  for (let i = 0; i < n; i++) {
    const j = i + 1 === n ? 0 : i + 1
    const k = j + 1 === n ? 0 : j + 1
    const cr = (vx[j] - vx[i]) * (vy[k] - vy[j]) - (vy[j] - vy[i]) * (vx[k] - vx[j])
    if (cr < convexTol) throw new RangeError(`polygon is not convex at vertex ${j}`)
  }

  const nx = new Float64Array(n)
  const ny = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const j = i + 1 === n ? 0 : i + 1
    const ex = vx[j] - vx[i], ey = vy[j] - vy[i]
    const len = Math.sqrt(ex * ex + ey * ey)
    if (len === 0) throw new RangeError(`polygon edge ${i} has zero length (repeated point)`)
    nx[i] = ey / len
    ny[i] = -ex / len
  }

  return { kind: 'polygon', radius: 0, vx, vy, nx, ny, count: n, boundingRadius: Math.sqrt(brSq) }
}

/** Tight world AABB for a shape whose centre of mass is at `cx, cy` with the given angle. */
export function shapeAabb(s: Shape, cx: number, cy: number, angle: number): Aabb {
  if (s.kind === 'circle') {
    const r = s.radius
    return { minX: cx - r, minY: cy - r, maxX: cx + r, maxY: cy + r }
  }
  const c = Math.cos(angle), sn = Math.sin(angle)
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (let i = 0; i < s.count; i++) {
    const wx = c * s.vx[i] - sn * s.vy[i]
    const wy = sn * s.vx[i] + c * s.vy[i]
    if (wx < minX) minX = wx
    if (wx > maxX) maxX = wx
    if (wy < minY) minY = wy
    if (wy > maxY) maxY = wy
  }
  return { minX: cx + minX, minY: cy + minY, maxX: cx + maxX, maxY: cy + maxY }
}
