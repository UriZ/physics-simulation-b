import { describe, expect, it } from 'vitest'
import { createRng } from '../../../src/core/math/rng'

/**
 * An independent transcription of the published mulberry32, kept here so the known-answer test
 * compares the module against the algorithm rather than against itself.
 */
function referenceMulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return (t ^ (t >>> 14)) >>> 0
  }
}

describe('rng', () => {
  it('matches the reference mulberry32 stream', () => {
    for (const seed of [0, 1, 42, 0xdeadbeef]) {
      const r = createRng(seed)
      const ref = referenceMulberry32(seed)
      for (let i = 0; i < 64; i++) expect(r.nextU32()).toBe(ref())
    }
  })

  it('is reproducible from the same seed', () => {
    const a = createRng(7), b = createRng(7)
    for (let i = 0; i < 100; i++) expect(a.nextU32()).toBe(b.nextU32())
  })

  it('coerces the seed with (seed >>> 0)', () => {
    const a = createRng(-1), b = createRng(0xffffffff)
    expect(a.state()).toBe(0xffffffff)
    for (let i = 0; i < 16; i++) expect(a.nextU32()).toBe(b.nextU32())
  })

  it('restores the stream exactly through state()/setState()', () => {
    const r = createRng(123)
    for (let i = 0; i < 10; i++) r.nextU32()
    const saved = r.state()
    const expected = Array.from({ length: 20 }, () => r.nextU32())

    r.setState(saved)
    expect(r.state()).toBe(saved)
    expect(Array.from({ length: 20 }, () => r.nextU32())).toEqual(expected)

    // A fresh instance restored to the same state continues the same stream.
    const other = createRng(0)
    other.setState(saved)
    expect(Array.from({ length: 20 }, () => other.nextU32())).toEqual(expected)
  })

  it('nextU32 stays a u32 and nextFloat stays in [0, 1)', () => {
    const r = createRng(99)
    let min = 1, max = 0
    for (let i = 0; i < 4000; i++) {
      const u = r.nextU32()
      expect(Number.isInteger(u)).toBe(true)
      expect(u).toBeGreaterThanOrEqual(0)
      expect(u).toBeLessThanOrEqual(0xffffffff)
      const f = r.nextFloat()
      expect(f).toBeGreaterThanOrEqual(0)
      expect(f).toBeLessThan(1)
      if (f < min) min = f
      if (f > max) max = f
    }
    expect(min).toBeLessThan(0.01)
    expect(max).toBeGreaterThan(0.99)
  })
})
