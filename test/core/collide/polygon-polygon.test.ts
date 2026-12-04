/**
 * Polygon–polygon SAT with clipped manifolds.
 *
 * A 1x1 box at the origin has vertices `v0 (-0.5,-0.5) v1 (0.5,-0.5) v2 (0.5,0.5) v3 (-0.5,0.5)`
 * and outward edge normals `n0 (0,-1) n1 (1,0) n2 (0,1) n3 (-1,0)`.
 *
 * Hand-derived case 1 — **two axis-aligned unit boxes overlapping by 0.2 in Y.** A at (0,0),
 * B at (0,0.8). Along A's top face the deepest point of B is its bottom face at y = 0.3, so
 * `sepA = 0.3 - 0.5 = -0.2`; along B's bottom face the deepest point of A is its top face at
 * y = 0.5, so `sepB = -0.2` as well — an *exact* tie, which the `0.1 * linearSlop` bias resolves
 * in A's favour. Reference face is A's edge 2, incident face is B's edge 0. Neither endpoint of
 * B's bottom face lies outside A's top face span, so nothing is clipped and both endpoints
 * survive: points (-0.5, 0.4) and (0.5, 0.4) — mid-way between y = 0.3 and y = 0.5 — both with
 * `sep = -0.2` and `n = (0,1)`.
 *
 * Hand-derived case 2 — **a box rotated 45 degrees resting on a box corner.** A is the 1x1 box at
 * the origin (top face at y = 0.5); B is a 1x1 box at 45 degrees whose half-diagonal is
 * `sqrt(0.5) = 0.7071068`, centred at `y = 0.4 + sqrt(0.5)` so its bottom vertex sits at
 * y = 0.4, i.e. 0.1 inside A. `sepA = -0.1` via A's top face; B's best face is one of its two
 * lower ones at `-0.4243`, so A is the reference. Clipping B's lower face against A's top face
 * leaves one endpoint at the bottom vertex (0, 0.4) with `sep = -0.1` and one at (0.5, 0.9) with
 * `sep = +0.4`, which is past the speculative margin and dropped — **a 1-point manifold** at
 * (0, 0.45).
 */
import { describe, expect, it } from 'vitest'
import { makeShape } from '../../../src/core/shapes/shape'
import { COLLIDE } from '../../../src/core/collide/tuning'
import { createManifold } from '../../../src/core/collide/manifold'
import { collidePolygonPolygon } from '../../../src/core/collide/narrowphase'

const BOX = makeShape({ kind: 'box', width: 1, height: 1 })
const WIDE = makeShape({ kind: 'box', width: 2, height: 1 })
/** 2 x 0.5, so rotating it a quarter turn makes a *different* box: 0.5 wide and 2 tall. */
const TALL = makeShape({ kind: 'box', width: 2, height: 0.5 })
/** Triangle (-0.5,0) (0.5,0) (0,1); centroid (0, 1/3), so its base sits at local y = -1/3. */
const TRI = makeShape({ kind: 'polygon', points: [{ x: -0.5, y: 0 }, { x: 0.5, y: 0 }, { x: 0, y: 1 }] })

/** fid = (refIsB << 12) | (refFeature << 6) | incidentFeature. */
const fid = (refIsB: boolean, ref: number, inc: number): number =>
  (refIsB ? 1 << 12 : 0) | (ref << 6) | inc

/** The manifold's points as [x, y] pairs sorted by x, so point order never decides a test. */
function pointsByX(m: { count: number; px: Float64Array; py: Float64Array }): number[][] {
  const out: number[][] = []
  for (let k = 0; k < m.count; k++) out.push([m.px[k], m.py[k]])
  return out.sort((p, q) => p[0] - q[0])
}

describe('collidePolygonPolygon — two unit boxes overlapping 0.2 in Y', () => {
  it('is a 2-point manifold with n = (0,1), both sep = -0.2, points at x = -+0.5, y = 0.4', () => {
    const m = createManifold()
    expect(collidePolygonPolygon(BOX, 0, 0, 0, BOX, 0, 0.8, 0, m)).toBe(true)
    expect(m.count).toBe(2)
    expect(m.nx).toBeCloseTo(0, 15)
    expect(m.ny).toBeCloseTo(1, 15)
    expect(m.sep[0]).toBeCloseTo(-0.2, 14)
    expect(m.sep[1]).toBeCloseTo(-0.2, 14)
    const p = pointsByX(m)
    expect(p[0][0]).toBeCloseTo(-0.5, 15)
    expect(p[0][1]).toBeCloseTo(0.4, 15)
    expect(p[1][0]).toBeCloseTo(0.5, 15)
    expect(p[1][1]).toBeCloseTo(0.4, 15)
  })

  it('flips the normal to (0,-1) when the upper box is A', () => {
    const m = createManifold()
    expect(collidePolygonPolygon(BOX, 0, 0.8, 0, BOX, 0, 0, 0, m)).toBe(true)
    expect(m.count).toBe(2)
    expect(m.nx).toBeCloseTo(0, 15)
    expect(m.ny).toBeCloseTo(-1, 15)
    expect(m.sep[0]).toBeCloseTo(-0.2, 14)
    const p = pointsByX(m)
    expect(p[0][0]).toBeCloseTo(-0.5, 15)
    expect(p[0][1]).toBeCloseTo(0.4, 15)
    expect(p[1][0]).toBeCloseTo(0.5, 15)
    expect(p[1][1]).toBeCloseTo(0.4, 15)
  })

  it('has distinct feature ids built from the reference and incident face indices', () => {
    const m = createManifold()
    collidePolygonPolygon(BOX, 0, 0, 0, BOX, 0, 0.8, 0, m)
    // A's edge 2 is the reference; B's incident face is edge 0, whose endpoints are vertices 0, 1
    expect(m.fid[0]).toBe(fid(false, 2, 0))
    expect(m.fid[1]).toBe(fid(false, 2, 1))
    expect(m.fid[0]).not.toBe(m.fid[1])
    expect(m.fid[0]).toBeLessThan(1 << 13)
    expect(m.fid[1]).toBeLessThan(1 << 13)
  })

  /**
   * The configuration above has `ie = 0, ie2 = 1`, which is also what the output slot counter
   * `c` happens to be — so it cannot tell the contract's feature index from array order
   * (D008). Here the incident face is **edge 3**: `TALL` turned a quarter turn is 0.5 wide and
   * 2 tall, and the local normal that rotates onto the world `(0,-1)` its contact needs is
   * `n3 = (-1,0)`, the left face. Its endpoints are vertices 3 and 0, in that order, so the
   * incident halves are `3` then `0` where array order would give `0` then `1`.
   *
   * B spans y in [0.49, 2.49] and x in [-0.25, 0.25]; A's top face is at y = 0.5, so both
   * separations are -0.01, an exact tie the bias resolves in A's favour, and the incident edge
   * sits wholly inside A's top face span so neither endpoint is clipped.
   */
  it('builds the incident half from the vertex index, at a pose where that is not slot 0', () => {
    const m = createManifold()
    expect(collidePolygonPolygon(BOX, 0, 0, 0, TALL, 0, 1.49, Math.PI / 2, m)).toBe(true)
    expect(m.count).toBe(2)
    expect(m.sep[0]).toBeCloseTo(-0.01, 14)
    expect(m.sep[1]).toBeCloseTo(-0.01, 14)
    expect(m.fid[0]).toBe(fid(false, 2, 3))
    expect(m.fid[1]).toBe(fid(false, 2, 0))
  })

  it('keeps both feature ids across steps while the pair settles', () => {
    const m = createManifold()
    collidePolygonPolygon(BOX, 0, 0, 0, BOX, 0, 0.8, 0, m)
    const first = [m.fid[0], m.fid[1]]
    // a second "step": the resting box has crept down a fraction of a millimetre
    collidePolygonPolygon(BOX, 0, 0, 0, BOX, 0, 0.7996, 0, m)
    expect([m.fid[0], m.fid[1]]).toEqual(first)
    // and drifted sideways a little
    collidePolygonPolygon(BOX, 0, 0, 0, BOX, 0.002, 0.7996, 0, m)
    expect([m.fid[0], m.fid[1]]).toEqual(first)
  })
})

describe('collidePolygonPolygon — box rotated 45 degrees on a box corner', () => {
  it('is a 1-point manifold: the second clipped point is past the margin', () => {
    const m = createManifold()
    const cy = 0.4 + Math.SQRT1_2
    expect(collidePolygonPolygon(BOX, 0, 0, 0, BOX, 0, cy, Math.PI / 4, m)).toBe(true)
    expect(m.count).toBe(1)
    expect(m.nx).toBeCloseTo(0, 12)
    expect(m.ny).toBeCloseTo(1, 12)
    expect(m.sep[0]).toBeCloseTo(-0.1, 12)
    expect(m.px[0]).toBeCloseTo(0, 12)
    expect(m.py[0]).toBeCloseTo(0.45, 12)
    // A's top face is the reference; the surviving endpoint is B's vertex 0, the bottom corner.
    // Both of B's lower faces are equally anti-parallel to the reference normal and both have
    // vertex 0 as an endpoint, so the id does not depend on which one wins the tie.
    expect(m.fid[0]).toBe(fid(false, 2, 0))
  })
})

describe('collidePolygonPolygon — clipping', () => {
  it('clips the incident face against the reference face span', () => {
    const m = createManifold()
    // A is 2x1 at the origin: top face spans x in [-1, 1]. B is 1x1 at (0.8, 0.9): bottom face
    // spans [0.3, 1.3] at y = 0.4. The right end is clipped to x = 1.
    expect(collidePolygonPolygon(WIDE, 0, 0, 0, BOX, 0.8, 0.9, 0, m)).toBe(true)
    expect(m.count).toBe(2)
    const p = pointsByX(m)
    expect(p[0][0]).toBeCloseTo(0.3, 15)
    expect(p[1][0]).toBeCloseTo(1, 15)
    expect(p[0][1]).toBeCloseTo(0.45, 15)
    expect(p[1][1]).toBeCloseTo(0.45, 15)
    expect(m.sep[0]).toBeCloseTo(-0.1, 14)
    expect(m.sep[1]).toBeCloseTo(-0.1, 14)
  })

  /**
   * Both side-plane rejections, which until D010 rested on inspection alone: the incident edge
   * can lie *entirely* past one end of the reference face span while the SAT separations are
   * still inside the margin, and then there is no contact at all.
   *
   * First case, hand-derived: B is the unit box at 45 degrees (half-diagonal 0.70711) centred
   * at (0.51, 1.23), so its bottom corner is at (0.51, 0.52289) — 0.0229 above A's top face,
   * inside the 0.04 margin, but 0.01 past the x = 0.5 end of it. A's top face is the reference
   * (the two separations, 0.022893 and 0.023259, differ by less than the bias), the incident
   * face is B's edge 0 running from (0.51, 0.52289) up to (1.2171, 1.23), and both endpoints
   * are on the far side of the first side plane: `d0 = -0.01`, `d1 = -0.717`.
   *
   * Second case, 0.01 m lower: the separations now differ by 0.0033, which is past the bias, so
   * B's edge 3 becomes the reference and A's edge 1 the incident face — and that pair is
   * rejected by the *second* side plane instead. The two together cover both branches.
   */
  it('rejects a pair whose incident face lies wholly outside the reference face span', () => {
    const m = createManifold()
    expect(collidePolygonPolygon(BOX, 0, 0, 0, BOX, 0.51, 1.23, Math.PI / 4, m)).toBe(false)
    expect(m.count).toBe(0)
    expect(collidePolygonPolygon(BOX, 0, 0, 0, BOX, 0.51, 1.22, Math.PI / 4, m)).toBe(false)
    expect(m.count).toBe(0)
  })

  it('handles a non-box polygon: a triangle resting base-down on a box', () => {
    const m = createManifold()
    // the triangle's base is 1/3 below its centroid, so this puts the base 0.05 inside A's top
    expect(collidePolygonPolygon(BOX, 0, 0, 0, TRI, 0, 0.5 + 1 / 3 - 0.05, 0, m)).toBe(true)
    expect(m.count).toBe(2)
    expect(m.ny).toBeCloseTo(1, 14)
    expect(m.sep[0]).toBeCloseTo(-0.05, 13)
    expect(m.sep[1]).toBeCloseTo(-0.05, 13)
    const p = pointsByX(m)
    expect(p[0][0]).toBeCloseTo(-0.5, 13)
    expect(p[1][0]).toBeCloseTo(0.5, 13)
    expect(p[0][1]).toBeCloseTo(0.475, 13)
    // the triangle's base is its edge 0; its endpoints are vertices 0 and 1
    expect([m.fid[0], m.fid[1]].sort()).toEqual([fid(false, 2, 0), fid(false, 2, 1)])
  })
})

describe('collidePolygonPolygon — the reference-face bias', () => {
  /**
   * Tilting A by theta makes B's face separation exceed A's by about `0.4 * theta^2` for this
   * configuration (second order; the two are exactly equal at theta = 0). The bias keeps A's face
   * until that difference passes `0.1 * linearSlop = 5e-4`, i.e. until theta is about 0.035 rad.
   * Below the band the normal is A's tilted top face, `(-sin theta, cos theta)`; above it the
   * normal is B's axis-aligned bottom face flipped, exactly `(0, 1)`, and `refIsB` is set in the
   * feature ids. Without the bias the switch would happen at theta = 0 and the reference face
   * would flap frame to frame on a resting stack.
   */
  it('keeps A as the reference while B leads by less than 0.1 * linearSlop', () => {
    const m = createManifold()
    for (const theta of [0.005, 0.01, 0.02, 0.03]) {
      expect(collidePolygonPolygon(BOX, 0, 0, theta, BOX, 0, 0.8, 0, m)).toBe(true)
      expect(m.nx).toBeCloseTo(-Math.sin(theta), 12)
      expect(m.ny).toBeCloseTo(Math.cos(theta), 12)
      expect(m.fid[0] & (1 << 12)).toBe(0)
    }
  })

  it('switches to B once it leads by more than the bias', () => {
    const m = createManifold()
    expect(collidePolygonPolygon(BOX, 0, 0, 0.05, BOX, 0, 0.8, 0, m)).toBe(true)
    expect(m.nx).toBeCloseTo(0, 15)
    expect(m.ny).toBeCloseTo(1, 15)
    expect(m.fid[0] & (1 << 12)).toBe(1 << 12)
  })

  it('resolves an exact tie in A s favour', () => {
    const m = createManifold()
    collidePolygonPolygon(BOX, 0, 0, 0, BOX, 0, 0.8, 0, m)
    expect(m.fid[0] & (1 << 12)).toBe(0)
  })
})

describe('collidePolygonPolygon — separation and margin', () => {
  it('produces a speculative manifold inside the margin and nothing past it', () => {
    const m = createManifold()
    const near = COLLIDE.speculativeMargin - 1e-7
    expect(collidePolygonPolygon(BOX, 0, 0, 0, BOX, 0, 1 + near, 0, m)).toBe(true)
    expect(m.count).toBe(2)
    expect(m.sep[0]).toBeGreaterThan(0)
    expect(m.sep[0]).toBeLessThanOrEqual(COLLIDE.speculativeMargin)

    const past = COLLIDE.speculativeMargin + 1e-7
    expect(collidePolygonPolygon(BOX, 0, 0, 0, BOX, 0, 1 + past, 0, m)).toBe(false)
    expect(m.count).toBe(0)
  })

  it('returns false for a clearly separated pair', () => {
    const m = createManifold()
    expect(collidePolygonPolygon(BOX, 0, 0, 0, BOX, 0, 3, 0, m)).toBe(false)
    expect(m.count).toBe(0)
    expect(collidePolygonPolygon(BOX, 0, 0, 0.4, BOX, 2.5, -1.7, 1.1, m)).toBe(false)
    expect(m.count).toBe(0)
  })
})

describe('collidePolygonPolygon — invariants over a rotation sweep', () => {
  it('never exceeds 2 points, keeps a unit normal and keeps sep inside the margin', () => {
    const m = createManifold()
    let hits = 0
    for (let i = 0; i < 90; i++) {
      const aang = (i / 90) * Math.PI * 2
      for (let j = 0; j < 7; j++) {
        const bang = (j / 7) * Math.PI
        const bx = 0.37 * j - 0.6
        const by = 0.82
        if (!collidePolygonPolygon(BOX, 0, 0, aang, BOX, bx, by, bang, m)) continue
        hits++
        expect(m.count === 1 || m.count === 2).toBe(true)
        expect(Math.abs(Math.hypot(m.nx, m.ny) - 1)).toBeLessThan(1e-9)
        for (let k = 0; k < m.count; k++) {
          expect(m.sep[k]).toBeLessThanOrEqual(COLLIDE.speculativeMargin)
          expect(Number.isNaN(m.sep[k])).toBe(false)
          expect(Number.isNaN(m.px[k])).toBe(false)
          expect(Number.isNaN(m.py[k])).toBe(false)
          expect(m.fid[k]).toBeGreaterThanOrEqual(0)
          expect(m.fid[k]).toBeLessThan(1 << 13)
        }
        if (m.count === 2) expect(m.fid[0]).not.toBe(m.fid[1])
      }
    }
    expect(hits).toBeGreaterThan(100)
  })

  it('points A -> B: the normal separates the two centres', () => {
    const m = createManifold()
    for (let i = 0; i < 60; i++) {
      const ang = (i / 60) * Math.PI * 2
      const bx = Math.cos(ang) * 0.9, by = Math.sin(ang) * 0.9
      if (!collidePolygonPolygon(BOX, 0, 0, 0, BOX, bx, by, 0.3, m)) continue
      // B's centre is outside A, so A -> B must have a positive component along it
      expect(m.nx * bx + m.ny * by).toBeGreaterThan(0)
    }
  })
})

describe('collidePolygonPolygon — allocation', () => {
  it('refills the caller s buffers rather than replacing them', () => {
    const m = createManifold()
    const px = m.px, py = m.py, sep = m.sep, fidBuf = m.fid
    for (let i = 0; i < 50; i++) collidePolygonPolygon(BOX, 0, 0, i * 0.01, BOX, 0, 0.8, 0, m)
    expect(m.px).toBe(px)
    expect(m.py).toBe(py)
    expect(m.sep).toBe(sep)
    expect(m.fid).toBe(fidBuf)
  })
})
