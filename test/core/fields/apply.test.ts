/**
 * `applyFields`: the three kinds, the region matrix, and the four ways this module can be
 * subtly wrong — a mass term in `uniform`, a sign error in `radial`, a drag that overshoots
 * zero, and a field that touches a body it must not touch.
 */
import { describe, expect, it } from 'vitest'
import type { FieldDesc, Region } from '../../../src/core/types'
import { BodyFlag } from '../../../src/core/bodies/store'
import { isAsleep } from '../../../src/core/bodies/store'
import { FIELD } from '../../../src/core/fields/tuning'
import { H, V, affects, apply, disc, field, putToSleep, rig, vel } from './harness'

/** One probe of each kind, chosen so that each one visibly changes the probe body's velocity. */
const KINDS: ReadonlyArray<readonly [string, (region?: Region) => FieldDesc]> = [
  ['uniform', (region) => ({ kind: 'uniform', force: V(3, -2), region })],
  ['radial', (region) => ({ kind: 'radial', center: V(0, 10), strength: 4, region })],
  ['drag', (region) => ({ kind: 'drag', linear: 1.5, angular: 0.5, region })],
]

const EPS = 1e-9

describe('region restriction — every field kind x every region kind', () => {
  const cases: ReadonlyArray<readonly [string, Region | undefined, [number, number], [number, number] | null]> = [
    // name, region, a point just inside (on the boundary, which is inclusive), a point just outside
    ['omitted', undefined, [1234, -5678], null],
    ['all', { kind: 'all' }, [1234, -5678], null],
    ['aabb', { kind: 'aabb', min: V(-1, -1), max: V(1, 1) }, [1, 0], [1 + EPS, 0]],
    ['circle', { kind: 'circle', center: V(0, 0), radius: 1 }, [1, 0], [1 + EPS, 0]],
  ]

  for (const [kindName, make] of KINDS) {
    for (const [regionName, region, inside, outside] of cases) {
      it(`${kindName} in a ${regionName} region affects a body inside it`, () => {
        expect(affects(make(region), inside[0], inside[1])).toBe(true)
      })
      if (outside !== null) {
        it(`${kindName} in a ${regionName} region leaves a body just outside it alone`, () => {
          expect(affects(make(region), outside[0], outside[1])).toBe(false)
        })
      } else {
        it(`${kindName} in a ${regionName} region has no outside`, () => {
          // No boundary to straddle: an omitted region and `{kind:'all'}` are the whole world.
          expect(affects(make(region), 1e7, -1e7)).toBe(true)
        })
      }
    }
  }
})

describe('uniform', () => {
  it('is a force per unit mass, so two very different masses change bit-identically', () => {
    // The whole point of the kind: `uniform` is a second gravity. `Object.is`, not
    // `toBeCloseTo` — an `invMass` term in there would show up as a difference in the last bits
    // long before it showed up as a visible difference in a scene.
    const r = rig()
    const light = disc(r, 0, 0, { density: 0.01 })
    const heavy = disc(r, 1, 0, { density: 7800 })
    expect(r.s.mass[heavy] / r.s.mass[light]).toBeGreaterThan(1e5)

    field(r, { kind: 'uniform', force: V(3, -2) })
    apply(r)

    expect(Object.is(r.s.vx[light], r.s.vx[heavy])).toBe(true)
    expect(Object.is(r.s.vy[light], r.s.vy[heavy])).toBe(true)
    expect(r.s.vx[light]).toBeCloseTo(3 * H, 15)
    expect(r.s.vy[light]).toBeCloseTo(-2 * H, 15)
  })

  it('leaves angular velocity alone', () => {
    const r = rig()
    const i = disc(r, 0, 0, { angularVelocity: 2 })
    field(r, { kind: 'uniform', force: V(5, 5) })
    apply(r)
    expect(r.s.w[i]).toBe(2)
  })

  it('affects a sensor body — a sensor is excluded from contact response only', () => {
    const r = rig()
    const i = disc(r, 0, 0, { sensor: true })
    field(r, { kind: 'uniform', force: V(1, 0) })
    apply(r)
    expect(r.s.vx[i]).toBeCloseTo(H, 15)
  })
})

describe('radial', () => {
  it('pulls towards the centre for a positive strength and away for a negative one', () => {
    const r = rig()
    const i = disc(r, 2, 0)
    field(r, { kind: 'radial', center: V(0, 0), strength: 5 })
    apply(r)
    expect(r.s.vx[i]).toBeLessThan(0)          // +strength attracts (§2)

    const r2 = rig()
    const j = disc(r2, 2, 0)
    field(r2, { kind: 'radial', center: V(0, 0), strength: -5 })
    apply(r2)
    expect(r2.s.vx[j]).toBeGreaterThan(0)
  })

  it('points at the centre from an off-axis position', () => {
    const r = rig()
    const i = disc(r, 3, 4)                     // distance 5 from the origin
    field(r, { kind: 'radial', center: V(0, 0), strength: 10, falloff: 'none' })
    apply(r)
    // Direction is the unit vector towards the centre: (-0.6, -0.8).
    expect(r.s.vx[i]).toBeCloseTo(-0.6 * 10 * H, 15)
    expect(r.s.vy[i]).toBeCloseTo(-0.8 * 10 * H, 15)
  })

  it('matches each falloff closed form at two radii', () => {
    // `fields.md` fixes these magnitudes: strength, strength/r, strength/r^2. `scene-author`
    // derives `06-attractor`'s orbital radii from exactly these, so do not renormalise them.
    const strength = 12
    const expected: Record<string, [number, number]> = {
      none: [strength, strength],
      linear: [strength / 2, strength / 4],
      inverseSquare: [strength / 4, strength / 16],
    }
    for (const falloff of ['none', 'linear', 'inverseSquare'] as const) {
      const r = rig()
      const near = disc(r, 2, 0)
      const far = disc(r, 4, 0)
      field(r, { kind: 'radial', center: V(0, 0), strength, falloff })
      apply(r)
      const [mNear, mFar] = expected[falloff]
      expect(r.s.vx[near]).toBeCloseTo(-mNear * H, 15)
      expect(r.s.vx[far]).toBeCloseTo(-mFar * H, 15)
      expect(r.s.vy[near]).toBe(0)
    }
  })

  it("defaults an omitted falloff to 'none'", () => {
    const r = rig()
    const a = disc(r, 2, 0)
    field(r, { kind: 'radial', center: V(0, 0), strength: 7 })
    apply(r)
    const r2 = rig()
    const b = disc(r2, 2, 0)
    field(r2, { kind: 'radial', center: V(0, 0), strength: 7, falloff: 'none' })
    apply(r2)
    expect(Object.is(r.s.vx[a], r2.s.vx[b])).toBe(true)
  })

  it('stays finite for a body exactly at the centre, at every falloff', () => {
    for (const falloff of ['none', 'linear', 'inverseSquare'] as const) {
      const r = rig()
      const i = disc(r, 0, 0)
      field(r, { kind: 'radial', center: V(0, 0), strength: 1e6, falloff })
      apply(r)
      expect(Number.isFinite(r.s.vx[i])).toBe(true)
      expect(Number.isFinite(r.s.vy[i])).toBe(true)
      // There is no direction at the centre, so the acceleration is exactly zero rather than
      // an arbitrary one. `minRadius` is what makes the magnitude finite; `dx = dy = 0` is what
      // makes the direction harmless.
      expect(r.s.vx[i]).toBe(0)
      expect(r.s.vy[i]).toBe(0)
    }
  })

  it('caps the inverse-square magnitude at minRadius instead of blowing up', () => {
    const strength = 1
    // Well inside `minRadius`: `r` is the floor, so the magnitude is strength/minRadius^2 and
    // the direction is scaled by dist/minRadius rather than normalised.
    const dist = FIELD.minRadius / 10
    const r = rig()
    const i = disc(r, dist, 0)
    field(r, { kind: 'radial', center: V(0, 0), strength, falloff: 'inverseSquare' })
    apply(r)
    const mag = strength / (FIELD.minRadius * FIELD.minRadius)
    expect(r.s.vx[i]).toBeCloseTo(-mag * (dist / FIELD.minRadius) * H, 9)
    expect(Number.isFinite(r.s.vx[i])).toBe(true)
  })

  it('leaves angular velocity alone', () => {
    const r = rig()
    const i = disc(r, 2, 3, { angularVelocity: -1.5 })
    field(r, { kind: 'radial', center: V(0, 0), strength: 100 })
    apply(r)
    expect(r.s.w[i]).toBe(-1.5)
  })
})

describe('drag', () => {
  it('damps linear and angular velocity by 1 - rate*h', () => {
    const r = rig()
    const i = disc(r, 0, 0, { velocity: V(3, -4), angularVelocity: 2 })
    field(r, { kind: 'drag', linear: 1.2, angular: 0.6 })
    apply(r)
    expect(r.s.vx[i]).toBeCloseTo(3 * (1 - 1.2 * H), 15)
    expect(r.s.vy[i]).toBeCloseTo(-4 * (1 - 1.2 * H), 15)
    expect(r.s.w[i]).toBeCloseTo(2 * (1 - 0.6 * H), 15)
  })

  it('leaves angular velocity alone when `angular` is omitted', () => {
    const r = rig()
    const i = disc(r, 0, 0, { velocity: V(1, 0), angularVelocity: 2 })
    field(r, { kind: 'drag', linear: 5 })
    apply(r)
    expect(r.s.w[i]).toBe(2)
    expect(r.s.vx[i]).toBeLessThan(1)
  })

  /**
   * The mirror of the test above, and the case nothing covered (D019): the early return is
   * `lf === 1 && af === 1`, so weakening it to `lf === 1` leaves an angular-only drag doing
   * nothing at all. A scene that damps spin and not travel is entirely plausible.
   */
  it('damps angular velocity alone when `linear` is zero', () => {
    const r = rig()
    const i = disc(r, 0, 0, { velocity: V(1, -2), angularVelocity: 3 })
    field(r, { kind: 'drag', linear: 0, angular: 2 })
    apply(r)
    expect(r.s.w[i]).toBeCloseTo(3 * (1 - 2 * H), 15)
    expect(r.s.vx[i]).toBe(1)
    expect(r.s.vy[i]).toBe(-2)
  })

  it('never reverses a velocity, at any rate, including absurd ones', () => {
    // A drag that overshoots zero is an energy *source* and shows up in an energy oracle as
    // injection. `maxDragFactor` is what forbids it.
    for (const linear of [1, 59, 60, 61, 1e3, 1e9, Number.MAX_VALUE, Infinity]) {
      const r = rig()
      const i = disc(r, 0, 0, { velocity: V(3, -4), angularVelocity: 5 })
      field(r, { kind: 'drag', linear, angular: linear })
      apply(r)
      const v = vel(r, i)
      expect(Number.isFinite(v.vx) && Number.isFinite(v.vy) && Number.isFinite(v.w)).toBe(true)
      expect(v.vx).toBeGreaterThanOrEqual(0)      // was +3
      expect(v.vx).toBeLessThanOrEqual(3)
      expect(v.vy).toBeLessThanOrEqual(0)         // was -4
      expect(v.vy).toBeGreaterThanOrEqual(-4)
      expect(v.w).toBeGreaterThanOrEqual(0)       // was +5
      expect(v.w).toBeLessThanOrEqual(5)
    }
  })

  it('writes a true +0, not -0, when it removes the whole velocity', () => {
    // `v * 0` is `-0` for a negative `v`. `-0` is arithmetically fine and breaks `Object.is`
    // comparisons in oracles and does not survive a JSON round-trip (`factory/state/TRAPS.md`).
    const r = rig()
    const i = disc(r, 0, 0, { velocity: V(-3, -4), angularVelocity: -5 })
    field(r, { kind: 'drag', linear: 1e9, angular: 1e9 })
    apply(r)
    expect(Object.is(r.s.vx[i], 0)).toBe(true)
    expect(Object.is(r.s.vy[i], 0)).toBe(true)
    expect(Object.is(r.s.w[i], 0)).toBe(true)
  })

  it('decays monotonically towards zero over many sub-steps without changing sign', () => {
    const r = rig()
    const i = disc(r, 0, 0, { velocity: V(10, -10), angularVelocity: 10 })
    field(r, { kind: 'drag', linear: 20, angular: 20 })
    let prev = 10
    for (let n = 0; n < 200; n++) {
      apply(r)
      expect(r.s.vx[i]).toBeGreaterThanOrEqual(0)
      expect(r.s.vx[i]).toBeLessThanOrEqual(prev)
      prev = r.s.vx[i]
    }
    expect(r.s.vx[i]).toBeLessThan(1e-3)
    expect(r.s.vy[i]).toBeGreaterThan(-1e-3)
  })

  it('clamps a negative rate to zero rather than becoming an accelerator', () => {
    const r = rig()
    const i = disc(r, 0, 0, { velocity: V(2, 0), angularVelocity: 3 })
    field(r, { kind: 'drag', linear: -50, angular: -50 })
    apply(r)
    expect(r.s.vx[i]).toBe(2)
    expect(r.s.w[i]).toBe(3)
  })

  it('is mass-independent, like the other kinds', () => {
    const r = rig()
    const light = disc(r, 0, 0, { density: 0.01, velocity: V(1, 0) })
    const heavy = disc(r, 1, 0, { density: 7800, velocity: V(1, 0) })
    field(r, { kind: 'drag', linear: 3 })
    apply(r)
    expect(Object.is(r.s.vx[light], r.s.vx[heavy])).toBe(true)
  })
})

describe('bodies fields must not touch', () => {
  for (const [kindName, make] of KINDS) {
    it(`${kindName} leaves a sleeping body untouched and asleep`, () => {
      // ADR-006: fields never wake a sleeper. A world-sized drag field would otherwise hold all
      // 300 bodies of `08-stress-300` awake forever.
      const r = rig()
      const i = disc(r, 0, 0, { velocity: V(1, 1), angularVelocity: 1 })
      putToSleep(r, i)
      field(r, make(undefined))
      apply(r)
      expect(vel(r, i)).toEqual({ vx: 0, vy: 0, w: 0 })
      expect(isAsleep(r.s, i)).toBe(true)
      expect(r.s.sleepTimer[i]).toBe(0)
    })

    it(`${kindName} leaves a static body untouched`, () => {
      const r = rig()
      const i = disc(r, 0, 0, { static: true })
      // A static body's velocity is normally zero; a non-zero one here makes a drag multiply
      // or a uniform add visible if the skip were missing.
      r.s.vx[i] = 1
      r.s.vy[i] = 1
      r.s.w[i] = 1
      field(r, make(undefined))
      apply(r)
      expect(vel(r, i)).toEqual({ vx: 1, vy: 1, w: 1 })
      expect(r.s.mass[i]).toBe(Infinity)      // and nothing read `mass`, so nothing is NaN
    })
  }

  it('skips a sleeping body without disturbing its awake neighbours', () => {
    const r = rig()
    const sleeper = disc(r, 0, 0)
    const awake = disc(r, 1, 0)
    putToSleep(r, sleeper)
    field(r, { kind: 'uniform', force: V(0, -5) })
    apply(r)
    expect(r.s.vy[sleeper]).toBe(0)
    expect(r.s.vy[awake]).toBeCloseTo(-5 * H, 15)
    expect((r.s.flags[sleeper] & BodyFlag.Asleep) !== 0).toBe(true)
  })
})

describe('composition, order and finiteness', () => {
  it('accumulates every field, in insertion order', () => {
    const r = rig()
    const i = disc(r, 0, 0)
    field(r, { kind: 'uniform', force: V(1, 0) })
    field(r, { kind: 'uniform', force: V(2, 0) })
    apply(r)
    expect(r.s.vx[i]).toBeCloseTo(3 * H, 15)

    // Order matters observably once a drag is involved: drag scales what is already there, so
    // uniform-then-drag and drag-then-uniform are different worlds. The contract fixes the
    // order as field insertion order.
    const a = rig()
    const ia = disc(a, 0, 0)
    field(a, { kind: 'uniform', force: V(60, 0) })
    field(a, { kind: 'drag', linear: 30 })
    apply(a)

    const b = rig()
    const ib = disc(b, 0, 0)
    field(b, { kind: 'drag', linear: 30 })
    field(b, { kind: 'uniform', force: V(60, 0) })
    apply(b)

    expect(a.s.vx[ia]).toBeCloseTo(60 * H * (1 - 30 * H), 15)
    expect(b.s.vx[ib]).toBeCloseTo(60 * H, 15)
    expect(a.s.vx[ia]).not.toBe(b.s.vx[ib])
  })

  it('is bit-identical when the same store is applied twice from the same state', () => {
    const build = (): ReturnType<typeof rig> => {
      const r = rig()
      for (let n = 0; n < 12; n++) {
        disc(r, Math.cos(n) * 3, Math.sin(n) * 3, { velocity: V(Math.sin(n), Math.cos(n)), angularVelocity: n * 0.1, density: 1 + n })
      }
      field(r, { kind: 'uniform', force: V(0.5, -1.5) })
      field(r, { kind: 'radial', center: V(0, 0), strength: 9, falloff: 'inverseSquare' })
      field(r, { kind: 'drag', linear: 0.8, angular: 0.4, region: { kind: 'circle', center: V(0, 0), radius: 2.5 } })
      return r
    }
    const a = build()
    const b = build()
    for (let step = 0; step < 50; step++) {
      apply(a)
      apply(b)
    }
    for (let i = 0; i < a.s.count; i++) {
      expect(Object.is(a.s.vx[i], b.s.vx[i])).toBe(true)
      expect(Object.is(a.s.vy[i], b.s.vy[i])).toBe(true)
      expect(Object.is(a.s.w[i], b.s.w[i])).toBe(true)
    }
  })

  it('never writes a non-finite velocity, even for a non-finite desc', () => {
    const descs: FieldDesc[] = [
      { kind: 'uniform', force: V(NaN, 1) },
      { kind: 'uniform', force: V(Infinity, 0) },
      { kind: 'radial', center: V(NaN, 0), strength: 1 },
      { kind: 'radial', center: V(0, 0), strength: NaN, falloff: 'inverseSquare' },
      { kind: 'radial', center: V(0, 0), strength: Infinity },
      { kind: 'drag', linear: NaN, angular: NaN },
      { kind: 'drag', linear: Infinity },
    ]
    for (const desc of descs) {
      const r = rig()
      const i = disc(r, 1, 2, { velocity: V(1, -1), angularVelocity: 1 })
      field(r, desc)
      apply(r)
      const v = vel(r, i)
      expect([v.vx, v.vy, v.w].every(Number.isFinite), JSON.stringify(desc)).toBe(true)
    }
  })

  it('is a no-op for an empty store', () => {
    const r = rig()
    const i = disc(r, 0, 0, { velocity: V(1, 2), angularVelocity: 3 })
    apply(r)
    expect(vel(r, i)).toEqual({ vx: 1, vy: 2, w: 3 })
  })

  /**
   * One desc of every kind, because `uniform` alone cannot see this guard at all (D020): its own
   * `Number.isFinite(dvx)` check catches `1 * NaN` downstream, so the test this replaces passed
   * with `applyFields`'s `h` guard deleted. The `h` guard is the *only* protection for the other
   * two: `drag` computes `lf = 1 - Math.min(linear * h, maxDragFactor)`, and `Math.min(NaN, x)`
   * is `NaN`, so `lf === 1 && af === 1` is false and NaN velocities get written; `radial`
   * computes `a = mag * h / r`, which is non-finite for either an `h` of `NaN` or one of
   * `Infinity` without the strength being anything but finite.
   */
  it('is a no-op for a non-finite h, for every field kind', () => {
    const descs: FieldDesc[] = [
      { kind: 'uniform', force: V(1, 1) },
      { kind: 'drag', linear: 1, angular: 1 },
      { kind: 'radial', center: V(0, 10), strength: 4, falloff: 'inverseSquare' },
    ]
    for (const desc of descs) {
      for (const h of [NaN, Infinity, -Infinity]) {
        const r = rig()
        const i = disc(r, 0, 0, { velocity: V(1, 2), angularVelocity: 3 })
        field(r, desc)
        apply(r, h)
        expect(vel(r, i), `${JSON.stringify(desc)} at h=${h}`).toEqual({ vx: 1, vy: 2, w: 3 })
      }
    }
  })
})
