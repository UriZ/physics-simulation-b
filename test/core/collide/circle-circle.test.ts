/**
 * Circle–circle, against numbers worked out on paper rather than recorded from the code.
 *
 * The hand case: unit circles (r = 1) centred at (0,0) and (1.5,0). The centres are 1.5 apart and
 * the radii sum to 2, so `sep = 1.5 - 2 = -0.5`. A's surface along the normal is at (1,0) and
 * B's is at (0.5,0), so the mid-way contact point is (0.75,0) and the normal is (1,0) — A to B.
 */
import { describe, expect, it } from 'vitest'
import { makeShape } from '../../../src/core/shapes/shape'
import { COLLIDE } from '../../../src/core/collide/tuning'
import { createManifold } from '../../../src/core/collide/manifold'
import { collideCircleCircle } from '../../../src/core/collide/narrowphase'

const R1 = makeShape({ kind: 'circle', radius: 1 })
const R05 = makeShape({ kind: 'circle', radius: 0.5 })

describe('collideCircleCircle — hand-derived case', () => {
  it('two unit circles 1.5 apart: n = (1,0), sep = -0.5, point (0.75, 0)', () => {
    const m = createManifold()
    expect(collideCircleCircle(R1, 0, 0, R1, 1.5, 0, m)).toBe(true)
    expect(m.count).toBe(1)
    expect(m.nx).toBe(1)
    expect(m.ny).toBe(0)
    expect(m.sep[0]).toBeCloseTo(-0.5, 15)
    expect(m.px[0]).toBeCloseTo(0.75, 15)
    expect(m.py[0]).toBeCloseTo(0, 15)
    expect(m.fid[0]).toBe(0)
  })

  it('reverses the normal when the roles are reversed, same point and separation', () => {
    const m = createManifold()
    expect(collideCircleCircle(R1, 1.5, 0, R1, 0, 0, m)).toBe(true)
    expect(m.nx).toBe(-1)
    expect(m.sep[0]).toBeCloseTo(-0.5, 15)
    expect(m.px[0]).toBeCloseTo(0.75, 15)
  })

  it('points A -> B on a diagonal and the normal is unit length', () => {
    const m = createManifold()
    // centres (1,1) apart: distance sqrt(2) ~ 1.41421, radii sum 1 -> sep ~ 0.41421 (speculative)
    expect(collideCircleCircle(R05, 0, 0, R05, 1, 1, m)).toBe(false)
    // pulled in to a real overlap
    expect(collideCircleCircle(R05, 0, 0, R05, 0.6, 0.6, m)).toBe(true)
    expect(m.nx).toBeCloseTo(Math.SQRT1_2, 15)
    expect(m.ny).toBeCloseTo(Math.SQRT1_2, 15)
    expect(Math.hypot(m.nx, m.ny) - 1).toBeLessThan(1e-9)
    // sep = |0.6,0.6| - 1 = 0.6*sqrt(2) - 1
    expect(m.sep[0]).toBeCloseTo(0.6 * Math.SQRT2 - 1, 15)
  })
})

describe('collideCircleCircle — speculative margin', () => {
  it('produces a manifold with a positive separation just inside the margin', () => {
    const m = createManifold()
    // Exact equality with the margin is not a meaningful test: 0.04 is not a representable
    // double, so `1 + 0.04 - 1` is 0.040000000000000036 and already past it. Bracket it instead.
    const gap = COLLIDE.speculativeMargin - 1e-7
    expect(collideCircleCircle(R05, 0, 0, R05, 1 + gap, 0, m)).toBe(true)
    expect(m.sep[0]).toBeGreaterThan(0)
    expect(m.sep[0]).toBeLessThanOrEqual(COLLIDE.speculativeMargin)
    expect(m.count).toBe(1)
  })

  it('returns false just past the margin', () => {
    const m = createManifold()
    const gap = COLLIDE.speculativeMargin + 1e-7
    expect(collideCircleCircle(R05, 0, 0, R05, 1 + gap, 0, m)).toBe(false)
    expect(m.count).toBe(0)
  })
})

describe('collideCircleCircle — degenerate', () => {
  it('returns false for exactly concentric circles and writes no NaN', () => {
    const m = createManifold()
    expect(collideCircleCircle(R1, 2, -3, R1, 2, -3, m)).toBe(false)
    expect(m.count).toBe(0)
    expect(Number.isNaN(m.nx)).toBe(false)
    expect(Number.isNaN(m.ny)).toBe(false)
    expect(Number.isNaN(m.sep[0])).toBe(false)
  })

  it('survives a near-concentric pair with a unit normal', () => {
    const m = createManifold()
    expect(collideCircleCircle(R1, 0, 0, R1, 1e-8, 0, m)).toBe(true)
    expect(m.nx).toBe(1)
    expect(m.ny).toBe(0)
    expect(m.sep[0]).toBeCloseTo(1e-8 - 2, 15)
  })

  it('treats a separation below the square-root underflow floor as concentric', () => {
    const m = createManifold()
    // dx*dx underflows to 0 below about 1e-154, so the distance is exactly 0 and the pair takes
    // the concentric branch. `false`, which is the point: it must never be a NaN normal.
    expect(collideCircleCircle(R1, 0, 0, R1, 1e-300, 0, m)).toBe(false)
    expect(m.count).toBe(0)
    expect(Number.isNaN(m.nx)).toBe(false)
  })
})
