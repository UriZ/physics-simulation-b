import { describe, expect, it } from 'vitest'
import { computeAabbs, createAabbArrays } from '../../../src/core/broadphase/aabbs'
import { createPairList, findPairs } from '../../../src/core/broadphase/sap'
import { BROAD } from '../../../src/core/broadphase/tuning'
import { BodyFlag, pushBody, removeBodyAt } from '../../../src/core/bodies/store'
import { resolveMaterial } from '../../../src/core/bodies/material'
import { brutePairs, pairsOf, randomLayout, sleep, store, sweepOrderPairs } from './helpers'
import type { BodyDesc } from '../../../src/core/types'

const H = 1 / 60

/** computeAabbs + findPairs in one go, the way the world pipeline will call them. */
function run(s: ReturnType<typeof store>, h = H) {
  const ab = createAabbArrays(8)
  const pairs = createPairList(8)
  computeAabbs(s, h, ab)
  findPairs(s, ab, pairs)
  return { ab, pairs }
}

const circle = (x: number, y: number, r = 0.5, extra: Partial<BodyDesc> = {}): BodyDesc =>
  ({ shape: { kind: 'circle', radius: r }, position: { x, y }, ...extra })

describe('sort-and-sweep pair order', () => {
  // The test the whole module exists for: set equality is not enough, order is the thing that
  // breaks determinism, so this compares against the O(n^2) reference element-wise.
  it.each([1, 2, 3, 4, 5, 6, 1337, 0xbeef])(
    'matches the brute-force O(n^2) reference including order (seed %i)',
    (seed) => {
      const s = randomLayout(seed, 48)
      const { ab, pairs } = run(s)
      const reference = brutePairs(s, ab)
      expect(pairs.count).toBe(reference.length)
      expect(pairsOf(pairs)).toEqual(reference)
      expect(reference.length).toBeGreaterThan(8)        // the layout must actually produce pairs
    },
  )

  it('emits strictly ascending (a, b) with a < b and no duplicates', () => {
    for (const seed of [11, 12, 13]) {
      const s = randomLayout(seed, 60)
      const { pairs } = run(s)
      for (let k = 0; k < pairs.count; k++) {
        expect(pairs.a[k]).toBeLessThan(pairs.b[k])
        if (k > 0) {
          const ascending = pairs.a[k] > pairs.a[k - 1]
            || (pairs.a[k] === pairs.a[k - 1] && pairs.b[k] > pairs.b[k - 1])
          expect(ascending).toBe(true)                  // strict: also rules out duplicates
        }
      }
    }
  })

  it('the re-sort is load-bearing: the raw sweep order differs from the emitted order', () => {
    // Guards the test above against passing vacuously. If the sweep's natural minX order were
    // already ascending (a, b), dropping the re-sort would not be detectable.
    let differing = 0
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const s = randomLayout(seed, 48)
      const { ab, pairs } = run(s)
      const raw = sweepOrderPairs(s, ab)
      expect(raw.length).toBe(pairs.count)              // same set, different order
      if (JSON.stringify(raw) !== JSON.stringify(pairsOf(pairs))) differing++
    }
    expect(differing).toBeGreaterThan(0)
  })

  it('is a pure function of (aabbs, flags): repeated calls give identical output', () => {
    const s = randomLayout(99, 40)
    const ab = createAabbArrays(8)
    computeAabbs(s, H, ab)
    const first = createPairList(4)
    const second = createPairList(4)
    findPairs(s, ab, first)
    findPairs(s, ab, second)
    expect(pairsOf(first)).toEqual(pairsOf(second))
    // And a reused buffer must not leak the previous call's tail into the next result.
    findPairs(s, ab, first)
    expect(pairsOf(first)).toEqual(pairsOf(second))
  })

  it('ties on minX do not reorder the result', () => {
    // Every body shares an exact minX, so the sort key degenerates to the index tie-break.
    const s = store(Array.from({ length: 12 }, (_, i) => circle(0, i * 0.2, 0.5)))
    const { ab, pairs } = run(s)
    expect(pairsOf(pairs)).toEqual(brutePairs(s, ab))
  })
})

describe('sweep exclusions', () => {
  it('excludes static–static, excludes asleep–asleep, keeps awake–asleep', () => {
    const s = store([
      circle(0, 0, 0.5, { static: true }),      // 0 static
      circle(0.4, 0, 0.5, { static: true }),    // 1 static  -> (0,1) excluded
      circle(0.8, 0, 0.5),                      // 2 asleep
      circle(1.2, 0, 0.5),                      // 3 asleep  -> (2,3) excluded
      circle(1.6, 0, 0.5),                      // 4 awake   -> (3,4) kept: this wakes 3
    ])
    sleep(s, 2, 3)
    const { pairs } = run(s)
    const got = pairsOf(pairs)
    expect(got).not.toContainEqual([0, 1])
    expect(got).not.toContainEqual([2, 3])
    expect(got).toContainEqual([3, 4])
    expect(got).toContainEqual([1, 2])          // static vs asleep is kept
    expect(got).toContainEqual([0, 2])
  })

  it('includes sensor pairs — exclusion from response happens in the world pipeline', () => {
    const s = store([circle(0, 0, 0.5, { sensor: true }), circle(0.5, 0, 0.5)])
    expect(s.flags[0] & BodyFlag.Sensor).toBe(BodyFlag.Sensor)
    expect(pairsOf(run(s).pairs)).toEqual([[0, 1]])
  })

  it('never pairs a body with itself and returns nothing below two bodies', () => {
    const s = store([circle(0, 0)])
    const { pairs } = run(s)
    expect(pairs.count).toBe(0)
  })
})

describe('swept bounds find the pair before the overlap (ADR-010)', () => {
  it('pairs a small fast body with a thin wall it would cross within one step', () => {
    // 0.1 m circle at 30 m/s travels 0.5 m per step; the wall is 0.02 m thick, 0.4 m ahead.
    const s = store([
      circle(0, 0, 0.1, { velocity: { x: 30, y: 0 } }),
      { shape: { kind: 'box', width: 0.02, height: 2 }, position: { x: 0.4, y: 0 }, static: true },
    ])
    const swept = run(s, H)
    expect(pairsOf(swept.pairs)).toEqual([[0, 1]])

    // Same geometry with the sweep term removed (h = 0) has no overlap at all: the pair exists
    // because of the sweep, not because the fattened static bounds happen to touch.
    const discrete = run(s, 0)
    expect(discrete.pairs.count).toBe(0)
  })

  it('a body moving away from the wall is not paired with it', () => {
    const s = store([
      circle(0, 0, 0.1, { velocity: { x: -30, y: 0 } }),
      { shape: { kind: 'box', width: 0.02, height: 2 }, position: { x: 0.4, y: 0 }, static: true },
    ])
    expect(run(s, H).pairs.count).toBe(0)
  })
})

describe('touching bounds', () => {
  const twoBodies = () => store([circle(0, 0), circle(2, 0)])

  it('counts exactly touching AABBs as overlap on X, consistent with aabbOverlap', () => {
    const s = twoBodies()
    const ab = createAabbArrays(2)
    const pairs = createPairList(2)
    computeAabbs(s, H, ab)
    // Set the bounds by hand: deriving an exact float touch from positions is not reliable.
    ab.minX[0] = -1; ab.maxX[0] = 0; ab.minY[0] = -1; ab.maxY[0] = 1
    ab.minX[1] = 0; ab.maxX[1] = 1; ab.minY[1] = -1; ab.maxY[1] = 1
    findPairs(s, ab, pairs)
    expect(pairsOf(pairs)).toEqual([[0, 1]])

    ab.minX[1] = 1e-9                                  // the smallest separation: no pair
    findPairs(s, ab, pairs)
    expect(pairs.count).toBe(0)
  })

  it('counts exactly touching AABBs as overlap on Y too', () => {
    const s = twoBodies()
    const ab = createAabbArrays(2)
    const pairs = createPairList(2)
    computeAabbs(s, H, ab)
    ab.minX[0] = -1; ab.maxX[0] = 1; ab.minY[0] = -1; ab.maxY[0] = 0
    ab.minX[1] = -1; ab.maxX[1] = 1; ab.minY[1] = 0; ab.maxY[1] = 1
    findPairs(s, ab, pairs)
    expect(pairsOf(pairs)).toEqual([[0, 1]])

    ab.minY[1] = 1e-9
    findPairs(s, ab, pairs)
    expect(pairs.count).toBe(0)
  })
})

describe('buffers', () => {
  it('throws rather than silently dropping pairs when the AABB arrays are too small', () => {
    const s = store([circle(0, 0), circle(0.2, 0)])
    const ab = createAabbArrays(1)
    expect(() => findPairs(s, ab, createPairList(2))).toThrow(RangeError)
  })

  /**
   * The capacity check alone is almost never the one that fires: `createAabbArrays` defaults to
   * 256 rows and doubles, so the normal case has spare capacity and a stale array is read
   * silently. Here capacity is 32 and four bodies have real bounds; pushing two more at (50,50)
   * without recomputing leaves rows 4 and 5 at `[0,0,0,0]` — a point box at the origin, which
   * pairs with body 0 and misses every real pair the two new bodies have (D012).
   */
  it('throws when the AABB arrays were computed for a different body count', () => {
    const s = store([circle(0, 0), circle(0.2, 0), circle(5, 5), circle(5.2, 5)])
    const ab = createAabbArrays(32)
    const pairs = createPairList(8)
    computeAabbs(s, H, ab)
    findPairs(s, ab, pairs)
    expect(pairsOf(pairs)).toEqual([[0, 1], [2, 3]])

    pushBody(s, circle(50, 50), 'late0', 4, resolveMaterial(circle(50, 50), undefined))
    pushBody(s, circle(50.2, 50), 'late1', 5, resolveMaterial(circle(50.2, 50), undefined))
    expect(ab.capacity).toBeGreaterThanOrEqual(s.count)      // the capacity check cannot fire
    expect(() => findPairs(s, ab, pairs)).toThrow(RangeError)

    // and a removal is the same class: rows now exceeds the count.
    computeAabbs(s, H, ab)
    removeBodyAt(s, 0)
    expect(() => findPairs(s, ab, pairs)).toThrow(RangeError)
  })

  it('grows the pair list by doubling and keeps the buffers across later calls', () => {
    const s = randomLayout(4242, 90)
    const ab = createAabbArrays(128)
    const pairs = createPairList(4)
    computeAabbs(s, H, ab)
    findPairs(s, ab, pairs)
    expect(pairs.count).toBeGreaterThan(4)
    expect(pairs.a.length).toBe(1 << Math.ceil(Math.log2(Math.max(4, pairs.count))))
    const [a, b] = [pairs.a, pairs.b]
    for (let k = 0; k < 500; k++) findPairs(s, ab, pairs)
    expect(pairs.a).toBe(a)                            // no per-step reallocation after warm-up
    expect(pairs.b).toBe(b)
    expect(pairsOf(pairs)).toEqual(brutePairs(s, ab))
  })

  it('clamps at BROAD.maxPairs instead of growing without bound', () => {
    // 400 coincident dynamic bodies would produce 79,800 pairs. Degenerate by construction;
    // the clamp is a documented false-negative ceiling, not a silent one.
    const s = store(Array.from({ length: 400 }, () => circle(0, 0, 0.5)))
    const { pairs } = run(s)
    expect(pairs.count).toBe(BROAD.maxPairs)
  })
})
