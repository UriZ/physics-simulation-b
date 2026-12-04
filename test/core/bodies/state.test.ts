import { describe, expect, it } from 'vitest'
import { BodyFlag, createBodyStore, pushBody } from '../../../src/core/bodies/store'
import { originOf, readBodyState, setOrigin } from '../../../src/core/bodies/state'
import { resolveMaterial } from '../../../src/core/bodies/material'
import type { BodyDesc } from '../../../src/core/types'

const add = (s: ReturnType<typeof createBodyStore>, d: BodyDesc, uid = 0): number =>
  pushBody(s, d, d.id ?? `b${uid}`, uid, resolveMaterial(d, undefined))

/** Centroid (0.5, 0.5) exactly — a dyadic rational, so the origin transform is exact at angle 0. */
const OFF_CENTRE = { kind: 'polygon' as const, points: [{ x: 0, y: 0 }, { x: 1.5, y: 0 }, { x: 0, y: 1.5 }] }

describe('readBodyState', () => {
  it('projects the §2 fields', () => {
    const s = createBodyStore(2)
    const d: BodyDesc = {
      shape: { kind: 'circle', radius: 0.5 }, position: { x: 1, y: 2 }, id: 'ball',
      angle: 0.25, velocity: { x: -1, y: 3 }, angularVelocity: 0.5, tags: ['a'],
    }
    add(s, d)
    const st = readBodyState(s, 0)
    expect(st).toEqual({
      id: 'ball',
      position: { x: 1, y: 2 },
      angle: 0.25,
      velocity: { x: -1, y: 3 },
      angularVelocity: 0.5,
      mass: s.mass[0],
      inertia: s.inertia[0],
      asleep: false,
      tags: ['a'],
    })
  })

  it('position is bit-identical to cx, cy when localC is zero', () => {
    const s = createBodyStore(2)
    add(s, { shape: { kind: 'box', width: 1, height: 2 }, position: { x: 0.1, y: -0.3 }, id: 'b', angle: 1.3 })
    const st = readBodyState(s, 0)
    expect(Object.is(st.position.x, s.cx[0])).toBe(true)
    expect(Object.is(st.position.y, s.cy[0])).toBe(true)
    expect(st.position).toEqual({ x: 0.1, y: -0.3 })
  })

  it('copies tags so a caller cannot mutate the store', () => {
    const s = createBodyStore(2)
    add(s, { shape: { kind: 'circle', radius: 1 }, position: { x: 0, y: 0 }, id: 'b', tags: ['t'] })
    const st = readBodyState(s, 0)
    st.tags.push('injected')
    expect(s.tags[0]).toEqual(['t'])
  })

  it('reports a static body as not asleep even with the flag set', () => {
    const s = createBodyStore(2)
    add(s, { shape: { kind: 'circle', radius: 1 }, position: { x: 0, y: 0 }, id: 'b', static: true })
    s.flags[0] |= BodyFlag.Asleep
    expect(readBodyState(s, 0).asleep).toBe(false)

    const t = createBodyStore(2)
    add(t, { shape: { kind: 'circle', radius: 1 }, position: { x: 0, y: 0 }, id: 'd' })
    t.flags[0] |= BodyFlag.Asleep
    expect(readBodyState(t, 0).asleep).toBe(true)
  })

  it('reports position as the origin, not the centre of mass, for an off-centre polygon', () => {
    const s = createBodyStore(2)
    add(s, { shape: OFF_CENTRE, position: { x: 4, y: -2 }, id: 'tri' })
    // The COM sits at position + centroid; the reported position is the authored origin.
    expect(s.cx[0]).toBe(4.5)
    expect(s.cy[0]).toBe(-1.5)
    expect(readBodyState(s, 0).position).toEqual({ x: 4, y: -2 })
  })
})

describe('originOf / setOrigin', () => {
  it('round-trips exactly at angle 0 on an off-centre polygon', () => {
    const s = createBodyStore(2)
    add(s, { shape: OFF_CENTRE, position: { x: 2.25, y: -3.5 }, id: 'tri' })
    const p = originOf(s, 0)
    expect(Object.is(p.x, 2.25)).toBe(true)
    expect(Object.is(p.y, -3.5)).toBe(true)

    setOrigin(s, 0, p)
    expect(Object.is(s.cx[0], 2.75)).toBe(true)
    expect(Object.is(s.cy[0], -3)).toBe(true)
    expect(originOf(s, 0)).toEqual({ x: 2.25, y: -3.5 })
  })

  it('round-trips at a general angle to within a rounding of the last bit', () => {
    const s = createBodyStore(2)
    add(s, { shape: OFF_CENTRE, position: { x: 2.25, y: -3.5 }, id: 'tri', angle: 0.9 })
    const p0 = originOf(s, 0)
    expect(p0.x).toBeCloseTo(2.25, 15)
    expect(p0.y).toBeCloseTo(-3.5, 15)

    // Many angles, one ULP of 4 is ~8.9e-16; nothing may drift beyond that.
    for (let k = 0; k < 64; k++) {
      s.angle[0] = (k / 64) * Math.PI * 2 - Math.PI
      const c0x = s.cx[0], c0y = s.cy[0]
      setOrigin(s, 0, originOf(s, 0))
      expect(Math.abs(s.cx[0] - c0x)).toBeLessThan(1e-15)
      expect(Math.abs(s.cy[0] - c0y)).toBeLessThan(1e-15)
    }
  })

  it('setOrigin moves the centre of mass by the rotated centroid', () => {
    const s = createBodyStore(2)
    add(s, { shape: OFF_CENTRE, position: { x: 0, y: 0 }, id: 'tri', angle: Math.PI / 2 })
    setOrigin(s, 0, { x: 10, y: 10 })
    // R(90deg) * (0.5, 0.5) = (-0.5, 0.5)
    expect(s.cx[0]).toBeCloseTo(9.5, 12)
    expect(s.cy[0]).toBeCloseTo(10.5, 12)
  })

  /**
   * D003.2 — the one observable consequence of the `localC === (0,0)` fast path, and the only
   * thing that distinguishes it from the slow path. Deleting the fast path from `setOrigin`
   * makes this fail; deleting it from `originOf` changes nothing at all, because the slow path
   * there computes `cx - 0`, which is exact for every finite `cx` including `-0`. So there is
   * deliberately no test claiming `originOf`'s fast path is observable — it is not, it is a
   * trig-call saving.
   *
   * It matters because `serialize()` writes this straight to JSON and `-0` does not survive a
   * JSON round-trip, so a scene holding `x: -0` must at least reload as the same store state.
   */
  it('setOrigin preserves a -0 origin component on a centred shape', () => {
    const s = createBodyStore(2)
    add(s, { shape: { kind: 'circle', radius: 1 }, position: { x: 1, y: 1 }, id: 'c', angle: 0.7 })
    // A circle is centred on its own centroid, so this is the fast path.
    expect(s.localCx[0]).toBe(0)
    expect(s.localCy[0]).toBe(0)

    setOrigin(s, 0, { x: -0, y: -0 })
    expect(Object.is(s.cx[0], -0)).toBe(true)
    expect(Object.is(s.cy[0], -0)).toBe(true)
    expect(Object.is(originOf(s, 0).x, -0)).toBe(true)
    expect(Object.is(originOf(s, 0).y, -0)).toBe(true)

    // And the sign is carried, not merely tolerated: +0 stays +0.
    setOrigin(s, 0, { x: 0, y: 0 })
    expect(Object.is(s.cx[0], 0)).toBe(true)
    expect(Object.is(s.cy[0], 0)).toBe(true)
  })

  it('is an identity for a circle at any angle', () => {
    const s = createBodyStore(2)
    add(s, { shape: { kind: 'circle', radius: 1 }, position: { x: -7.125, y: 0.5 }, id: 'c', angle: 2.2 })
    expect(originOf(s, 0)).toEqual({ x: -7.125, y: 0.5 })
    setOrigin(s, 0, { x: 1, y: 2 })
    expect(s.cx[0]).toBe(1)
    expect(s.cy[0]).toBe(2)
  })
})
