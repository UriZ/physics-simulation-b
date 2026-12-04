import { describe, expect, it } from 'vitest'
import {
  BodyFlag, createBodyStore, indexOf, isAsleep, isSensor, isStatic, pushBody, removeBodyAt,
} from '../../../src/core/bodies/store'
import { resolveMaterial } from '../../../src/core/bodies/material'
import type { BodyDesc } from '../../../src/core/types'

const disc = (id: string, x = 0, extra: Partial<BodyDesc> = {}): BodyDesc =>
  ({ shape: { kind: 'circle', radius: 0.5 }, position: { x, y: 0 }, id, ...extra })

/** Pushes with sequential uids, the way the world allocates them (ADR-008). */
function add(s: ReturnType<typeof createBodyStore>, desc: BodyDesc, uid: number): number {
  return pushBody(s, desc, desc.id!, uid, resolveMaterial(desc, undefined))
}

describe('body store', () => {
  it('appends at count - 1 and indexes by id', () => {
    const s = createBodyStore(4)
    expect(add(s, disc('a'), 0)).toBe(0)
    expect(add(s, disc('b'), 1)).toBe(1)
    expect(s.count).toBe(2)
    expect(indexOf(s, 'b')).toBe(1)
    expect(indexOf(s, 'nope')).toBe(-1)
    expect(s.id).toEqual(['a', 'b'])
  })

  it('stores the desc verbatim and copies tags', () => {
    const s = createBodyStore(2)
    const tags = ['ball', 'red']
    const d = disc('a', 0, { tags })
    add(s, d, 0)
    expect(s.desc[0]).toBe(d)
    expect(s.tags[0]).toEqual(tags)
    tags.push('mutated')
    expect(s.tags[0]).toEqual(['ball', 'red'])
  })

  it('grows by doubling and preserves every column across the reallocation', () => {
    const s = createBodyStore(2)
    for (let i = 0; i < 70; i++) add(s, disc(`b${i}`, i), i)
    expect(s.count).toBe(70)
    expect(s.capacity).toBe(128)
    for (let i = 0; i < 70; i++) {
      expect(s.cx[i]).toBe(i)
      expect(s.uid[i]).toBe(i)
      expect(s.id[i]).toBe(`b${i}`)
      expect(s.invMass[i]).toBeGreaterThan(0)
    }
    // A stale alias taken before growth must not be the live buffer any more — this is the trap
    // callers have to avoid, so pin the behaviour that makes it detectable.
    const stale = s.cx
    for (let i = 70; i < 200; i++) add(s, disc(`c${i}`, i), i)
    expect(s.cx).not.toBe(stale)
    expect(s.cx[150]).toBe(150)
  })

  it('removes order-preservingly and keeps uid ascending after two more pushes', () => {
    const s = createBodyStore(8)
    for (let i = 0; i < 5; i++) add(s, disc(`b${i}`, i), i)
    removeBodyAt(s, 2)
    expect(s.id).toEqual(['b0', 'b1', 'b3', 'b4'])
    expect(Array.from(s.uid.subarray(0, s.count))).toEqual([0, 1, 3, 4])
    expect(s.cx[2]).toBe(3)

    add(s, disc('b5', 5), 5)
    add(s, disc('b6', 6), 6)
    expect(s.id).toEqual(['b0', 'b1', 'b3', 'b4', 'b5', 'b6'])
    for (let i = 0; i + 1 < s.count; i++) expect(s.uid[i]).toBeLessThan(s.uid[i + 1])
  })

  it('rebuilds byId after a removal', () => {
    const s = createBodyStore(4)
    for (let i = 0; i < 4; i++) add(s, disc(`b${i}`, i), i)
    removeBodyAt(s, 0)
    expect(indexOf(s, 'b0')).toBe(-1)
    expect(indexOf(s, 'b1')).toBe(0)
    expect(indexOf(s, 'b3')).toBe(2)
    expect(s.byId.size).toBe(3)
  })

  it('clears the vacated tail slot and the reference columns', () => {
    const s = createBodyStore(4)
    for (let i = 0; i < 3; i++) add(s, disc(`b${i}`, i + 1), i)
    removeBodyAt(s, 1)
    expect(s.count).toBe(2)
    expect(s.cx[2]).toBe(0)
    expect(s.uid[2]).toBe(0)
    expect(s.shape.length).toBe(2)
    expect(s.desc.length).toBe(2)
    expect(s.tags.length).toBe(2)
  })

  it('rejects an out-of-range removal', () => {
    const s = createBodyStore(2)
    add(s, disc('a'), 0)
    expect(() => removeBodyAt(s, -1)).toThrow(RangeError)
    expect(() => removeBodyAt(s, 1)).toThrow(RangeError)
  })

  it('gives a static body Infinity mass and zero inverse mass', () => {
    const s = createBodyStore(2)
    add(s, disc('wall', 0, { static: true, density: 7 }), 0)
    expect(s.mass[0]).toBe(Infinity)
    expect(s.inertia[0]).toBe(Infinity)
    expect(s.invMass[0]).toBe(0)
    expect(s.invInertia[0]).toBe(0)
    expect(isStatic(s, 0)).toBe(true)
    expect(isAsleep(s, 0)).toBe(false)
  })

  it('gives a dynamic body a finite positive mass and exact inverses', () => {
    const s = createBodyStore(2)
    add(s, { shape: { kind: 'box', width: 2, height: 3 }, position: { x: 0, y: 0 }, id: 'b', density: 2 }, 0)
    expect(s.mass[0]).toBe(12)              // density 2 * area 6
    expect(s.invMass[0]).toBe(1 / 12)
    expect(s.inertia[0]).toBeCloseTo(2 * 6 * (4 + 9) / 12, 12)
    expect(s.invInertia[0]).toBeCloseTo(1 / s.inertia[0], 12)
    expect(isStatic(s, 0)).toBe(false)
  })

  it('treats a sensor as an ordinary body with mass', () => {
    const s = createBodyStore(2)
    add(s, disc('z', 0, { sensor: true }), 0)
    expect(isSensor(s, 0)).toBe(true)
    expect(s.flags[0] & BodyFlag.Sensor).toBe(BodyFlag.Sensor)
    expect(Number.isFinite(s.mass[0])).toBe(true)
    expect(s.invMass[0]).toBeGreaterThan(0)
  })

  it('records the centroid of an off-centre polygon as localC', () => {
    const s = createBodyStore(2)
    add(s, {
      shape: { kind: 'polygon', points: [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 1 }] },
      position: { x: 0, y: 0 }, id: 'tri',
    }, 0)
    expect(s.localCx[0]).toBeCloseTo(2 / 3, 15)
    expect(s.localCy[0]).toBeCloseTo(1 / 3, 15)
    // A circle or box is centred on its own centroid, so localC is exactly zero.
    add(s, disc('c'), 1)
    expect(s.localCx[1]).toBe(0)
    expect(s.localCy[1]).toBe(0)
  })

  it('propagates a RangeError from a bad shape instead of storing a broken body', () => {
    const s = createBodyStore(2)
    expect(() => add(s, { shape: { kind: 'circle', radius: -1 }, position: { x: 0, y: 0 }, id: 'x' }, 0))
      .toThrow(RangeError)
    expect(s.count).toBe(0)
  })

  /**
   * D001. The extents are finite, so the old finiteness checks let these through, `s.count` was
   * incremented, the row was written, and `recomputeMass` then threw on an `Infinity` mass —
   * leaving a body with `mass: 0` and `invMass: 0`. A zero-inverse-mass ghost that the solver
   * treats as static and that `byId` still resolves.
   *
   * The four cases are deliberately four different routes to the same throw, because only the
   * first two are closed by the area check in `makeShape`:
   *   - area overflows (circle 1e200, box 1e200) — rejected by `makeShape`;
   *   - area is finite but the *inertia* overflows (circle 1e80, polygon at 1e100);
   *   - area and inertia are finite but `density * area` overflows.
   * Anything that validates the shape alone cannot see the last two. Reverting the pre-flight
   * `deriveMass` in `pushBody` fails the cases below it.
   */
  it('leaves the store untouched when the mass overflows, by every route', () => {
    const cases: BodyDesc[] = [
      { shape: { kind: 'circle', radius: 1e200 }, position: { x: 0, y: 0 }, id: 'g' },
      { shape: { kind: 'box', width: 1e200, height: 1e200 }, position: { x: 0, y: 0 }, id: 'g' },
      { shape: { kind: 'circle', radius: 1e80 }, position: { x: 0, y: 0 }, id: 'g' },
      {
        shape: { kind: 'polygon', points: [{ x: 0, y: 0 }, { x: 1e100, y: 0 }, { x: 0, y: 1e100 }] },
        position: { x: 0, y: 0 }, id: 'g',
      },
      {
        shape: { kind: 'box', width: 1e100, height: 1e100 }, position: { x: 0, y: 0 }, id: 'g',
        density: 1e200,
      },
    ]

    for (const d of cases) {
      const s = createBodyStore(2)
      expect(() => add(s, d, 0)).toThrow(RangeError)
      expect(s.count).toBe(0)
      expect(s.byId.size).toBe(0)
      expect(s.id).toEqual([])
      expect(s.shape).toEqual([])
      expect(s.desc).toEqual([])
      // The ghost's signature: a live row carrying invMass 0, i.e. an accidental static body.
      expect(s.invMass[0]).toBe(0)
      expect(s.mass[0]).toBe(0)
      expect(indexOf(s, 'g')).toBe(-1)
    }
  })

  it('still pushes the body after a rejected one, at index 0', () => {
    const s = createBodyStore(2)
    expect(() => add(s, { shape: { kind: 'circle', radius: 1e200 }, position: { x: 0, y: 0 }, id: 'g' }, 0))
      .toThrow(RangeError)
    expect(add(s, disc('real'), 1)).toBe(0)
    expect(s.count).toBe(1)
    expect(indexOf(s, 'real')).toBe(0)
    expect(s.invMass[0]).toBeGreaterThan(0)
  })
})
