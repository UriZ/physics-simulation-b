/**
 * The warm-start cache: key arithmetic, pruning, the canonical serialised order, and the two
 * properties that are easy to lose — that the key is built from **uids** rather than body
 * indices, and that warm starting measurably improves convergence rather than merely existing.
 */
import { describe, expect, it } from 'vitest'
import {
  createWarmStartCache, exportWarmStart, importWarmStart, pruneWarmStartCache, warmStartKey,
} from '../../../src/core/solver/warmstart'
import { removeBodyAt } from '../../../src/core/bodies/store'
import { body, deepestOverlap, ground, rig, steps } from './harness'
import { SOLVER } from '../../../src/core/solver/tuning'

describe('warmStartKey', () => {
  it('is injective and exact as a double across the whole declared range', () => {
    const max = warmStartKey(2 ** 19 - 1, 2 ** 19 - 1, 2 ** 13 - 1)
    expect(max).toBeLessThan(2 ** 52)
    expect(Number.isSafeInteger(max)).toBe(true)

    const seen = new Set<number>()
    for (const ua of [0, 1, 2, 7, 4095, 4096, 2 ** 19 - 1]) {
      for (const ub of [0, 1, 3, 8191, 8192, 2 ** 19 - 1]) {
        for (const fid of [0, 1, 63, 64, 4096, 2 ** 13 - 1]) {
          const k = warmStartKey(ua, ub, fid)
          expect(Number.isSafeInteger(k)).toBe(true)
          expect(seen.has(k), `collision at (${ua},${ub},${fid})`).toBe(false)
          seen.add(k)
        }
      }
    }
  })

  it('throws rather than wrapping when a field is out of range', () => {
    expect(() => warmStartKey(2 ** 19, 0, 0)).toThrow(RangeError)
    expect(() => warmStartKey(0, 2 ** 19, 0)).toThrow(RangeError)
    expect(() => warmStartKey(0, 0, 2 ** 13)).toThrow(RangeError)
    expect(() => warmStartKey(-1, 0, 0)).toThrow(RangeError)
    expect(() => warmStartKey(0.5, 0, 0)).toThrow(RangeError)
    expect(() => warmStartKey(0, 0, Number.NaN)).toThrow(RangeError)
  })
})

describe('the cache', () => {
  const entry = (ua: number, ub: number, fid: number, jn = 1, jt = 2) => ({ ua, ub, fid, jn, jt })

  it('prunes exactly the keys absent from the live set', () => {
    const c = createWarmStartCache()
    importWarmStart(c, [entry(0, 1, 5), entry(0, 2, 5), entry(3, 4, 0)])
    pruneWarmStartCache(c, new Set([warmStartKey(0, 2, 5)]))
    expect([...c.map.keys()]).toEqual([warmStartKey(0, 2, 5)])
  })

  it('exports ascending by (ua, ub, fid) whatever the insertion order', () => {
    const c = createWarmStartCache()
    importWarmStart(c, [entry(2, 3, 1), entry(0, 9, 7), entry(0, 1, 4), entry(0, 1, 2)])
    expect(exportWarmStart(c).map(e => [e.ua, e.ub, e.fid]))
      .toEqual([[0, 1, 2], [0, 1, 4], [0, 9, 7], [2, 3, 1]])

    // Same contents, opposite insertion order: the serialised form must be identical.
    const d = createWarmStartCache()
    importWarmStart(d, [entry(0, 1, 2), entry(0, 1, 4), entry(0, 9, 7), entry(2, 3, 1)])
    expect(exportWarmStart(d)).toEqual(exportWarmStart(c))
  })

  it('round-trips through export/import and copies rather than aliases', () => {
    const c = createWarmStartCache()
    importWarmStart(c, [entry(1, 2, 3, 0.25, -0.5)])
    const out = exportWarmStart(c)
    out[0].jn = 99
    expect(exportWarmStart(c)[0].jn).toBe(0.25)

    const d = createWarmStartCache()
    importWarmStart(d, exportWarmStart(c))
    expect(exportWarmStart(d)).toEqual(exportWarmStart(c))
  })

  it('import replaces rather than merges', () => {
    const c = createWarmStartCache()
    importWarmStart(c, [entry(1, 2, 3)])
    importWarmStart(c, [entry(4, 5, 6)])
    expect([...c.map.keys()]).toEqual([warmStartKey(4, 5, 6)])
  })
})

describe('keyed by uid, not by body index', () => {
  it('writes the uids of the contacting bodies, not their indices', () => {
    const r = rig()
    ground(r)                                                     // index 0, uid 0
    const spare = body(r, { shape: { kind: 'circle', radius: 0.2 }, position: { x: 50, y: 50 } })
    const box = body(r, { shape: { kind: 'box', width: 1, height: 1 }, position: { x: 0, y: 0.5 } })
    expect([r.s.uid[0], r.s.uid[spare], r.s.uid[box]]).toEqual([0, 1, 2])

    // Removing the middle body shifts the box from index 2 to index 1 but leaves its uid at 2
    // (ADR-009), so from here on index and uid disagree and the two keyings are distinguishable.
    removeBodyAt(r.s, spare)
    expect(r.s.uid[1]).toBe(2)
    steps(r, 30)

    const entries = exportWarmStart(r.cache)
    expect(entries.length).toBeGreaterThan(0)
    for (const e of entries) {
      expect([e.ua, e.ub]).toEqual([r.s.uid[0], r.s.uid[1]])      // [0, 2], never [0, 1]
      expect(e.jn).toBeGreaterThan(0)
    }
  })

  it('a removal below a contact does not cost it its accumulated impulses', () => {
    const r = rig()
    ground(r)
    const spare = body(r, { shape: { kind: 'circle', radius: 0.2 }, position: { x: 50, y: 50 } })
    body(r, { shape: { kind: 'box', width: 1, height: 1 }, position: { x: 0, y: 0.5 } })
    steps(r, 60)
    const before = exportWarmStart(r.cache)
    expect(before.length).toBeGreaterThan(0)

    removeBodyAt(r.s, spare)
    const y = r.s.cy[1]
    steps(r, 1)
    // Same keys, same entries, and the box does not drop: nothing had to be remapped.
    expect(exportWarmStart(r.cache).map(e => [e.ua, e.ub, e.fid]))
      .toEqual(before.map(e => [e.ua, e.ub, e.fid]))
    expect(Math.abs(r.s.cy[1] - y)).toBeLessThan(1e-6)
  })
})

describe('warm starting improves convergence', () => {
  /** Deepest overlap in a five-box stack after `n` sub-steps, warm or cold. */
  function overlapAfter(warm: boolean, n: number): number {
    const r = rig()
    r.warm = warm
    ground(r)
    for (let k = 0; k < 5; k++) {
      body(r, { shape: { kind: 'box', width: 1, height: 1 }, position: { x: 0, y: 0.5 + k } })
    }
    steps(r, n)
    return deepestOverlap(r)
  }

  it('leaves a five-box stack an order of magnitude less overlapped than a cold start', () => {
    const warm = overlapAfter(true, 120)
    const cold = overlapAfter(false, 120)
    // Measured: 0.000273 m warm against 0.01488 m cold — a factor of 55 (0.00132 / 0.06861 and
    // a factor of 52 before T016's retune, which improves both sides). The assertion is
    // deliberately a factor of 10 rather than the measured one, so it survives retuning but
    // still cannot pass if warm starting is a no-op (which would make the two identical).
    expect(cold).toBeGreaterThan(warm * 10)
    expect(warm).toBeLessThan(SOLVER.linearSlop)
    expect(cold).toBeGreaterThan(SOLVER.linearSlop)
  })
})
