import { describe, expect, it } from 'vitest'
import { massProps } from '../../../src/core/shapes/massprops'
import type { ShapeDesc } from '../../../src/core/types'

const pts = (xs: number[][]): ShapeDesc => ({ kind: 'polygon', points: xs.map(([x, y]) => ({ x, y })) })

describe('massProps — closed forms', () => {
  it('disc: area = pi r^2 and I = m r^2 / 2 for unit density', () => {
    const r = 2
    const m = massProps({ kind: 'circle', radius: r })
    expect(m.area).toBeCloseTo(Math.PI * r * r, 12)
    expect(m.cx).toBe(0)
    expect(m.cy).toBe(0)
    expect(m.unitInertia).toBeCloseTo(0.5 * Math.PI * r * r * r * r, 12)
  })

  it('rectangle: area = w h and I = m (w^2 + h^2) / 12', () => {
    const m = massProps({ kind: 'box', width: 3, height: 2 })
    expect(m.area).toBe(6)
    expect(m.unitInertia).toBeCloseTo(6 * (9 + 4) / 12, 12)
    expect(m.cx).toBe(0)
    expect(m.cy).toBe(0)
  })

  it('a 4-point polygon agrees with the box closed form', () => {
    const asPoly = massProps(pts([[-1.5, -1], [1.5, -1], [1.5, 1], [-1.5, 1]]))
    const asBox = massProps({ kind: 'box', width: 3, height: 2 })
    expect(asPoly.area).toBeCloseTo(asBox.area, 12)
    expect(asPoly.unitInertia).toBeCloseTo(asBox.unitInertia, 12)
    expect(Math.abs(asPoly.cx)).toBeLessThan(1e-15)
    expect(Math.abs(asPoly.cy)).toBeLessThan(1e-15)
  })

  it('unit right triangle: area 1/2, centroid (1/3,1/3), I about the centroid 1/18', () => {
    const m = massProps(pts([[0, 0], [1, 0], [0, 1]]))
    expect(m.area).toBeCloseTo(0.5, 15)
    expect(m.cx).toBeCloseTo(1 / 3, 15)
    expect(m.cy).toBeCloseTo(1 / 3, 15)
    expect(m.unitInertia).toBeCloseTo(1 / 18, 15)
  })

  it('a many-sided regular polygon converges on the disc', () => {
    const r = 1.5, n = 64
    const p = Array.from({ length: n }, (_, i) =>
      [r * Math.cos((i / n) * Math.PI * 2), r * Math.sin((i / n) * Math.PI * 2)])
    const m = massProps(pts(p))
    // An inscribed n-gon undershoots the disc by ~(2pi/n)^2/6, which is 0.16% at n = 64.
    const discArea = Math.PI * r * r
    expect(m.area / discArea).toBeGreaterThan(0.995)
    expect(m.area / discArea).toBeLessThan(1)
    expect(m.unitInertia / (0.5 * discArea * r * r)).toBeGreaterThan(0.99)
    expect(m.unitInertia / (0.5 * discArea * r * r)).toBeLessThan(1)
  })

  it('reports positive area and the same centroid for a clockwise point list', () => {
    const ccw = massProps(pts([[0, 0], [2, 0], [0, 1]]))
    const cw = massProps(pts([[0, 0], [0, 1], [2, 0]]))
    expect(ccw.area).toBeGreaterThan(0)
    expect(cw.area).toBeCloseTo(ccw.area, 15)
    expect(cw.unitInertia).toBeGreaterThan(0)
    expect(cw.unitInertia).toBeCloseTo(ccw.unitInertia, 15)
    expect(cw.cx).toBeCloseTo(ccw.cx, 15)
    expect(cw.cy).toBeCloseTo(ccw.cy, 15)
  })

  it('is translation-equivariant in the centroid and invariant in area and inertia', () => {
    const base = pts([[0, 0], [2, 0], [0, 1]])
    const far = pts([[100, -50], [102, -50], [100, -49]])
    const a = massProps(base), b = massProps(far)
    expect(b.area).toBeCloseTo(a.area, 12)
    expect(b.unitInertia).toBeCloseTo(a.unitInertia, 12)
    expect(b.cx - 100).toBeCloseTo(a.cx, 11)
    expect(b.cy + 50).toBeCloseTo(a.cy, 11)
  })

  it('reports zero area for a degenerate point list instead of NaN', () => {
    const m = massProps(pts([[0, 0], [1, 1], [2, 2]]))
    expect(m.area).toBe(0)
    expect(Number.isNaN(m.cx)).toBe(false)
    expect(Number.isNaN(m.unitInertia)).toBe(false)
  })
})
