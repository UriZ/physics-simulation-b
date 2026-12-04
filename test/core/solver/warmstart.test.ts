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
  /**
   * D025: the structural assertion, replacing what the sampled grid below cannot do.
   *
   * The 7x6x6 grid of hand-picked values **cannot detect a wrong field scale**. Both
   * `UID_A_SCALE = 2**19` and `UID_B_SCALE = 2**14` alias real key triples and both survive the
   * whole suite, because the colliding partners (`ub = 64`, `ub = 2**18`) are not in the sample.
   * So the scales are checked as *relationships between the field widths*, which is what
   * injectivity actually rests on and what no amount of sampling establishes:
   *
   *   key = ua * A + ub * B + fid,  injective over [0, MAX_UID) x [0, MAX_UID) x [0, MAX_FID)
   *   iff  B >= MAX_FID  and  A >= MAX_UID * B,  and exact as a double iff the maximum < 2**53.
   *
   * The bounds are recovered from `warmStartKey` itself by differencing, not re-declared here: the
   * module keeps them private, and a test that restated `2**13` would pass after a change to the
   * module that moved it.
   */
  it('D025: the field scales are wide enough for the declared ranges, structurally', () => {
    // `warmStartKey(0, 0, 1) - warmStartKey(0, 0, 0)` is the fid stride, which is 1 by
    // construction; the other two strides are the scales.
    const fidStride = warmStartKey(0, 0, 1) - warmStartKey(0, 0, 0)
    const scaleB = warmStartKey(0, 1, 0) - warmStartKey(0, 0, 0)
    const scaleA = warmStartKey(1, 0, 0) - warmStartKey(0, 0, 0)
    expect(fidStride).toBe(1)

    // The declared ranges, recovered from the `RangeError` boundary rather than restated.
    const limit = (f: (n: number) => number): number => {
      let n = 1
      for (; n < 2 ** 40; n *= 2) { try { f(n) } catch { break } }
      // `n` now throws and `n / 2` does not; the exclusive bound is a power of two by design.
      return n
    }
    const maxFid = limit(n => warmStartKey(0, 0, n))
    const maxUid = limit(n => warmStartKey(n, 0, 0))
    expect(maxUid).toBe(limit(n => warmStartKey(0, n, 0)))     // both uid fields, same bound

    // The two inequalities injectivity rests on. `>=`, not `===`: a *wider* scale is still
    // injective, only wasteful. A narrower one aliases, which is the defect.
    expect(scaleB).toBeGreaterThanOrEqual(maxFid)
    expect(scaleA).toBeGreaterThanOrEqual(maxUid * scaleB)

    // And D025's second half: the packing is **exactly saturated** —
    // `MAX_UID * UID_B_SCALE = 2**19 * 2**13 = 2**32 = UID_A_SCALE`. There is no spare bit, so
    // raising `MAX_UID` by one aliases two contacts onto one accumulator. Asserted so that a
    // future widening of the uid range fails *here*, with this comment attached, rather than
    // silently in a stack that mysteriously stops warm-starting.
    expect(maxUid * scaleB).toBe(scaleA)
    expect(maxUid).toBe(2 ** 19)
    expect(maxFid).toBe(2 ** 13)

    // Exactness as a double, over the whole range rather than at sampled points.
    expect((maxUid - 1) * scaleA + (maxUid - 1) * scaleB + (maxFid - 1))
      .toBeLessThan(Number.MAX_SAFE_INTEGER)
  })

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

  it('D026: import copies too, so the caller keeps no handle into the cache', () => {
    // The mirror of the export assertion above, which pinned only one direction — so
    // `cache.map.set(key, e)`, storing the caller's object rather than a copy, survived.
    //
    // It matters at `loadScene`: a world importing straight from parsed scene JSON would have the
    // solver mutating the scene's own objects every sub-step, so the app's "reset to the loaded
    // scene" would reset to whatever the simulation last wrote. `test/oracle/roundtrip.test.ts`
    // asserts the consequence through the §2 surface; this asserts the mechanism.
    const source = [entry(1, 2, 3, 0.25, -0.5)]
    const c = createWarmStartCache()
    importWarmStart(c, source)

    // Mutating the caller's array afterwards must not reach the cache.
    source[0].jn = 99
    source[0].jt = 99
    source[0].fid = 7
    expect(exportWarmStart(c)).toEqual([entry(1, 2, 3, 0.25, -0.5)])

    // And the stored entry must not be the caller's object by identity, which is the mutant
    // stated exactly: `cache.map.set(warmStartKey(...), e)`.
    const stored = c.map.get(warmStartKey(1, 2, 3))!
    expect(stored).not.toBe(source[0])
    // Writing through the cache's own entry (which the solver does every sub-step) must not
    // reach the caller's array either.
    stored.jn = 42
    expect(source[0].jn).toBe(99)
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
