import { describe, expect, it } from 'vitest'
import { normalizeAngle, rotate, toLocal, toWorld, unrotate } from '../../../src/core/math/rot'
import { vec } from '../../../src/core/math/vec2'

const TAU = Math.PI * 2

describe('rot', () => {
  it('rotates CCW for a positive angle', () => {
    const r = rotate(vec(1, 0), Math.PI / 2)
    expect(r.x).toBeCloseTo(0, 15)
    expect(r.y).toBeCloseTo(1, 15)
  })

  it('unrotate inverts rotate', () => {
    const p = vec(0.37, -2.1)
    const back = unrotate(rotate(p, 1.234), 1.234)
    expect(back.x).toBeCloseTo(p.x, 14)
    expect(back.y).toBeCloseTo(p.y, 14)
  })

  it('toLocal inverts toWorld about an origin', () => {
    const origin = vec(3, -1), angle = -0.8, local = vec(0.5, 0.25)
    const w = toWorld(local, origin, angle)
    const back = toLocal(w, origin, angle)
    expect(back.x).toBeCloseTo(local.x, 14)
    expect(back.y).toBeCloseTo(local.y, 14)
  })

  it('toWorld with zero angle is a translation', () => {
    expect(toWorld(vec(1, 2), vec(10, 20), 0)).toEqual({ x: 11, y: 22 })
  })

  it('normalizeAngle wraps to (-PI, PI]', () => {
    expect(normalizeAngle(0)).toBe(0)
    expect(normalizeAngle(Math.PI)).toBe(Math.PI)
    // -PI maps to +PI, so the interval is half-open on the correct side.
    expect(normalizeAngle(-Math.PI)).toBe(Math.PI)
    expect(normalizeAngle(Math.PI + 0.5)).toBeCloseTo(-Math.PI + 0.5, 14)
    expect(normalizeAngle(7 * TAU + 0.25)).toBeCloseTo(0.25, 12)
    expect(normalizeAngle(-7 * TAU - 0.25)).toBeCloseTo(-0.25, 12)
    for (const a of [-50, -3.2, -0.001, 0.001, 3.2, 50, 1000]) {
      const n = normalizeAngle(a)
      expect(n).toBeGreaterThan(-Math.PI)
      expect(n).toBeLessThanOrEqual(Math.PI)
    }
  })
})
