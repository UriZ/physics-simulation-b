/**
 * Area, centroid and unit-density inertia of a `ShapeDesc`, in the desc's own coordinates.
 *
 * `unitInertia` is the second moment about the *centroid* for a density of 1, so the body store
 * gets `inertia = density * unitInertia` (`factory/contracts/bodies.md`). Density is per area
 * (kg/m², §2), so `mass = density * area`.
 *
 * Accumulation order is part of the contract: the polygon is summed as a triangle fan rooted at
 * vertex 0, in ascending vertex index. Never reorder these sums for accuracy — two worlds that
 * sum differently are two worlds that diverge.
 */
import type { ShapeDesc } from '../types'

export interface MassProps {
  area: number
  cx: number
  cy: number
  unitInertia: number
}

export function massProps(desc: ShapeDesc): MassProps {
  if (desc.kind === 'circle') {
    const r = desc.radius
    const area = Math.PI * r * r
    // Disc about its centre: I = m r² / 2, and m = area for unit density.
    return { area, cx: 0, cy: 0, unitInertia: 0.5 * area * r * r }
  }

  if (desc.kind === 'box') {
    const w = desc.width, h = desc.height
    const area = w * h
    // Rectangle about its centre: I = m (w² + h²) / 12.
    return { area, cx: 0, cy: 0, unitInertia: (area * (w * w + h * h)) / 12 }
  }

  const pts = desc.points
  const n = pts.length
  if (n < 3) return { area: 0, cx: n > 0 ? pts[0].x : 0, cy: n > 0 ? pts[0].y : 0, unitInertia: 0 }

  // Relative to vertex 0, which keeps the sums well-conditioned for polygons far from the origin.
  const x0 = pts[0].x, y0 = pts[0].y
  let a2 = 0            // twice the signed area
  let accX = 0, accY = 0
  let accI = 0          // 12 * second moment about vertex 0

  for (let i = 1; i < n - 1; i++) {
    const px = pts[i].x - x0, py = pts[i].y - y0
    const qx = pts[i + 1].x - x0, qy = pts[i + 1].y - y0
    const cr = px * qy - py * qx
    a2 += cr
    accX += cr * (px + qx)
    accY += cr * (py + qy)
    accI += cr * (px * px + px * qx + qx * qx + py * py + py * qy + qy * qy)
  }

  // Degenerate (collinear or repeated points): report zero area rather than NaN and let
  // makeShape reject it. Nothing downstream ever sees a zero-area shape.
  if (a2 === 0) return { area: 0, cx: x0, cy: y0, unitInertia: 0 }

  const signedArea = a2 / 2
  const rx = accX / (3 * a2)          // centroid relative to vertex 0
  const ry = accY / (3 * a2)
  // Parallel axis, back from vertex 0 to the centroid. abs() so a clockwise point list — which
  // makeShape accepts and reverses — reports positive area and inertia.
  const unitInertia = Math.abs(accI / 12 - signedArea * (rx * rx + ry * ry))

  return { area: Math.abs(signedArea), cx: x0 + rx, cy: y0 + ry, unitInertia }
}
