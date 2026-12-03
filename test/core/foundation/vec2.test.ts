import { describe, expect, it } from 'vitest'
import {
  add, cross, dot, length, lengthSq, normalize, perpLeft, perpRight, scale, sub, vec,
} from '../../../src/core/math/vec2'

describe('vec2', () => {
  it('does the obvious arithmetic', () => {
    expect(add(vec(1, 2), vec(3, 4))).toEqual({ x: 4, y: 6 })
    expect(sub(vec(1, 2), vec(3, 4))).toEqual({ x: -2, y: -2 })
    expect(scale(vec(1, -2), 3)).toEqual({ x: 3, y: -6 })
    expect(dot(vec(1, 2), vec(3, 4))).toBe(11)
    expect(lengthSq(vec(3, 4))).toBe(25)
    expect(length(vec(3, 4))).toBe(5)
  })

  it('cross is a.x*b.y - a.y*b.x, positive when b is CCW from a', () => {
    expect(cross(vec(1, 0), vec(0, 1))).toBe(1)
    expect(cross(vec(0, 1), vec(1, 0))).toBe(-1)
    expect(cross(vec(2, 3), vec(2, 3))).toBe(0)
  })

  it('normalizes the zero vector to zero, never NaN', () => {
    // The narrowphase relies on this for exactly-concentric circles.
    expect(normalize(vec(0, 0))).toEqual({ x: 0, y: 0 })
    expect(normalize(vec(0, -4))).toEqual({ x: 0, y: -1 })
    const n = normalize(vec(3, 4))
    expect(n.x).toBeCloseTo(0.6, 15)
    expect(n.y).toBeCloseTo(0.8, 15)
  })

  it('perpLeft is (-y, x) and perpRight is (y, -x)', () => {
    // A component negated from zero is -0, which is arithmetically 0 and stable across runs.
    const z = (v: number): number => (v === 0 ? 0 : v)
    const l = perpLeft(vec(1, 0)), r = perpRight(vec(1, 0))
    expect({ x: z(l.x), y: z(l.y) }).toEqual({ x: 0, y: 1 })
    expect({ x: z(r.x), y: z(r.y) }).toEqual({ x: 0, y: -1 })
    expect(perpLeft(vec(2, 3))).toEqual({ x: -3, y: 2 })
    expect(perpRight(vec(2, 3))).toEqual({ x: 3, y: -2 })
    // The right perpendicular of an edge is the outward normal under CCW winding.
    expect(cross(vec(1, 0), perpLeft(vec(1, 0)))).toBeGreaterThan(0)
  })
})
