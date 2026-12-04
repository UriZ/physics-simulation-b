/**
 * Circle against a polygon, in both argument orders.
 *
 * The reference box is a 1x1 box at the origin, so after `makeShape` its vertices are
 * `v0 (-0.5,-0.5) v1 (0.5,-0.5) v2 (0.5,0.5) v3 (-0.5,0.5)` and its outward edge normals are
 * `n0 (0,-1) n1 (1,0) n2 (0,1) n3 (-1,0)` (edge i runs from vertex i to i+1).
 *
 * The three hand-derived cases, all with a radius-0.5 circle:
 *
 *  - **face**, centre (0, 0.9). Only the top face has a positive separation: 0.9 - 0.5 = 0.4.
 *    The centre projects inside that face's span, so `n = n2 = (0,1)`, `sep = 0.4 - 0.5 = -0.1`,
 *    and the point is mid-way between the face (y = 0.5) and the circle's surface (y = 0.4),
 *    i.e. (0, 0.45).
 *  - **vertex**, centre (0.75, 0.75). The right and top faces tie at 0.25, and the centre
 *    projects past the end of both, into vertex v2's region. |c - v2| = 0.25*sqrt(2) = 0.353553,
 *    so `sep = 0.353553 - 0.5 = -0.146447`, `n = (1,1)/sqrt(2)`, and the point is mid-way
 *    between v2 and (c - n*0.5).
 *  - **boundary**, centre (0.5, 0.9). Exactly on the dividing line between v2's vertex region
 *    and the top face's region: the vertex-to-centre direction *is* (0,1) there, so the answer
 *    has to be numerically identical to the face case. That continuity is the point of the test.
 */
import { describe, expect, it } from 'vitest'
import { makeShape } from '../../../src/core/shapes/shape'
import { COLLIDE } from '../../../src/core/collide/tuning'
import { createManifold } from '../../../src/core/collide/manifold'
import { collideCirclePolygon, collidePolygonCircle } from '../../../src/core/collide/narrowphase'

const BOX = makeShape({ kind: 'box', width: 1, height: 1 })
const C05 = makeShape({ kind: 'circle', radius: 0.5 })

/** fid = (refIsB << 12) | (refFeature << 6) | incidentFeature; 0 = face region, 1 = vertex. */
const fid = (refIsB: boolean, feature: number, tag: number): number =>
  (refIsB ? 1 << 12 : 0) | (feature << 6) | tag

describe('collidePolygonCircle — face region', () => {
  it('circle above a box face: n = (0,1), sep = -0.1, point (0, 0.45)', () => {
    const m = createManifold()
    expect(collidePolygonCircle(BOX, 0, 0, 0, C05, 0, 0.9, m)).toBe(true)
    expect(m.count).toBe(1)
    expect(m.nx).toBeCloseTo(0, 15)
    expect(m.ny).toBeCloseTo(1, 15)
    expect(m.sep[0]).toBeCloseTo(-0.1, 14)
    expect(m.px[0]).toBeCloseTo(0, 15)
    expect(m.py[0]).toBeCloseTo(0.45, 15)
    // reference feature is edge 2 (the top face), the circle contributes the face tag
    expect(m.fid[0]).toBe(fid(false, 2, 0))
  })

  it('keeps the face answer through a 90 degree rotation of the polygon', () => {
    const m = createManifold()
    // R(+90 deg) maps edge 1's local normal (1,0) to (0,1), so edge 1 is now the top face.
    expect(collidePolygonCircle(BOX, 0, 0, Math.PI / 2, C05, 0, 0.9, m)).toBe(true)
    expect(m.nx).toBeCloseTo(0, 12)
    expect(m.ny).toBeCloseTo(1, 12)
    expect(m.sep[0]).toBeCloseTo(-0.1, 12)
    expect(m.py[0]).toBeCloseTo(0.45, 12)
    expect(m.fid[0]).toBe(fid(false, 1, 0))
  })
})

describe('collidePolygonCircle — vertex region', () => {
  it('circle off a box corner: n = (1,1)/sqrt(2), sep = 0.25*sqrt(2) - 0.5', () => {
    const m = createManifold()
    expect(collidePolygonCircle(BOX, 0, 0, 0, C05, 0.75, 0.75, m)).toBe(true)
    expect(m.count).toBe(1)
    expect(m.nx).toBeCloseTo(Math.SQRT1_2, 15)
    expect(m.ny).toBeCloseTo(Math.SQRT1_2, 15)
    expect(m.sep[0]).toBeCloseTo(0.25 * Math.SQRT2 - 0.5, 15)
    // mid-way between v2 = (0.5,0.5) and c - n*r
    const surfaceB = 0.75 - Math.SQRT1_2 * 0.5
    expect(m.px[0]).toBeCloseTo((0.5 + surfaceB) / 2, 15)
    expect(m.py[0]).toBeCloseTo((0.5 + surfaceB) / 2, 15)
    // keyed on vertex 2, not on whichever of its two edges won the argmax
    expect(m.fid[0]).toBe(fid(false, 2, 1))
  })

  it('returns false when a corner contact is just past the speculative margin', () => {
    const m = createManifold()
    // |(0.9,0.9) - (0.5,0.5)| = 0.4*sqrt(2) = 0.56569, sep = 0.06569 > 0.04
    expect(collidePolygonCircle(BOX, 0, 0, 0, C05, 0.9, 0.9, m)).toBe(false)
    expect(m.count).toBe(0)
  })
})

describe('collidePolygonCircle — exactly on the face/vertex boundary', () => {
  it('gives the face answer: the vertex direction is the face normal there', () => {
    const m = createManifold()
    expect(collidePolygonCircle(BOX, 0, 0, 0, C05, 0.5, 0.9, m)).toBe(true)
    expect(m.count).toBe(1)
    expect(m.nx).toBeCloseTo(0, 15)
    expect(m.ny).toBeCloseTo(1, 15)
    expect(m.sep[0]).toBeCloseTo(-0.1, 14)
    expect(m.px[0]).toBeCloseTo(0.5, 15)
    expect(m.py[0]).toBeCloseTo(0.45, 15)
    // the region it resolved into is the vertex one, so the tag differs from the face case
    expect(m.fid[0]).toBe(fid(false, 2, 1))
  })
})

describe('collidePolygonCircle — centre inside the polygon', () => {
  it('uses the shallowest face and produces no NaN', () => {
    const m = createManifold()
    const c02 = makeShape({ kind: 'circle', radius: 0.2 })
    // centre (0.1, 0): nearest face is the right one at x = 0.5, 0.4 away. sep = -0.4 - 0.2.
    expect(collidePolygonCircle(BOX, 0, 0, 0, c02, 0.1, 0, m)).toBe(true)
    expect(m.nx).toBeCloseTo(1, 15)
    expect(m.ny).toBeCloseTo(0, 15)
    expect(m.sep[0]).toBeCloseTo(-0.6, 15)
    // mid-way between the face (0.5,0) and the circle's near surface (-0.1,0)
    expect(m.px[0]).toBeCloseTo(0.2, 15)
    expect(m.py[0]).toBeCloseTo(0, 15)
    expect(m.fid[0]).toBe(fid(false, 1, 0))
  })
})

describe('collidePolygonCircle — degenerate', () => {
  it('returns false with the centre exactly on a vertex', () => {
    const m = createManifold()
    const c03 = makeShape({ kind: 'circle', radius: 0.3 })
    expect(collidePolygonCircle(BOX, 0, 0, 0, c03, 0.5, 0.5, m)).toBe(false)
    expect(m.count).toBe(0)
    expect(Number.isNaN(m.nx)).toBe(false)
    expect(Number.isNaN(m.ny)).toBe(false)
  })

  it('stays finite with the centre a rounding error away from a rotated vertex', () => {
    const m = createManifold()
    const c03 = makeShape({ kind: 'circle', radius: 0.3 })
    // Exactly on a vertex is only reachable at angle 0: rotating the vertex out to world space
    // and unrotating it inside the function does not round-trip bit-exactly, so the local-frame
    // distance here is ~1e-17 rather than 0. The guard that matters is that the normal stays
    // unit length and nothing becomes NaN.
    const ang = 0.7
    const vx = Math.cos(ang) * 0.5 - Math.sin(ang) * 0.5
    const vy = Math.sin(ang) * 0.5 + Math.cos(ang) * 0.5
    expect(collidePolygonCircle(BOX, 0, 0, ang, c03, vx, vy, m)).toBe(true)
    expect(Math.abs(Math.hypot(m.nx, m.ny) - 1)).toBeLessThan(1e-9)
    expect(Number.isNaN(m.sep[0])).toBe(false)
    expect(m.sep[0]).toBeCloseTo(-0.3, 9)
  })

  it('returns false when far apart, without touching the manifold', () => {
    const m = createManifold()
    expect(collidePolygonCircle(BOX, 0, 0, 0, C05, 0, 5, m)).toBe(false)
    expect(m.count).toBe(0)
  })
})

describe('collideCirclePolygon — the circle is A', () => {
  it('describes the same geometry with the normal flipped and refIsB set', () => {
    const poly = createManifold()
    const circ = createManifold()
    expect(collidePolygonCircle(BOX, 0, 0, 0, C05, 0, 0.9, poly)).toBe(true)
    expect(collideCirclePolygon(C05, 0, 0.9, BOX, 0, 0, 0, circ)).toBe(true)

    expect(circ.nx).toBeCloseTo(-poly.nx, 15)
    expect(circ.ny).toBeCloseTo(-poly.ny, 15)
    expect(circ.ny).toBeCloseTo(-1, 15)
    expect(circ.count).toBe(poly.count)
    expect(circ.sep[0]).toBe(poly.sep[0])
    expect(circ.px[0]).toBe(poly.px[0])
    expect(circ.py[0]).toBe(poly.py[0])
    // same features, but the reference polygon is now B
    expect(circ.fid[0]).toBe(fid(true, 2, 0))
    expect(circ.fid[0]).toBe(poly.fid[0] | (1 << 12))
  })

  it('keeps fid inside the 13-bit budget for the highest legal feature index', () => {
    const m = createManifold()
    // a 64-gon is the vertex cap; its top face region gives the largest plausible refFeature
    const pts: { x: number; y: number }[] = []
    for (let i = 0; i < 64; i++) {
      const t = (i / 64) * Math.PI * 2
      pts.push({ x: Math.cos(t), y: Math.sin(t) })
    }
    const ngon = makeShape({ kind: 'polygon', points: pts })
    expect(collideCirclePolygon(C05, 0, 1.4, ngon, 0, 0, 0, m)).toBe(true)
    expect(m.fid[0]).toBeGreaterThanOrEqual(1 << 12)
    expect(m.fid[0]).toBeLessThan(1 << 13)
  })
})

describe('circle–polygon — normal is unit length and points A -> B', () => {
  it('holds over a sweep of angles and offsets', () => {
    const m = createManifold()
    for (let k = 0; k < 64; k++) {
      const ang = (k / 64) * Math.PI * 2
      const d = 0.75
      const cx = Math.cos(ang) * d, cy = Math.sin(ang) * d
      if (collidePolygonCircle(BOX, 0, 0, 0.31, C05, cx, cy, m)) {
        expect(Math.abs(Math.hypot(m.nx, m.ny) - 1)).toBeLessThan(1e-9)
        // the circle is outside the box here, so A -> B must have a positive radial component
        expect(m.nx * cx + m.ny * cy).toBeGreaterThan(0)
        expect(m.sep[0]).toBeLessThanOrEqual(COLLIDE.speculativeMargin)
      }
    }
  })
})
