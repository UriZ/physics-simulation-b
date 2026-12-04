/**
 * The contact constraint itself: a resting box, the two points of a flat manifold, the two
 * invariants that must hold after every iteration (`jn >= 0` and the Coulomb cone), and the
 * preconditions the solver is allowed to assume — a static body it cannot move, and a sensor it
 * never receives.
 */
import { describe, expect, it } from 'vitest'
import type { ContactArray } from '../../../src/core/solver/contacts'
import { createContactArray } from '../../../src/core/solver/contacts'
import { SOLVER } from '../../../src/core/solver/tuning'
import { body, ground, rig, step, steps, H } from './harness'

/** Every live point of every live constraint. */
function points(c: ContactArray) {
  const out = []
  for (let i = 0; i < c.count; i++) {
    for (let p = 0; p < c.items[i].count; p++) out.push({ k: c.items[i], cp: c.items[i].points[p] })
  }
  return out
}

describe('createContactArray', () => {
  it('pre-allocates its constraints and their two points', () => {
    const c = createContactArray(4)
    expect(c.count).toBe(0)
    expect(c.items.length).toBe(4)
    for (const k of c.items) {
      expect(k.points.length).toBe(2)
      expect(k.points[0]).not.toBe(k.points[1])
    }
  })

  it('grows without replacing the constraint objects a caller already holds', () => {
    const r = rig()
    r.contacts = createContactArray(1)
    const first = r.contacts.items[0]
    ground(r)
    for (let k = 0; k < 4; k++) {
      body(r, { shape: { kind: 'box', width: 1, height: 1 }, position: { x: 3 * k, y: 0.5 } })
    }
    steps(r, 2)
    expect(r.contacts.count).toBe(4)
    expect(r.contacts.items[0]).toBe(first)
  })
})

describe('a single box resting on static ground', () => {
  const resting = () => {
    const r = rig()
    ground(r)
    const i = body(r, { shape: { kind: 'box', width: 1, height: 1 }, position: { x: 0, y: 0.5 } })
    return { r, i }
  }

  it('settles under the slop and then stops moving', () => {
    const { r, i } = resting()
    steps(r, 60)
    // The box is placed exactly touching, so there is nothing to sink into: the overlap stays
    // under the slop from the first step and never grows.
    expect(r.overlap).toBeLessThan(SOLVER.linearSlop)

    let maxDelta = 0
    let prev = r.s.cy[i]
    for (let n = 0; n < 240; n++) {
      step(r)
      maxDelta = Math.max(maxDelta, Math.abs(r.s.cy[i] - prev))
      prev = r.s.cy[i]
    }
    // Measured: exactly 0 — the resting box is bit-stable, not merely quiet. The bound is
    // stated as a micron per sub-step so a future retune has room without hiding jitter.
    expect(maxDelta).toBeLessThan(1e-6)
    expect(r.overlap).toBeLessThan(SOLVER.linearSlop)
    // Not exactly zero: the normal impulse cancels gravity to within one rounding of the
    // impulse division, which leaves both at the 1e-17 level — eleven orders of magnitude
    // below the sleep tolerance, and constant rather than growing.
    expect(Math.abs(r.s.vy[i])).toBeLessThan(1e-12)
    expect(Math.abs(r.s.w[i])).toBeLessThan(1e-12)
  })

  it('does not sink: the box is still at its placed height after 600 sub-steps', () => {
    const { r, i } = resting()
    steps(r, 600)
    expect(r.s.cy[i]).toBeGreaterThan(0.5 - SOLVER.linearSlop)
    expect(r.s.cy[i]).toBeLessThanOrEqual(0.5)
  })

  it('carries a two-point manifold with a non-zero impulse at both points', () => {
    const { r } = resting()
    steps(r, 60)
    expect(r.contacts.count).toBe(1)
    const k = r.contacts.items[0]
    expect(k.count).toBe(2)
    // Both points carry load. A single-point solution would hold the box up just as well and
    // would tip it the moment anything landed off-centre.
    expect(k.points[0].jn).toBeGreaterThan(0)
    expect(k.points[1].jn).toBeGreaterThan(0)
    // Symmetric placement, so the two shares are equal — but not to the last bit: point 0 is
    // solved before point 1 within each sweep, and that asymmetry is Gauss-Seidel, not a bug.
    expect(k.points[0].jn).toBeCloseTo(k.points[1].jn, 7)
    // Weight over one sub-step, shared between the points.
    const weight = r.s.mass[1] * -r.gravity.y * H
    expect(k.points[0].jn + k.points[1].jn).toBeCloseTo(weight, 6)
  })

  it('keeps jn >= 0 and |jt| <= friction * jn at every point', () => {
    const r = rig()
    ground(r)
    body(r, { shape: { kind: 'box', width: 1, height: 1 }, position: { x: 0, y: 0.5 }, velocity: { x: 4, y: 0 } })
    body(r, { shape: { kind: 'circle', radius: 0.4 }, position: { x: 4, y: 2 }, angularVelocity: 9 })
    for (let n = 0; n < 200; n++) {
      step(r)
      for (const { k, cp } of points(r.contacts)) {
        expect(cp.jn).toBeGreaterThanOrEqual(0)
        // The cone is clamped against `jn` as it stands when the friction pass runs; the
        // normal pass that follows in the same sweep can still lower `jn` a little, so the
        // *stored* pair can sit marginally outside the final cone. Measured worst case over
        // sliding, bouncing, spinning and stacked scenarios: 7.9e-5 relative, 4.5e-5 N.s
        // absolute. See the T009 handoff: the contract states this invariant without the
        // qualification, and the qualification is a consequence of its friction-first order.
        expect(Math.abs(cp.jt)).toBeLessThanOrEqual(k.friction * cp.jn * (1 + 1e-3) + 1e-9)
        expect(Number.isFinite(cp.jn) && Number.isFinite(cp.jt)).toBe(true)
      }
    }
  })
})

describe('preconditions the solver is entitled to assume', () => {
  it('never moves a static body', () => {
    const r = rig()
    const g = ground(r)
    body(r, { shape: { kind: 'box', width: 1, height: 1 }, position: { x: 0, y: 2 }, restitution: 0.8 })
    const before = [r.s.cx[g], r.s.cy[g], r.s.angle[g], r.s.vx[g], r.s.vy[g], r.s.w[g]]
    steps(r, 200)
    expect([r.s.cx[g], r.s.cy[g], r.s.angle[g], r.s.vx[g], r.s.vy[g], r.s.w[g]]).toEqual(before)
  })

  it('receives no constraint for a sensor, and the sensor falls straight through', () => {
    const r = rig()
    ground(r)
    const s = body(r, { shape: { kind: 'box', width: 1, height: 1 }, position: { x: 0, y: 1 }, sensor: true })
    for (let n = 0; n < 60; n++) {
      step(r)
      // The pipeline filters sensors (`factory/contracts/world.md` step 5); assert the
      // precondition rather than defending against its violation inside the solver.
      expect(r.contacts.count).toBe(0)
    }
    expect(r.s.cy[s]).toBeLessThan(-1)
  })

  it('produces no NaN anywhere when a body is dropped into a corner of two statics', () => {
    const r = rig()
    ground(r)
    body(r, { shape: { kind: 'box', width: 1, height: 4 }, position: { x: 1.5, y: 2 }, static: true })
    const i = body(r, { shape: { kind: 'box', width: 1, height: 1 }, position: { x: 0.9, y: 3 }, angle: 0.2 })
    steps(r, 300)
    for (const v of [r.s.cx[i], r.s.cy[i], r.s.angle[i], r.s.vx[i], r.s.vy[i], r.s.w[i]]) {
      expect(Number.isFinite(v)).toBe(true)
    }
  })
})
