/**
 * Storage, the defensive desc copy, and order-preserving removal. The copy is the part worth
 * testing: a caller that keeps a reference to the desc it passed in must not be able to change
 * the simulation afterwards.
 */
import { describe, expect, it } from 'vitest'
import type { FieldDesc } from '../../../src/core/types'
import { createFieldStore, pushField, removeFieldAt } from '../../../src/core/fields/store'
import { V } from './harness'

describe('field store', () => {
  it('appends in insertion order and reports count', () => {
    const fs = createFieldStore()
    expect(fs.count).toBe(0)
    expect(pushField(fs, { kind: 'uniform', force: V(0, 5) }, 'f0')).toBe(0)
    expect(pushField(fs, { kind: 'drag', linear: 2 }, 'f1')).toBe(1)
    expect(fs.count).toBe(2)
    expect(fs.id).toEqual(['f0', 'f1'])
    expect(fs.desc[0].kind).toBe('uniform')
    expect(fs.desc[1].kind).toBe('drag')
  })

  it('stores a copy, so mutating the caller-supplied desc cannot change the simulation', () => {
    const fs = createFieldStore()
    const desc: FieldDesc = {
      kind: 'radial',
      center: V(1, 2),
      strength: 10,
      falloff: 'inverseSquare',
      region: { kind: 'circle', center: V(3, 4), radius: 5 },
    }
    pushField(fs, desc, 'f0')

    desc.center.x = 99
    desc.strength = -1
    desc.falloff = 'none'
    ;(desc.region as { kind: 'circle'; center: { x: number; y: number }; radius: number }).radius = 0
    ;(desc.region as { kind: 'circle'; center: { x: number; y: number }; radius: number }).center.y = 99

    const stored = fs.desc[0] as Extract<FieldDesc, { kind: 'radial' }>
    expect(stored).not.toBe(desc)
    expect(stored.center).toEqual({ x: 1, y: 2 })
    expect(stored.strength).toBe(10)
    expect(stored.falloff).toBe('inverseSquare')
    expect(stored.region).toEqual({ kind: 'circle', center: { x: 3, y: 4 }, radius: 5 })
  })

  it('copies an aabb region deeply too', () => {
    const fs = createFieldStore()
    const region = { kind: 'aabb' as const, min: V(-1, -1), max: V(1, 1) }
    pushField(fs, { kind: 'drag', linear: 1, angular: 2, region }, 'f0')
    region.min.x = 99
    region.max.y = -99
    expect(fs.desc[0].region).toEqual({ kind: 'aabb', min: { x: -1, y: -1 }, max: { x: 1, y: 1 } })
  })

  it('omits an absent optional rather than writing it as undefined', () => {
    // `serialize()` re-emits the stored desc verbatim, and `{falloff: undefined}` serialises
    // differently from an absent key in some JSON round-trips.
    const fs = createFieldStore()
    pushField(fs, { kind: 'radial', center: V(0, 0), strength: 1 }, 'f0')
    pushField(fs, { kind: 'drag', linear: 1 }, 'f1')
    expect(Object.keys(fs.desc[0]).sort()).toEqual(['center', 'kind', 'strength'])
    expect(Object.keys(fs.desc[1]).sort()).toEqual(['kind', 'linear'])
  })

  it('removes in an order-preserving way', () => {
    const fs = createFieldStore()
    for (let i = 0; i < 4; i++) pushField(fs, { kind: 'drag', linear: i }, `f${i}`)
    removeFieldAt(fs, 1)
    expect(fs.count).toBe(3)
    expect(fs.id).toEqual(['f0', 'f2', 'f3'])
    expect(fs.desc.map((d) => (d as Extract<FieldDesc, { kind: 'drag' }>).linear)).toEqual([0, 2, 3])
  })

  it('throws RangeError on an out-of-range or non-integer removal index', () => {
    const fs = createFieldStore()
    pushField(fs, { kind: 'drag', linear: 1 }, 'f0')
    expect(() => removeFieldAt(fs, -1)).toThrow(RangeError)
    expect(() => removeFieldAt(fs, 1)).toThrow(RangeError)
    expect(() => removeFieldAt(fs, 0.5)).toThrow(RangeError)
    expect(fs.count).toBe(1)
  })

  it('throws RangeError on an unknown field kind and leaves the store untouched', () => {
    const fs = createFieldStore()
    expect(() => pushField(fs, { kind: 'buoyancy' } as unknown as FieldDesc, 'f0')).toThrow(RangeError)
    expect(fs.count).toBe(0)
    expect(fs.id).toEqual([])
  })
})
