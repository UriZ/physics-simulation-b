/**
 * §6 `06-attractor`: four bodies in bounded orbits around an inverse-square radial field, for
 * thousands of sub-steps — neither escaping nor collapsing.
 *
 * The orbital speeds are not fitted. `fields.md` fixes the radial acceleration magnitude at
 * `strength / r^2` for `falloff: 'inverseSquare'`, so `v^2 / r = strength / r^2` gives
 * `v = sqrt(strength / r)`; T007 pinned that and verified the closed forms numerically. This file
 * asserts the field magnitude *directly* from a one-sub-step velocity change before it asserts
 * anything about the orbits, so a failure separates "the field law is wrong" from "the integrator
 * does not hold a circle".
 *
 * Measured over 6000 sub-steps (100 s — 19.5 orbits of the innermost body): radius stays within
 * **1.04%, 0.74%, 0.56% and 0.36%** of its initial value at r = 2, 2.5, 3 and 4. The bound is a
 * breathing band, not drift: symplectic Euler conserves a shadow Hamiltonian, so the orbit is a
 * closed curve slightly off the true circle rather than a spiral.
 */
import { describe, expect, it } from 'vitest'
import { ATTRACTOR, orbitSpeed, orbiterId } from '../../tools/scenes/06-attractor'
import { H, bodyOf, expectFinite, loadBenchmark, loadBenchmark as load } from './harness'

const N = ATTRACTOR.orbits.length
const STEPS = 6000

describe('06-attractor', () => {
  it('runs with zero world gravity, or there are no orbits to speak of', () => {
    const w = loadBenchmark('06-attractor')
    // A free body with the field removed would be motionless under zero gravity. Easier: a body
    // at the field's centre feels (almost) nothing, so check the scene's own declaration.
    expect(w.serialize().world?.gravity).toEqual({ x: 0, y: 0 })
  })

  it('applies strength / r^2 of acceleration, which is what fixes v = sqrt(strength / r)', () => {
    const w = loadBenchmark('06-attractor')
    const before = ATTRACTOR.orbits.map((_, i) => ({ ...bodyOf(w, orbiterId(i)).velocity }))
    w.step()
    for (let i = 0; i < N; i++) {
      const { r } = ATTRACTOR.orbits[i]
      const after = bodyOf(w, orbiterId(i)).velocity
      const dv = Math.hypot(after.x - before[i].x, after.y - before[i].y)
      // One sub-step of `strength / r^2`. At r = 2 that is 3 m/s^2 and at r = 4 it is 0.75 —
      // the two numbers T007 verified.
      expect(dv / H).toBeCloseTo(ATTRACTOR.strength / (r * r), 6)
      // And the orbit speed the scene authored is the circular-orbit speed for that radius.
      expect(Math.hypot(before[i].x, before[i].y)).toBeCloseTo(orbitSpeed(r), 5)
    }
    expect(ATTRACTOR.strength / (2 * 2)).toBe(3)
    expect(ATTRACTOR.strength / (4 * 4)).toBe(0.75)
  })

  it('keeps all four bodies in bounded orbits for 6000 sub-steps', () => {
    const w = load('06-attractor')
    const r0 = ATTRACTOR.orbits.map((_, i) => {
      const p = bodyOf(w, orbiterId(i)).position
      return Math.hypot(p.x, p.y)
    })
    const minR = [...r0], maxR = [...r0]
    for (let n = 0; n < STEPS; n++) {
      w.step()
      for (let i = 0; i < N; i++) {
        const b = bodyOf(w, orbiterId(i))
        const r = Math.hypot(b.position.x, b.position.y)
        if (r < minR[i]) minR[i] = r
        if (r > maxR[i]) maxR[i] = r
      }
    }
    for (let i = 0; i < N; i++) {
      const b = bodyOf(w, orbiterId(i))
      expectFinite(b)
      // Neither escaping nor collapsing, stated as the two failure modes rather than as one
      // tolerance: measured worst deviation is 1.04%, the bound is 3%.
      expect(maxR[i]).toBeLessThan(r0[i] * 1.03)
      expect(minR[i]).toBeGreaterThan(r0[i] * 0.97)
      // A field can never wake a sleeper (ADR-006), so an orbiter that fell asleep would stay
      // asleep forever and this scene would stop being about orbits.
      expect(b.asleep).toBe(false)
    }
  })

  it('completes whole orbits rather than hanging on an arc', () => {
    const w = load('06-attractor')
    // The inner body's period is `2*pi*r/v = 5.13 s` = 308 sub-steps. Counting sign changes of
    // its y coordinate counts half-orbits, which is what distinguishes an orbit from a body
    // parked at a fixed radius.
    let halfOrbits = 0
    let prev = bodyOf(w, orbiterId(0)).position.y
    for (let n = 0; n < 1000; n++) {
      w.step()
      const y = bodyOf(w, orbiterId(0)).position.y
      if ((prev >= 0 && y < 0) || (prev < 0 && y >= 0)) halfOrbits++
      prev = y
    }
    // 1000 sub-steps is 16.7 s, i.e. 3.25 periods, i.e. 6 half-orbits.
    expect(halfOrbits).toBe(6)
  })

  it('never collides: the orbits are concentric and the static sun is never touched', () => {
    const w = load('06-attractor')
    let contacts = 0
    w.on('contactBegin', () => { contacts++ })
    for (let n = 0; n < STEPS; n++) w.step()
    expect(contacts).toBe(0)
    // The static attractor is unmoved — a field skips static bodies by flag (`fields/apply.ts`).
    const sun = bodyOf(w, 'sun')
    expect(sun.position).toEqual({ x: 0, y: 0 })
    expect(sun.mass).toBe(Infinity)
  })
})
