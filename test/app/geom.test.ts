/**
 * The app's geometry mirror, checked against the core where it has to agree with it.
 *
 * `geom.ts` duplicates arithmetic that lives inside `src/core/shapes/`, because §1.3 makes those
 * modules private and the app needs the same numbers to draw, pick and convert a mass. The one
 * place the duplication is *load-bearing* is `shapeArea`: the inspector turns a mass the user
 * typed into a density the core multiplies by **its** area, so if the two formulas disagree the
 * mass box silently lies. That is tested here through the public API — add a body at density 1
 * and the core's reported mass must be the app's area.
 */
import { describe, expect, it } from 'vitest'
import type { ShapeDesc } from '../../src/core'
import { createWorld, createWorldImpl } from '../../src/core'
import {
  boundingRadius, boxPoints, centroid, containsPoint, localPoints, regularPolygon, shapeArea,
  signedArea2, worldAabb,
} from '../../src/app/geom'

const SHAPES: ShapeDesc[] = [
  { kind: 'circle', radius: 0.5 },
  { kind: 'circle', radius: 2.25 },
  { kind: 'box', width: 1, height: 1 },
  { kind: 'box', width: 3.5, height: 0.25 },
  { kind: 'polygon', points: regularPolygon(3, 1) },
  { kind: 'polygon', points: regularPolygon(5, 0.8) },
  { kind: 'polygon', points: regularPolygon(8, 1.7) },
  // An off-centre polygon: the case where origin and centroid differ, which is the one that
  // breaks naive assumptions elsewhere in this codebase.
  { kind: 'polygon', points: [{ x: 1, y: 1 }, { x: 3, y: 1 }, { x: 3, y: 2 }, { x: 1, y: 2 }] },
]

describe('shapeArea', () => {
  it('agrees with the core: mass at density 1 is the area', () => {
    const world = createWorld()
    for (const shape of SHAPES) {
      const id = world.addBody({ shape, position: { x: 0, y: 0 }, density: 1 })
      expect(id, `core rejected ${shape.kind}`).not.toBe('')
      const body = world.getBody(id)
      expect(body).toBeDefined()
      // `toBeCloseTo(…, 12)` rather than `toBe`: both sides compute the same formula but not
      // necessarily in the same operation order, and an ULP difference here means nothing.
      expect(body?.mass).toBeCloseTo(shapeArea(shape), 12)
    }
  })

  it('scales a mass edit correctly through the core', () => {
    // The inspector's actual conversion: mass -> density -> the core's mass.
    const world = createWorldImpl()
    for (const shape of SHAPES) {
      const id = world.addBody({ shape, position: { x: 0, y: 0 } })
      const wanted = 7.25
      const area = shapeArea(shape)
      expect(area).toBeGreaterThan(0)
      expect(world.editBody(id, { density: wanted / area })).toBe(true)
      expect(world.getBody(id)?.mass).toBeCloseTo(wanted, 10)
    }
  })
})

describe('signedArea2 and regularPolygon', () => {
  it('generates counter-clockwise rings, which is what §2 requires', () => {
    for (let n = 3; n <= 12; n++) {
      expect(signedArea2(regularPolygon(n, 1))).toBeGreaterThan(0)
    }
  })

  it('clamps the side count rather than producing a degenerate shape', () => {
    expect(regularPolygon(0, 1)).toHaveLength(3)
    expect(regularPolygon(2, 1)).toHaveLength(3)
    expect(regularPolygon(99, 1)).toHaveLength(12)
    expect(regularPolygon(5.4, 1)).toHaveLength(5)
  })

  it('puts the first vertex at the requested phase', () => {
    const pts = regularPolygon(4, 2, 0)
    expect(pts[0].x).toBeCloseTo(2, 12)
    expect(pts[0].y).toBeCloseTo(0, 12)
  })

  it('boxPoints winds counter-clockwise', () => {
    expect(signedArea2(boxPoints(2, 3))).toBeCloseTo(12, 12)
  })
})

describe('centroid', () => {
  it('is the origin for a regular polygon and the middle for an offset box', () => {
    const regular = centroid(regularPolygon(7, 1.3))
    expect(regular.x).toBeCloseTo(0, 10)
    expect(regular.y).toBeCloseTo(0, 10)

    const offset = centroid([{ x: 1, y: 1 }, { x: 3, y: 1 }, { x: 3, y: 2 }, { x: 1, y: 2 }])
    expect(offset.x).toBeCloseTo(2, 12)
    expect(offset.y).toBeCloseTo(1.5, 12)
  })

  it('does not divide by zero on a degenerate ring', () => {
    const c = centroid([{ x: 4, y: 5 }, { x: 4, y: 5 }, { x: 4, y: 5 }])
    expect(Number.isFinite(c.x) && Number.isFinite(c.y)).toBe(true)
  })

  it('returns the origin for an empty ring', () => {
    expect(centroid([])).toEqual({ x: 0, y: 0 })
  })
})

describe('containsPoint', () => {
  it('hits and misses a circle', () => {
    const shape: ShapeDesc = { kind: 'circle', radius: 1 }
    expect(containsPoint(shape, { x: 0, y: 0 }, 0, { x: 0.9, y: 0 })).toBe(true)
    expect(containsPoint(shape, { x: 0, y: 0 }, 0, { x: 1.1, y: 0 })).toBe(false)
    expect(containsPoint(shape, { x: 0, y: 0 }, 0, { x: 1.1, y: 0 }, 0.2)).toBe(true)
  })

  it('respects a box rotation', () => {
    const shape: ShapeDesc = { kind: 'box', width: 2, height: 0.2 }
    // Along the long axis before rotating, across it after a quarter turn.
    expect(containsPoint(shape, { x: 0, y: 0 }, 0, { x: 0.9, y: 0 })).toBe(true)
    expect(containsPoint(shape, { x: 0, y: 0 }, Math.PI / 2, { x: 0.9, y: 0 })).toBe(false)
    expect(containsPoint(shape, { x: 0, y: 0 }, Math.PI / 2, { x: 0, y: 0.9 })).toBe(true)
  })

  it('handles a translated and rotated polygon', () => {
    const shape: ShapeDesc = { kind: 'polygon', points: regularPolygon(6, 1) }
    expect(containsPoint(shape, { x: 10, y: -5 }, 0.7, { x: 10, y: -5 })).toBe(true)
    expect(containsPoint(shape, { x: 10, y: -5 }, 0.7, { x: 12, y: -5 })).toBe(false)
  })

  it('works on a clockwise point list too', () => {
    // `makeShape` reverses a clockwise list, but a desc the app cached may still be clockwise,
    // so the winding is derived from the ring rather than assumed.
    const ccw = regularPolygon(5, 1)
    const cw: ShapeDesc = { kind: 'polygon', points: [...ccw].reverse() }
    expect(containsPoint(cw, { x: 0, y: 0 }, 0, { x: 0, y: 0 })).toBe(true)
    expect(containsPoint(cw, { x: 0, y: 0 }, 0, { x: 5, y: 5 })).toBe(false)
  })

  it('places an off-centre polygon relative to the body origin, not its centroid', () => {
    const shape: ShapeDesc = {
      kind: 'polygon',
      points: [{ x: 1, y: 1 }, { x: 3, y: 1 }, { x: 3, y: 2 }, { x: 1, y: 2 }],
    }
    // The origin is at (0,0), so the shape covers x 1..3, y 1..2.
    expect(containsPoint(shape, { x: 0, y: 0 }, 0, { x: 2, y: 1.5 })).toBe(true)
    expect(containsPoint(shape, { x: 0, y: 0 }, 0, { x: 0, y: 0 })).toBe(false)
  })
})

describe('worldAabb', () => {
  it('is tight for a circle at any angle', () => {
    const r = worldAabb({ kind: 'circle', radius: 1.5 }, { x: 2, y: -3 }, 1.234)
    expect(r.minX).toBeCloseTo(0.5, 12)
    expect(r.maxX).toBeCloseTo(3.5, 12)
    expect(r.minY).toBeCloseTo(-4.5, 12)
    expect(r.maxY).toBeCloseTo(-1.5, 12)
  })

  it('grows a box rotated 45 degrees by root two', () => {
    const r = worldAabb({ kind: 'box', width: 2, height: 2 }, { x: 0, y: 0 }, Math.PI / 4)
    expect(r.maxX - r.minX).toBeCloseTo(2 * Math.SQRT2, 10)
    expect(r.maxY - r.minY).toBeCloseTo(2 * Math.SQRT2, 10)
  })
})

describe('localPoints and boundingRadius', () => {
  it('reports no vertices for a circle', () => {
    expect(localPoints({ kind: 'circle', radius: 1 })).toBeNull()
    expect(boundingRadius({ kind: 'circle', radius: 1.25 })).toBeCloseTo(1.25, 12)
  })

  it('measures a box corner', () => {
    expect(boundingRadius({ kind: 'box', width: 6, height: 8 })).toBeCloseTo(5, 12)
  })
})
