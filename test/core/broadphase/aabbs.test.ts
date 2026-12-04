import { describe, expect, it } from 'vitest'
import { computeAabbs, createAabbArrays } from '../../../src/core/broadphase/aabbs'
import { BROAD } from '../../../src/core/broadphase/tuning'
import { shapeAabb } from '../../../src/core/shapes/shape'
import { createRng } from '../../../src/core/math/rng'
import { store } from './helpers'
import type { BodyDesc } from '../../../src/core/types'

const H = 1 / 60

describe('broadphase AABBs', () => {
  it('fattens a resting circle by exactly BROAD.margin', () => {
    const s = store([{ shape: { kind: 'circle', radius: 0.5 }, position: { x: 1, y: 2 } }])
    const ab = createAabbArrays(1)
    computeAabbs(s, H, ab)
    expect(ab.minX[0]).toBeCloseTo(1 - 0.5 - BROAD.margin, 15)
    expect(ab.maxX[0]).toBeCloseTo(1 + 0.5 + BROAD.margin, 15)
    expect(ab.minY[0]).toBeCloseTo(2 - 0.5 - BROAD.margin, 15)
    expect(ab.maxY[0]).toBeCloseTo(2 + 0.5 + BROAD.margin, 15)
  })

  it('sweeps in the direction of travel only, by v*h*sweepFactor', () => {
    const s = store([
      { shape: { kind: 'circle', radius: 0.5 }, position: { x: 0, y: 0 }, velocity: { x: 30, y: -6 } },
    ])
    const ab = createAabbArrays(1)
    computeAabbs(s, H, ab)
    const d = BROAD.sweepFactor * H
    expect(ab.maxX[0]).toBeCloseTo(0.5 + BROAD.margin + 30 * d, 12)
    expect(ab.minX[0]).toBeCloseTo(-0.5 - BROAD.margin, 12)          // not swept backwards
    expect(ab.minY[0]).toBeCloseTo(-0.5 - BROAD.margin - 6 * d, 12)
    expect(ab.maxY[0]).toBeCloseTo(0.5 + BROAD.margin, 12)
  })

  it('bounds the rotated polygon bit-identically to shapeAabb, plus margin', () => {
    const rng = createRng(7)
    const descs: BodyDesc[] = []
    for (let i = 0; i < 40; i++) {
      descs.push({
        shape: { kind: 'box', width: 0.2 + rng.nextFloat() * 2, height: 0.2 + rng.nextFloat() * 2 },
        position: { x: rng.nextFloat() * 10 - 5, y: rng.nextFloat() * 10 - 5 },
        angle: rng.nextFloat() * 8 - 4,
      })
    }
    // Boxes alone cannot catch a swapped or wrongly signed rotation row: a box's vertex set is
    // symmetric under both coordinate sign flips, so its extents are identical whichever row is
    // negated, and the mutant `wy = c*vy - sn*vx` is bit-identical for every box above while
    // producing wrong — too small — bounds for an asymmetric polygon, i.e. missed pairs (D011).
    // This triangle is symmetric under neither flip, and six rotations cover all four quadrants.
    const tri = [{ x: -0.5, y: -0.2 }, { x: 0.9, y: -0.2 }, { x: 0.1, y: 1.3 }]
    for (const angle of [0.3, 1.1, 2.0, 2.9, 4.2, 5.6]) {
      descs.push({ shape: { kind: 'polygon', points: tri }, position: { x: 0.4, y: -0.7 }, angle })
    }
    const s = store(descs)
    const ab = createAabbArrays(8)
    computeAabbs(s, 0, ab)                                            // h = 0: no sweep term
    for (let i = 0; i < s.count; i++) {
      const tight = shapeAabb(s.shape[i], s.cx[i], s.cy[i], s.angle[i])
      // Bit-identical: `computeAabbs` inlines shapeAabb's arithmetic to stay allocation-free,
      // so any divergence here means the two have drifted apart.
      expect(ab.minX[i]).toBe(tight.minX - BROAD.margin)
      expect(ab.maxX[i]).toBe(tight.maxX + BROAD.margin)
      expect(ab.minY[i]).toBe(tight.minY - BROAD.margin)
      expect(ab.maxY[i]).toBe(tight.maxY + BROAD.margin)
    }
  })

  it('contains both the current and the post-step transform', () => {
    const s = store([
      { shape: { kind: 'box', width: 0.4, height: 0.4 }, position: { x: 0, y: 0 }, velocity: { x: 12, y: 7 } },
    ])
    const ab = createAabbArrays(1)
    computeAabbs(s, H, ab)
    const now = shapeAabb(s.shape[0], s.cx[0], s.cy[0], s.angle[0])
    const later = shapeAabb(s.shape[0], s.cx[0] + 12 * H, s.cy[0] + 7 * H, s.angle[0])
    for (const t of [now, later]) {
      expect(ab.minX[0]).toBeLessThanOrEqual(t.minX)
      expect(ab.minY[0]).toBeLessThanOrEqual(t.minY)
      expect(ab.maxX[0]).toBeGreaterThanOrEqual(t.maxX)
      expect(ab.maxY[0]).toBeGreaterThanOrEqual(t.maxY)
    }
  })

  it('keeps bounds finite and non-degenerate for an escaped or exploding body', () => {
    const s = store([
      { shape: { kind: 'circle', radius: 0.5 }, position: { x: 0, y: 0 } },
      { shape: { kind: 'circle', radius: 0.5 }, position: { x: 0, y: 0 } },
      { shape: { kind: 'circle', radius: 0.5 }, position: { x: 0, y: 0 } },
    ])
    s.cx[0] = 1e300; s.cy[0] = -1e300                        // escaped
    s.vx[1] = Infinity; s.vy[1] = -Infinity                  // exploding
    s.cx[2] = NaN; s.vy[2] = NaN                             // already poisoned
    const ab = createAabbArrays(4)
    computeAabbs(s, H, ab)
    for (let i = 0; i < s.count; i++) {
      for (const v of [ab.minX[i], ab.minY[i], ab.maxX[i], ab.maxY[i]]) expect(Number.isFinite(v)).toBe(true)
      expect(ab.maxX[i]).toBeGreaterThan(ab.minX[i])
      expect(ab.maxY[i]).toBeGreaterThan(ab.minY[i])
    }
  })

  it('grows by doubling and preserves the rows already written', () => {
    const ab = createAabbArrays(2)
    const descs: BodyDesc[] = []
    for (let i = 0; i < 9; i++) descs.push({ shape: { kind: 'circle', radius: 0.25 }, position: { x: i, y: 0 } })
    computeAabbs(store(descs), H, ab)
    expect(ab.capacity).toBe(16)
    for (let i = 0; i < 9; i++) expect(ab.minX[i]).toBeCloseTo(i - 0.25 - BROAD.margin, 12)
  })

  it('is a pure function of the store: two calls write identical bounds', () => {
    const s = store([
      { shape: { kind: 'box', width: 0.6, height: 0.3 }, position: { x: 1, y: 1 }, angle: 0.7, velocity: { x: 3, y: -2 } },
      { shape: { kind: 'circle', radius: 0.4 }, position: { x: -1, y: 0.5 }, velocity: { x: -5, y: 1 } },
    ])
    const first = createAabbArrays(2), second = createAabbArrays(2)
    computeAabbs(s, H, first)
    computeAabbs(s, H, second)
    for (let i = 0; i < s.count; i++) {
      expect(Object.is(first.minX[i], second.minX[i])).toBe(true)
      expect(Object.is(first.maxY[i], second.maxY[i])).toBe(true)
    }
  })

  it('reuses its buffers across repeated calls (no per-step allocation)', () => {
    const s = store(Array.from({ length: 64 }, (_, i) => (
      { shape: { kind: 'circle', radius: 0.3 }, position: { x: i * 0.2, y: 0 }, velocity: { x: 1, y: 1 } } as BodyDesc
    )))
    const ab = createAabbArrays(64)
    computeAabbs(s, H, ab)
    const [minX, minY, maxX, maxY] = [ab.minX, ab.minY, ab.maxX, ab.maxY]
    for (let k = 0; k < 500; k++) computeAabbs(s, H, ab)
    // Reference identity, not value equality: a reallocation would be a per-step allocation.
    expect(ab.minX).toBe(minX)
    expect(ab.minY).toBe(minY)
    expect(ab.maxX).toBe(maxX)
    expect(ab.maxY).toBe(maxY)
    expect(ab.capacity).toBe(64)
  })
})
