/**
 * `collidePair` — the only function in the module that reads the body store, and only its
 * transform columns. Checks the dispatch, the A->B normal direction through the dispatch, and the
 * swap symmetry the contract requires.
 */
import { describe, expect, it } from 'vitest'
import type { BodyDesc } from '../../../src/core/types'
import { createBodyStore, pushBody } from '../../../src/core/bodies/store'
import type { BodyStore } from '../../../src/core/bodies/store'
import { resolveMaterial } from '../../../src/core/bodies/material'
import { createManifold } from '../../../src/core/collide/manifold'
import { collidePair } from '../../../src/core/collide/narrowphase'

let uid = 0

function store(...descs: BodyDesc[]): BodyStore {
  const s = createBodyStore(8)
  for (const d of descs) pushBody(s, d, d.id ?? `b${uid}`, uid++, resolveMaterial(d, undefined))
  return s
}

const circle = (r: number, x: number, y: number): BodyDesc =>
  ({ shape: { kind: 'circle', radius: r }, position: { x, y } })
const box = (w: number, h: number, x: number, y: number, angle = 0): BodyDesc =>
  ({ shape: { kind: 'box', width: w, height: h }, position: { x, y }, angle })

describe('collidePair — book-keeping', () => {
  it('fills a and b even when there is no contact', () => {
    const s = store(circle(1, 0, 0), circle(1, 40, 0))
    const m = createManifold()
    expect(collidePair(s, 0, 1, m)).toBe(false)
    expect(m.a).toBe(0)
    expect(m.b).toBe(1)
    expect(m.count).toBe(0)
  })

  /**
   * The assertion above is vacuous on its own: a fresh manifold already has `count === 0`.
   * This one reuses a live 2-point manifold, so it actually pins the claim that every `false`
   * path clears the count and a caller ignoring the return value cannot read a stale manifold
   * as live (D010).
   */
  it('clears a live manifold on the bounding-circle reject', () => {
    const s = store(box(1, 1, 0, 0), box(1, 1, 0, 0.8), circle(0.5, 40, 0))
    const m = createManifold()
    expect(collidePair(s, 0, 1, m)).toBe(true)
    expect(m.count).toBe(2)
    expect(collidePair(s, 0, 2, m)).toBe(false)
    expect(m.count).toBe(0)
  })
})

describe('collidePair — the speculative band', () => {
  /**
   * `collidePair`'s own bounding-circle reject has to admit the whole speculative band, or the
   * pair never reaches the SAT that would have produced the speculative manifold — and ADR-010's
   * anti-tunnelling rests entirely on that manifold existing. Two r = 0.5 circles 1.02 m apart
   * are 0.02 m beyond touching: inside the 0.04 margin, so `reach` is 1.04 and the pair is
   * admitted. Without the margin term `reach` would be exactly 1.00 and this pair would be
   * dropped here, before any shape code runs (D009).
   */
  it('admits a pair separated by less than the margin but more than the radii', () => {
    const s = store(circle(0.5, 0, 0), circle(0.5, 1.02, 0))
    const m = createManifold()
    expect(collidePair(s, 0, 1, m)).toBe(true)
    expect(m.count).toBe(1)
    expect(m.sep[0]).toBeCloseTo(0.02, 14)
    expect(m.sep[0]).toBeGreaterThan(0)
  })
})

describe('collidePair — dispatch', () => {
  it('circle/circle: the hand case through the store', () => {
    const s = store(circle(1, 0, 0), circle(1, 1.5, 0))
    const m = createManifold()
    expect(collidePair(s, 0, 1, m)).toBe(true)
    expect(m.count).toBe(1)
    expect(m.nx).toBe(1)
    expect(m.sep[0]).toBeCloseTo(-0.5, 15)
    expect(m.px[0]).toBeCloseTo(0.75, 15)
  })

  it('polygon/circle: the box is A', () => {
    const s = store(box(1, 1, 0, 0), circle(0.5, 0, 0.9))
    const m = createManifold()
    expect(collidePair(s, 0, 1, m)).toBe(true)
    expect(m.ny).toBeCloseTo(1, 15)
    expect(m.sep[0]).toBeCloseTo(-0.1, 14)
  })

  it('circle/polygon: the circle is A, so the normal points down into the box', () => {
    const s = store(circle(0.5, 0, 0.9), box(1, 1, 0, 0))
    const m = createManifold()
    expect(collidePair(s, 0, 1, m)).toBe(true)
    expect(m.ny).toBeCloseTo(-1, 15)
    expect(m.sep[0]).toBeCloseTo(-0.1, 14)
    expect(m.px[0]).toBeCloseTo(0, 15)
    expect(m.py[0]).toBeCloseTo(0.45, 15)
  })

  it('polygon/polygon: the 0.2 overlap case through the store', () => {
    const s = store(box(1, 1, 0, 0), box(1, 1, 0, 0.8))
    const m = createManifold()
    expect(collidePair(s, 0, 1, m)).toBe(true)
    expect(m.count).toBe(2)
    expect(m.ny).toBeCloseTo(1, 15)
    expect(m.sep[0]).toBeCloseTo(-0.2, 14)
    expect(m.sep[1]).toBeCloseTo(-0.2, 14)
  })

  it('reads the angle columns, not just the positions', () => {
    const s = store(box(1, 1, 0, 0), box(1, 1, 0, 0.4 + Math.SQRT1_2, Math.PI / 4))
    const m = createManifold()
    expect(collidePair(s, 0, 1, m)).toBe(true)
    expect(m.count).toBe(1)
    expect(m.sep[0]).toBeCloseTo(-0.1, 12)
    expect(m.py[0]).toBeCloseTo(0.45, 12)
  })
})

describe('collidePair — swapping the roles flips the normal and nothing else', () => {
  const cases: [string, BodyDesc, BodyDesc][] = [
    ['circle/circle', circle(1, 0, 0), circle(0.7, 1.4, 0.3)],
    ['polygon/circle', box(1, 1, 0, 0), circle(0.5, 0.2, 0.85)],
    ['circle/polygon', circle(0.5, 0.2, 0.85), box(1, 1, 0, 0)],
    ['polygon/polygon', box(1, 1, 0, 0), box(1, 1, 0.25, 0.82, 0.4)],
  ]

  for (const [label, da, db] of cases) {
    it(label, () => {
      const s = store(da, db)
      const fwd = createManifold()
      const rev = createManifold()
      expect(collidePair(s, 0, 1, fwd)).toBe(true)
      expect(collidePair(s, 1, 0, rev)).toBe(true)

      expect(rev.a).toBe(1)
      expect(rev.b).toBe(0)
      expect(rev.nx).toBeCloseTo(-fwd.nx, 12)
      expect(rev.ny).toBeCloseTo(-fwd.ny, 12)
      expect(Math.abs(Math.hypot(fwd.nx, fwd.ny) - 1)).toBeLessThan(1e-9)
      expect(Math.abs(Math.hypot(rev.nx, rev.ny) - 1)).toBeLessThan(1e-9)
      expect(rev.count).toBe(fwd.count)

      // same geometry: the same world points with the same separations, in either order
      const key = (m: typeof fwd): string[] => {
        const out: string[] = []
        for (let k = 0; k < m.count; k++) {
          out.push(`${m.px[k].toFixed(9)} ${m.py[k].toFixed(9)} ${m.sep[k].toFixed(9)}`)
        }
        return out.sort()
      }
      expect(key(rev)).toEqual(key(fwd))
    })
  }
})

describe('collidePair — determinism', () => {
  it('two independently built stores give bit-identical manifolds', () => {
    const descs: BodyDesc[] = [box(1, 1, 0, 0, 0.37), box(0.8, 1.3, 0.3, 0.9, -1.1)]
    const s1 = store(...descs)
    const s2 = store(...descs)
    const m1 = createManifold(), m2 = createManifold()
    expect(collidePair(s1, 0, 1, m1)).toBe(collidePair(s2, 0, 1, m2))
    expect(m1.count).toBe(m2.count)
    expect(Object.is(m1.nx, m2.nx)).toBe(true)
    expect(Object.is(m1.ny, m2.ny)).toBe(true)
    for (let k = 0; k < m1.count; k++) {
      expect(Object.is(m1.px[k], m2.px[k])).toBe(true)
      expect(Object.is(m1.py[k], m2.py[k])).toBe(true)
      expect(Object.is(m1.sep[k], m2.sep[k])).toBe(true)
      expect(m1.fid[k]).toBe(m2.fid[k])
    }
  })

  it('is unaffected by an unrelated earlier call on the same manifold', () => {
    const s = store(box(1, 1, 0, 0), box(1, 1, 0, 0.8), circle(0.5, 9, 9))
    const m = createManifold()
    collidePair(s, 0, 1, m)
    const a = [m.nx, m.ny, m.count, m.sep[0], m.sep[1], m.fid[0], m.fid[1]]
    collidePair(s, 1, 2, m)      // no contact; must not leave state behind
    collidePair(s, 0, 1, m)
    expect([m.nx, m.ny, m.count, m.sep[0], m.sep[1], m.fid[0], m.fid[1]]).toEqual(a)
  })
})
