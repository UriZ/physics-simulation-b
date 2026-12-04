import { describe, expect, it } from 'vitest'
import { makeShape, shapeAabb } from '../../../src/core/shapes/shape'
import { massProps } from '../../../src/core/shapes/massprops'
import type { ShapeDesc } from '../../../src/core/types'

const SQUARE: ShapeDesc = { kind: 'box', width: 2, height: 2 }

/** Twice the signed area over the cyclic edge list; positive means CCW. */
function signedArea2(vx: Float64Array, vy: Float64Array): number {
  let a2 = 0
  for (let i = 0; i < vx.length; i++) {
    const j = (i + 1) % vx.length
    a2 += vx[i] * vy[j] - vy[i] * vx[j]
  }
  return a2
}

describe('makeShape — circle', () => {
  it('keeps the radius and reports it as the bounding radius', () => {
    const s = makeShape({ kind: 'circle', radius: 1.5 })
    expect(s.kind).toBe('circle')
    expect(s.radius).toBe(1.5)
    expect(s.count).toBe(0)
    expect(s.boundingRadius).toBe(1.5)
    expect(s.vx.length).toBe(0)
  })

  it('rejects a non-positive or non-finite radius with RangeError', () => {
    expect(() => makeShape({ kind: 'circle', radius: 0 })).toThrow(RangeError)
    expect(() => makeShape({ kind: 'circle', radius: -1 })).toThrow(RangeError)
    expect(() => makeShape({ kind: 'circle', radius: NaN })).toThrow(RangeError)
    expect(() => makeShape({ kind: 'circle', radius: Infinity })).toThrow(RangeError)
  })
})

describe('makeShape — box', () => {
  it('becomes a polygon with the contracted vertex order', () => {
    const s = makeShape({ kind: 'box', width: 2, height: 4 })
    expect(s.kind).toBe('polygon')
    expect(s.radius).toBe(0)
    expect(s.count).toBe(4)
    expect(Array.from(s.vx)).toEqual([-1, 1, 1, -1])
    expect(Array.from(s.vy)).toEqual([-2, -2, 2, 2])
    expect(s.boundingRadius).toBeCloseTo(Math.sqrt(5), 15)
  })

  it('has outward normals on a hand-checked unit square: bottom, right, top, left', () => {
    const s = makeShape(SQUARE)
    // -0 for an axis-aligned component is arithmetically 0 and stable; normalise for the compare.
    const z = (v: number): number => (v === 0 ? 0 : v)
    expect(Array.from(s.nx).map(z)).toEqual([0, 1, 0, -1])
    expect(Array.from(s.ny).map(z)).toEqual([-1, 0, 1, 0])
    // Every normal is unit length and points away from the centroid (which is the origin here).
    for (let i = 0; i < s.count; i++) {
      // Math.abs, or the assertion is one-sided and a short normal passes it (D003.1).
      expect(Math.abs(Math.hypot(s.nx[i], s.ny[i]) - 1)).toBeLessThan(1e-12)
      const mx = (s.vx[i] + s.vx[(i + 1) % s.count]) / 2
      const my = (s.vy[i] + s.vy[(i + 1) % s.count]) / 2
      expect(mx * s.nx[i] + my * s.ny[i]).toBeGreaterThan(0)
    }
  })

  it('rejects a non-positive or non-finite extent with RangeError', () => {
    expect(() => makeShape({ kind: 'box', width: 0, height: 1 })).toThrow(RangeError)
    expect(() => makeShape({ kind: 'box', width: 1, height: -2 })).toThrow(RangeError)
    expect(() => makeShape({ kind: 'box', width: NaN, height: 1 })).toThrow(RangeError)
  })

  // D001. Finite extents whose *product* is not: the polygon path has always rejected a
  // non-finite area, and these two closed forms did not. Accepting them handed the broadphase a
  // shape with an infinite boundingRadius and the body store an infinite mass.
  it('rejects finite extents whose area overflows', () => {
    expect(() => makeShape({ kind: 'box', width: 1e200, height: 1e200 })).toThrow(RangeError)
    expect(() => makeShape({ kind: 'circle', radius: 1e200 })).toThrow(RangeError)
    // The boundary of the same check: 1e150² is still finite, so this one is a legal shape.
    expect(makeShape({ kind: 'circle', radius: 1e150 }).boundingRadius).toBe(1e150)
  })
})

describe('makeShape — polygon', () => {
  const tri: ShapeDesc = { kind: 'polygon', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }] }

  it('is centroid-relative and counter-clockwise', () => {
    const s = makeShape(tri)
    expect(s.count).toBe(3)
    // Centroid of the right triangle is (1/3, 1/3), so the vertices shift by -that.
    expect(s.vx[0]).toBeCloseTo(-1 / 3, 15)
    expect(s.vy[0]).toBeCloseTo(-1 / 3, 15)
    expect(signedArea2(s.vx, s.vy)).toBeGreaterThan(0)
    // The area-weighted centroid of the output is the origin.
    const back = massProps({
      kind: 'polygon',
      points: Array.from({ length: s.count }, (_, i) => ({ x: s.vx[i], y: s.vy[i] })),
    })
    expect(Math.abs(back.cx)).toBeLessThan(1e-12)
    expect(Math.abs(back.cy)).toBeLessThan(1e-12)
  })

  it('has unit outward normals and a convex CCW outline', () => {
    const s = makeShape(tri)
    for (let i = 0; i < s.count; i++) {
      const j = (i + 1) % s.count
      const k = (j + 1) % s.count
      expect(Math.abs(Math.hypot(s.nx[i], s.ny[i]) - 1)).toBeLessThan(1e-12)
      // Outward: the normal of edge i points away from the opposite vertex.
      const ex = s.vx[j] - s.vx[i], ey = s.vy[j] - s.vy[i]
      expect(ex * s.nx[i] + ey * s.ny[i]).toBeCloseTo(0, 12)
      expect((s.vx[k] - s.vx[i]) * s.nx[i] + (s.vy[k] - s.vy[i]) * s.ny[i]).toBeLessThan(0)
      // Convexity, as stated in the contract's invariants.
      const cr = (s.vx[j] - s.vx[i]) * (s.vy[k] - s.vy[j]) - (s.vy[j] - s.vy[i]) * (s.vx[k] - s.vx[j])
      expect(cr).toBeGreaterThanOrEqual(0)
    }
  })

  it('reverses a clockwise point list rather than rejecting it', () => {
    const cw: ShapeDesc = { kind: 'polygon', points: [{ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 0 }] }
    const s = makeShape(cw)
    expect(signedArea2(s.vx, s.vy)).toBeGreaterThan(0)
    // Same outline as the CCW triangle, as a set of vertices.
    const ccw = makeShape(tri)
    const key = (sh: typeof s) => Array.from({ length: sh.count }, (_, i) =>
      `${sh.vx[i].toFixed(12)},${sh.vy[i].toFixed(12)}`).sort().join(' ')
    expect(key(s)).toBe(key(ccw))
  })

  it('is a pure function of its argument', () => {
    const a = makeShape(tri), b = makeShape(tri)
    expect(Array.from(a.vx)).toEqual(Array.from(b.vx))
    expect(Array.from(a.ny)).toEqual(Array.from(b.ny))
    expect(a.boundingRadius).toBe(b.boundingRadius)
  })

  it('rejects each class of bad desc with RangeError', () => {
    const pts = (xs: number[][]) => xs.map(([x, y]) => ({ x, y }))
    // too few points
    expect(() => makeShape({ kind: 'polygon', points: pts([[0, 0], [1, 0]]) })).toThrow(RangeError)
    // over the 64-vertex cap (the warm-start key packs a 6-bit feature index)
    const circlePts = Array.from({ length: 65 }, (_, i) =>
      ({ x: Math.cos((i / 65) * Math.PI * 2), y: Math.sin((i / 65) * Math.PI * 2) }))
    expect(() => makeShape({ kind: 'polygon', points: circlePts })).toThrow(RangeError)
    expect(() => makeShape({ kind: 'polygon', points: circlePts.slice(0, 64) })).not.toThrow()
    // non-convex
    expect(() => makeShape({
      kind: 'polygon',
      points: pts([[0, 0], [2, 0], [2, 2], [1, 0.5], [0, 2]]),
    })).toThrow(RangeError)
    // zero area (collinear)
    expect(() => makeShape({ kind: 'polygon', points: pts([[0, 0], [1, 1], [2, 2]]) })).toThrow(RangeError)
    // repeated point => zero-length edge
    expect(() => makeShape({ kind: 'polygon', points: pts([[0, 0], [1, 0], [1, 0], [0, 1]]) })).toThrow(RangeError)
    // non-finite coordinate
    expect(() => makeShape({ kind: 'polygon', points: pts([[0, 0], [NaN, 0], [0, 1]]) })).toThrow(RangeError)
    expect(() => makeShape({ kind: 'polygon', points: pts([[0, 0], [Infinity, 0], [0, 1]]) })).toThrow(RangeError)
  })

  it('accepts a 64-vertex polygon with 64 unit normals', () => {
    const p = Array.from({ length: 64 }, (_, i) =>
      ({ x: Math.cos((i / 64) * Math.PI * 2), y: Math.sin((i / 64) * Math.PI * 2) }))
    const s = makeShape({ kind: 'polygon', points: p })
    expect(s.count).toBe(64)
    for (let i = 0; i < 64; i++) expect(Math.abs(Math.hypot(s.nx[i], s.ny[i]) - 1)).toBeLessThan(1e-12)
  })
})

describe('shapeAabb', () => {
  it('bounds a circle by its radius about the centre of mass', () => {
    const s = makeShape({ kind: 'circle', radius: 2 })
    expect(shapeAabb(s, 3, -1, 1.1)).toEqual({ minX: 1, minY: -3, maxX: 5, maxY: 1 })
  })

  it('bounds an unrotated box tightly', () => {
    const s = makeShape({ kind: 'box', width: 2, height: 4 })
    expect(shapeAabb(s, 0, 0, 0)).toEqual({ minX: -1, minY: -2, maxX: 1, maxY: 2 })
  })

  it('grows a square rotated by 45 degrees to its diagonal', () => {
    const s = makeShape(SQUARE)
    const a = shapeAabb(s, 0, 0, Math.PI / 4)
    const d = Math.SQRT2
    expect(a.maxX).toBeCloseTo(d, 12)
    expect(a.minX).toBeCloseTo(-d, 12)
    expect(a.maxY).toBeCloseTo(d, 12)
    expect(a.minY).toBeCloseTo(-d, 12)
  })

  it('translates with the centre of mass', () => {
    const s = makeShape(SQUARE)
    const a = shapeAabb(s, 10, -5, 0)
    expect(a).toEqual({ minX: 9, minY: -6, maxX: 11, maxY: -4 })
  })
})
