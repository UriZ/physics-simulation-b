/**
 * Swept, fattened world AABBs, one per body (ADR-005, ADR-010).
 *
 * Rebuilt from scratch every sub-step: nothing survives a call, so there is no acceleration
 * structure to serialise and no history that could make two identical worlds disagree. The
 * bounds contain the body's shape at its current transform *and* at the transform it would
 * reach after `h` seconds of its current linear velocity, plus `BROAD.margin` on every side.
 */
import type { BodyStore } from '../bodies/store'
import { BROAD } from './tuning'

export interface AabbArrays {
  minX: Float64Array; minY: Float64Array; maxX: Float64Array; maxY: Float64Array
  capacity: number
  /**
   * How many rows the last `computeAabbs` wrote, i.e. the `s.count` it saw. `findPairs` compares
   * it against the count it is given and throws when they disagree, which is the only way a
   * stale AABB array is detectable from inside this module: the capacity check alone fires only
   * when `capacity < count`, and capacity defaults to 256 and doubles, so in the normal case
   * bodies added without a recompute leave rows at `[0,0,0,0]` — a degenerate point box at the
   * origin — and the sweep returns silently with false pairs against body 0 and every real pair
   * those bodies have missing (D012). A move with no add or remove is *not* caught; that needs a
   * generation counter on the body store, which is outside this module.
   */
  rows: number
}

/**
 * Hard clamp on an escaped or exploding body's bounds. The contract requires finite bounds for a
 * body spanning more than 1e7 m, and a clamp is the only way to keep `Infinity - Infinity` out of
 * the sweep's comparisons. Far outside any scene, so it never truncates a real AABB.
 */
const BOUND_LIMIT = 1e9

export function createAabbArrays(capacity = 256): AabbArrays {
  const cap = Math.max(1, Math.floor(capacity))
  return {
    minX: new Float64Array(cap), minY: new Float64Array(cap),
    maxX: new Float64Array(cap), maxY: new Float64Array(cap),
    capacity: cap,
    rows: 0,
  }
}

/** Grows by doubling, like the body store. Replaces every column, so cache no alias of one. */
function ensureCapacity(out: AabbArrays, need: number): void {
  if (need <= out.capacity) return
  let cap = out.capacity
  while (cap < need) cap *= 2
  const grow = (src: Float64Array): Float64Array => { const n = new Float64Array(cap); n.set(src); return n }
  out.minX = grow(out.minX); out.minY = grow(out.minY)
  out.maxX = grow(out.maxX); out.maxY = grow(out.maxY)
  out.capacity = cap
}

/** NaN becomes 0 and the infinities become the clamp, so the sweep never compares against NaN. */
function finite(v: number): number {
  if (Number.isNaN(v)) return 0
  return v < -BOUND_LIMIT ? -BOUND_LIMIT : v > BOUND_LIMIT ? BOUND_LIMIT : v
}

export function computeAabbs(s: BodyStore, h: number, out: AabbArrays): void {
  ensureCapacity(out, s.count)
  out.rows = s.count
  const sweep = BROAD.sweepFactor * h
  const margin = BROAD.margin
  for (let i = 0; i < s.count; i++) {
    const shape = s.shape[i]
    let lminX: number, lminY: number, lmaxX: number, lmaxY: number
    if (shape.kind === 'circle') {
      const r = shape.radius
      lminX = -r; lminY = -r; lmaxX = r; lmaxY = r
    } else {
      // The same arithmetic, in the same order, as `shapeAabb` — inlined rather than called
      // because `shapeAabb` returns a fresh object, and this loop runs for every body every
      // sub-step. `test/core/broadphase/aabbs.test.ts` asserts bit-identity with it.
      const a = s.angle[i], c = Math.cos(a), sn = Math.sin(a)
      lminX = Infinity; lminY = Infinity; lmaxX = -Infinity; lmaxY = -Infinity
      for (let k = 0; k < shape.count; k++) {
        const wx = c * shape.vx[k] - sn * shape.vy[k]
        const wy = sn * shape.vx[k] + c * shape.vy[k]
        if (wx < lminX) lminX = wx
        if (wx > lmaxX) lmaxX = wx
        if (wy < lminY) lminY = wy
        if (wy > lmaxY) lmaxY = wy
      }
    }

    const cx = s.cx[i], cy = s.cy[i]
    let minX = cx + lminX, maxX = cx + lmaxX
    let minY = cy + lminY, maxY = cy + lmaxY

    // Sweep: extend in the direction of travel only. Conservative, never tightening.
    const dx = s.vx[i] * sweep, dy = s.vy[i] * sweep
    if (dx < 0) minX += dx; else maxX += dx
    if (dy < 0) minY += dy; else maxY += dy

    minX = finite(minX - margin); maxX = finite(maxX + margin)
    minY = finite(minY - margin); maxY = finite(maxY + margin)
    // Only reachable once a bound has been clamped; keeps `minY < maxY` true regardless.
    if (maxX <= minX) maxX = minX + margin
    if (maxY <= minY) maxY = minY + margin

    out.minX[i] = minX; out.maxX[i] = maxX
    out.minY[i] = minY; out.maxY[i] = maxY
  }
}
