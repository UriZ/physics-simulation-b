import { describe, expect, it } from 'vitest'
import { aabbContainsPoint, aabbOverlap } from '../../../src/core/math/aabb'
import type { Aabb } from '../../../src/core/math/aabb'

const box = (minX: number, minY: number, maxX: number, maxY: number): Aabb =>
  ({ minX, minY, maxX, maxY })

describe('aabb', () => {
  it('counts a touching edge as an overlap', () => {
    expect(aabbOverlap(box(0, 0, 1, 1), box(1, 0, 2, 1))).toBe(true)
    expect(aabbOverlap(box(0, 0, 1, 1), box(1.0000001, 0, 2, 1))).toBe(false)
  })

  it('is symmetric and separates on either axis', () => {
    const a = box(0, 0, 2, 2), b = box(1, 1, 3, 3), c = box(0, 5, 2, 7)
    expect(aabbOverlap(a, b)).toBe(aabbOverlap(b, a))
    expect(aabbOverlap(a, b)).toBe(true)
    expect(aabbOverlap(a, c)).toBe(false)
    expect(aabbOverlap(c, a)).toBe(false)
  })

  it('contains points on its boundary', () => {
    const a = box(-1, -1, 1, 1)
    expect(aabbContainsPoint(a, 0, 0)).toBe(true)
    expect(aabbContainsPoint(a, -1, 1)).toBe(true)
    expect(aabbContainsPoint(a, 1.0001, 0)).toBe(false)
    expect(aabbContainsPoint(a, 0, -1.0001)).toBe(false)
  })
})
