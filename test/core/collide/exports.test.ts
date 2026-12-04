/**
 * Mechanical check that the module's surface is the one `factory/contracts/collide.md` declares,
 * arities included — a renamed export or a dropped transform argument is the kind of mistake that
 * typechecks at the call site after someone "fixes" it there instead of here.
 */
import { describe, expect, it } from 'vitest'
import * as manifold from '../../../src/core/collide/manifold'
import * as narrowphase from '../../../src/core/collide/narrowphase'
import * as tuning from '../../../src/core/collide/tuning'

describe('collide module surface', () => {
  it('exports exactly the contracted functions with the contracted arities', () => {
    expect(Object.keys(manifold).sort()).toEqual(['createManifold', 'resetManifold'])
    expect(Object.keys(tuning)).toEqual(['COLLIDE'])
    expect(Object.keys(narrowphase).sort()).toEqual([
      'collideCirclePolygon',
      'collideCircleCircle',
      'collidePair',
      'collidePolygonCircle',
      'collidePolygonPolygon',
    ].sort())

    expect(manifold.createManifold.length).toBe(0)
    expect(manifold.resetManifold.length).toBe(1)
    // (sa, ax, ay, sb, bx, by, m)
    expect(narrowphase.collideCircleCircle.length).toBe(7)
    // (sa, ax, ay, aang, sb, bx, by, m)
    expect(narrowphase.collidePolygonCircle.length).toBe(8)
    // (sa, ax, ay, sb, bx, by, bang, m)
    expect(narrowphase.collideCirclePolygon.length).toBe(8)
    // (sa, ax, ay, aang, sb, bx, by, bang, m)
    expect(narrowphase.collidePolygonPolygon.length).toBe(9)
    // (s, ia, ib, m)
    expect(narrowphase.collidePair.length).toBe(4)
  })

  it('freezes nothing it should not: COLLIDE is a plain const object, not an enum', () => {
    expect(typeof tuning.COLLIDE).toBe('object')
    expect(Object.keys(tuning.COLLIDE).sort()).toEqual(
      ['linearSlop', 'polygonRadius', 'speculativeMargin'],
    )
  })
})
