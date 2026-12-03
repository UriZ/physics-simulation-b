import { describe, expect, it } from 'vitest'
import { recomputeMass, resolveMaterial } from '../../../src/core/bodies/material'
import { BodyFlag, createBodyStore, pushBody } from '../../../src/core/bodies/store'
import type { BodyDesc, MaterialTable } from '../../../src/core/types'

const table: MaterialTable = {
  rubber: { density: 1.2, restitution: 0.85, friction: 0.5 },
  ice: { friction: 0.02 },
}

const body = (extra: Partial<BodyDesc> = {}): BodyDesc =>
  ({ shape: { kind: 'box', width: 1, height: 1 }, position: { x: 0, y: 0 }, ...extra })

describe('resolveMaterial', () => {
  it('falls back to the §2 defaults with no material and no overrides', () => {
    expect(resolveMaterial(body(), table)).toEqual({
      density: 1, restitution: 0.2, friction: 0.3, missing: null,
    })
  })

  it('takes the named material fields', () => {
    expect(resolveMaterial(body({ material: 'rubber' }), table)).toEqual({
      density: 1.2, restitution: 0.85, friction: 0.5, missing: null,
    })
  })

  it('resolves per field: a partial material fills only its own fields', () => {
    expect(resolveMaterial(body({ material: 'ice' }), table)).toEqual({
      density: 1, restitution: 0.2, friction: 0.02, missing: null,
    })
  })

  it('lets a per-body override win per field, mixing with the material', () => {
    const r = resolveMaterial(body({ material: 'rubber', restitution: 0 }), table)
    expect(r.restitution).toBe(0)        // override
    expect(r.friction).toBe(0.5)         // material
    expect(r.density).toBe(1.2)          // material
    expect(r.missing).toBe(null)
  })

  it('reports a missing material name without throwing and uses the defaults', () => {
    const r = resolveMaterial(body({ material: 'unobtainium' }), table)
    expect(r).toEqual({ density: 1, restitution: 0.2, friction: 0.3, missing: 'unobtainium' })
    const noTable = resolveMaterial(body({ material: 'rubber' }), undefined)
    expect(noTable.missing).toBe('rubber')
    expect(noTable.density).toBe(1)
  })

  it('ignores an out-of-range or non-finite candidate and keeps falling back', () => {
    expect(resolveMaterial(body({ density: 0 }), table).density).toBe(1)
    expect(resolveMaterial(body({ density: -3 }), table).density).toBe(1)
    expect(resolveMaterial(body({ density: NaN }), table).density).toBe(1)
    expect(resolveMaterial(body({ material: 'rubber', density: 0 }), table).density).toBe(1.2)
    expect(resolveMaterial(body({ friction: -1 }), table).friction).toBe(0.3)
    expect(resolveMaterial(body({ restitution: -0.5 }), table).restitution).toBe(0.2)
  })

  it('clamps restitution to the §2 range of 0..1', () => {
    expect(resolveMaterial(body({ restitution: 1.4 }), table).restitution).toBe(1)
    expect(resolveMaterial(body({ restitution: 1 }), table).restitution).toBe(1)
    expect(resolveMaterial(body({ restitution: 0 }), table).restitution).toBe(0)
  })
})

describe('recomputeMass', () => {
  it('derives mass from density times area and inertia from unitInertia', () => {
    const s = createBodyStore(2)
    const d = body({ id: 'b', shape: { kind: 'box', width: 2, height: 2 } })
    pushBody(s, d, 'b', 0, resolveMaterial(d, undefined))
    expect(s.mass[0]).toBe(4)
    s.density[0] = 3
    recomputeMass(s, 0)
    expect(s.mass[0]).toBe(12)
    expect(s.invMass[0]).toBe(1 / 12)
    expect(s.inertia[0]).toBeCloseTo(3 * 4 * (4 + 4) / 12, 12)
  })

  it('static overrides density entirely, in both directions', () => {
    const s = createBodyStore(2)
    const d = body({ id: 'b', density: 5 })
    pushBody(s, d, 'b', 0, resolveMaterial(d, undefined))
    expect(s.mass[0]).toBe(5)

    s.flags[0] |= BodyFlag.Static
    recomputeMass(s, 0)
    expect(s.mass[0]).toBe(Infinity)
    expect(s.invMass[0]).toBe(0)
    expect(s.invInertia[0]).toBe(0)

    s.flags[0] &= ~BodyFlag.Static
    recomputeMass(s, 0)
    expect(s.mass[0]).toBe(5)
    expect(s.invMass[0]).toBe(0.2)
  })

  it('throws rather than producing a NaN body when a bad density was written directly', () => {
    const s = createBodyStore(2)
    const d = body({ id: 'b' })
    pushBody(s, d, 'b', 0, resolveMaterial(d, undefined))
    s.density[0] = 0
    expect(() => recomputeMass(s, 0)).toThrow(RangeError)
    s.density[0] = NaN
    expect(() => recomputeMass(s, 0)).toThrow(RangeError)
  })
})
