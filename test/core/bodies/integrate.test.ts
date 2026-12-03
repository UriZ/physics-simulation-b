import { describe, expect, it } from 'vitest'
import {
  applyImpulseAt, clearForces, integratePositions, integrateVelocities,
} from '../../../src/core/bodies/integrate'
import { BodyFlag, createBodyStore, pushBody } from '../../../src/core/bodies/store'
import { resolveMaterial } from '../../../src/core/bodies/material'
import type { BodyDesc } from '../../../src/core/types'

const GRAVITY = { x: 0, y: -9.81 }
const H = 1 / 60

const add = (s: ReturnType<typeof createBodyStore>, d: BodyDesc, uid = 0): number =>
  pushBody(s, d, d.id ?? `b${uid}`, uid, resolveMaterial(d, undefined))

const disc = (id: string, extra: Partial<BodyDesc> = {}): BodyDesc =>
  ({ shape: { kind: 'circle', radius: 0.5 }, position: { x: 0, y: 0 }, id, ...extra })

describe('integrateVelocities', () => {
  it('accelerates a heavy and a light body identically under gravity', () => {
    const s = createBodyStore(4)
    add(s, disc('light', { density: 0.01 }), 0)
    add(s, disc('heavy', { density: 1000 }), 1)
    expect(s.mass[1] / s.mass[0]).toBeCloseTo(100000, 3)

    for (let k = 0; k < 120; k++) integrateVelocities(s, GRAVITY, H)
    expect(Object.is(s.vy[0], s.vy[1])).toBe(true)
    expect(s.vy[0]).toBeCloseTo(-9.81 * 2, 10)
    expect(s.vx[0]).toBe(0)
  })

  it('leaves a static body untouched and produces no NaN', () => {
    const s = createBodyStore(4)
    add(s, disc('wall', { static: true }), 0)
    s.fx[0] = 1000
    s.torque[0] = 500
    integrateVelocities(s, GRAVITY, H)
    expect(s.vx[0]).toBe(0)
    expect(s.vy[0]).toBe(0)
    expect(s.w[0]).toBe(0)
    expect(Number.isNaN(s.vy[0])).toBe(false)
  })

  it('skips a sleeping body', () => {
    const s = createBodyStore(4)
    add(s, disc('a'), 0)
    s.flags[0] |= BodyFlag.Asleep
    integrateVelocities(s, GRAVITY, H)
    integratePositions(s, H)
    expect(s.vy[0]).toBe(0)
    expect(s.cy[0]).toBe(0)
  })

  it('applies an accumulated force through invMass and a torque through invInertia', () => {
    const s = createBodyStore(4)
    add(s, { shape: { kind: 'box', width: 2, height: 2 }, position: { x: 0, y: 0 }, id: 'b', density: 1 }, 0)
    expect(s.mass[0]).toBe(4)
    s.fx[0] = 8
    s.torque[0] = s.inertia[0] * 3      // should produce exactly 3 rad/s per second
    integrateVelocities(s, { x: 0, y: 0 }, 1)
    expect(s.vx[0]).toBe(2)
    expect(s.w[0]).toBeCloseTo(3, 12)
  })
})

describe('integratePositions', () => {
  it('advances position and angle by velocity times h', () => {
    const s = createBodyStore(4)
    add(s, disc('b', { velocity: { x: 2, y: -1 }, angularVelocity: 0.5 }), 0)
    integratePositions(s, 0.5)
    expect(s.cx[0]).toBe(1)
    expect(s.cy[0]).toBe(-0.5)
    expect(s.angle[0]).toBe(0.25)
  })

  it('leaves a static body untouched even with a velocity written into it', () => {
    const s = createBodyStore(4)
    add(s, disc('wall', { static: true }), 0)
    s.vx[0] = 5
    s.w[0] = 5
    integratePositions(s, H)
    expect(s.cx[0]).toBe(0)
    expect(s.angle[0]).toBe(0)
  })
})

describe('clearForces', () => {
  it('zeroes every accumulator exactly, static bodies included', () => {
    const s = createBodyStore(4)
    add(s, disc('a'), 0)
    add(s, disc('wall', { static: true }), 1)
    for (let i = 0; i < 2; i++) { s.fx[i] = 1.5; s.fy[i] = -2.5; s.torque[i] = 7 }
    clearForces(s)
    for (let i = 0; i < 2; i++) {
      expect(s.fx[i]).toBe(0)
      expect(s.fy[i]).toBe(0)
      expect(s.torque[i]).toBe(0)
    }
  })
})

describe('applyImpulseAt', () => {
  it('changes only linear velocity for an impulse through the centre of mass', () => {
    const s = createBodyStore(4)
    add(s, { shape: { kind: 'box', width: 2, height: 2 }, position: { x: 0, y: 0 }, id: 'b' }, 0)
    applyImpulseAt(s, 0, 4, 0, s.cx[0], s.cy[0])
    expect(s.vx[0]).toBe(1)              // 4 * invMass(1/4)
    expect(s.w[0]).toBe(0)
  })

  it('spins the body for an off-centre impulse, CCW positive', () => {
    const s = createBodyStore(4)
    add(s, { shape: { kind: 'box', width: 2, height: 2 }, position: { x: 0, y: 0 }, id: 'b' }, 0)
    // Impulse +x applied below the centre of mass: r x i is positive, so it rotates CCW.
    applyImpulseAt(s, 0, 1, 0, 0, -1)
    expect(s.w[0]).toBeGreaterThan(0)
    expect(s.w[0]).toBeCloseTo(1 * s.invInertia[0], 12)

    const t = createBodyStore(4)
    add(t, { shape: { kind: 'box', width: 2, height: 2 }, position: { x: 0, y: 0 }, id: 'b' }, 0)
    applyImpulseAt(t, 0, 1, 0, 0, 1)
    expect(t.w[0]).toBeLessThan(0)
  })

  it('is a no-op on a static body and never produces NaN', () => {
    const s = createBodyStore(4)
    add(s, disc('wall', { static: true }), 0)
    applyImpulseAt(s, 0, 1e6, -1e6, 3, 4)
    expect(s.vx[0]).toBe(0)
    expect(s.vy[0]).toBe(0)
    expect(s.w[0]).toBe(0)
  })

  it('still applies to a sleeping body — waking is the caller\'s job', () => {
    const s = createBodyStore(4)
    add(s, disc('a'), 0)
    s.flags[0] |= BodyFlag.Asleep
    applyImpulseAt(s, 0, 1, 0, s.cx[0], s.cy[0])
    expect(s.vx[0]).toBeGreaterThan(0)
  })
})
