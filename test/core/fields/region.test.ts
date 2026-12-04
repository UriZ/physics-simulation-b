/**
 * `regionContains` on its own. Two things here are decisions rather than arithmetic and are
 * pinned deliberately: boundaries are inclusive, and the test point is a point — the caller
 * passes a centre of mass, never an AABB.
 */
import { describe, expect, it } from 'vitest'
import type { Region } from '../../../src/core/types'
import { regionContains } from '../../../src/core/fields/region'
import { V } from './harness'

const EPS = 1e-9

describe('regionContains', () => {
  it('treats an omitted region and {kind:all} as the whole world', () => {
    for (const p of [[0, 0], [1e6, -1e6], [-3.5, 7.25]] as const) {
      expect(regionContains(undefined, p[0], p[1])).toBe(true)
      expect(regionContains({ kind: 'all' }, p[0], p[1])).toBe(true)
    }
  })

  it('includes an aabb edge and excludes a point just outside it', () => {
    const region = { kind: 'aabb', min: V(-1, -2), max: V(1, 2) } as const
    expect(regionContains(region, 0, 0)).toBe(true)
    // Every one of the four faces, on the boundary and just past it.
    expect(regionContains(region, 1, 0)).toBe(true)
    expect(regionContains(region, 1 + EPS, 0)).toBe(false)
    expect(regionContains(region, -1, 0)).toBe(true)
    expect(regionContains(region, -1 - EPS, 0)).toBe(false)
    expect(regionContains(region, 0, 2)).toBe(true)
    expect(regionContains(region, 0, 2 + EPS)).toBe(false)
    expect(regionContains(region, 0, -2)).toBe(true)
    expect(regionContains(region, 0, -2 - EPS)).toBe(false)
    // Corners are in; diagonally outside is out even though each axis alone is in range.
    expect(regionContains(region, 1, 2)).toBe(true)
    expect(regionContains(region, 1 + EPS, 2 + EPS)).toBe(false)
  })

  it('is empty for an inverted aabb rather than covering everything', () => {
    const region = { kind: 'aabb', min: V(1, 1), max: V(-1, -1) } as const
    expect(regionContains(region, 0, 0)).toBe(false)
  })

  it('includes a circle rim and excludes a point just outside it', () => {
    const region = { kind: 'circle', center: V(2, -1), radius: 3 } as const
    expect(regionContains(region, 2, -1)).toBe(true)
    expect(regionContains(region, 5, -1)).toBe(true)                 // exactly on the rim
    expect(regionContains(region, 5 + EPS, -1)).toBe(false)
    expect(regionContains(region, 2, 2)).toBe(true)
    expect(regionContains(region, 2, 2 + EPS)).toBe(false)
    // 45 degrees: inside at r = 3 - eps, outside at r = 3 + eps.
    const k = Math.SQRT1_2
    expect(regionContains(region, 2 + 2.999 * k, -1 + 2.999 * k)).toBe(true)
    expect(regionContains(region, 2 + 3.001 * k, -1 + 3.001 * k)).toBe(false)
  })

  it('is empty for a negative or NaN radius', () => {
    expect(regionContains({ kind: 'circle', center: V(0, 0), radius: -2 }, 0, 0)).toBe(false)
    expect(regionContains({ kind: 'circle', center: V(0, 0), radius: -2 }, 1, 0)).toBe(false)
    expect(regionContains({ kind: 'circle', center: V(0, 0), radius: NaN }, 0, 0)).toBe(false)
  })

  it('contains only the exact centre for a zero radius', () => {
    const region = { kind: 'circle', center: V(0, 0), radius: 0 } as const
    expect(regionContains(region, 0, 0)).toBe(true)
    expect(regionContains(region, EPS, 0)).toBe(false)
  })

  /**
   * The `default` arm is a decision, not dead code (D021): it is `true` — the same answer as an
   * omitted region — so a scene with a typo in a region kind keeps its field, which fails louder
   * than a field that silently stops existing. `FieldStore` cannot produce such a region today,
   * but `regionContains` is exported and a scene-loaded region reaches it, and an unpinned
   * decision is one a refactor flips for free.
   */
  it('treats an unrecognised region kind as no restriction, not as empty', () => {
    const region = { kind: 'wedge' } as unknown as Region
    expect(regionContains(region, 0, 0)).toBe(true)
    expect(regionContains(region, 1e6, -1e6)).toBe(true)
  })

  it('takes a point, so membership is by centre of mass and never by shape overlap', () => {
    // `fields.md`: a body is fully in or fully out. A 10 m wide body centred 1 m outside an
    // aabb overlaps most of it and is still outside — there is no API here to express overlap,
    // and that is the point. Do not "improve" this into an overlap test: `06-attractor`'s radii
    // are derived from the point test.
    const region = { kind: 'aabb', min: V(-1, -1), max: V(1, 1) } as const
    expect(regionContains(region, 2, 0)).toBe(false)
  })
})
