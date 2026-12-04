/**
 * §6 `06-attractor`: a radial inverse-square field with several bodies in orbit.
 *
 * **World gravity is zero here.** A `{0, -9.81}` background would turn every orbit into a
 * parabola-plus-attraction and nothing would stay in a bounded orbit; §3's `world.gravity` is
 * the per-scene override that makes this scene possible at all.
 *
 * The orbital speeds are not tuned by eye. `fields.md` fixes the radial acceleration magnitude at
 * `strength / r^2` for `falloff: 'inverseSquare'`, so a circular orbit needs
 * `v^2 / r = strength / r^2`, i.e.
 *
 *     v = sqrt(strength / r)
 *
 * which T007 pinned and verified numerically (`strength = 12` gives `3` at `r = 2` and `0.75` at
 * `r = 4` for the *acceleration*; the speeds here are `sqrt(12/r)`). Four orbiters at r = 2, 2.5,
 * 3 and 4 get 2.449, 2.191, 2.000 and 1.732 m/s, all counter-clockwise, all started at a
 * different compass point so the scene reads as four orbits rather than one line of beads.
 *
 * The radii are concentric and the bodies are 0.12 m, so no two orbiters can meet: the smallest
 * radial gap is 0.5 m against a 0.24 m combined diameter. The 0.4 m static "sun" at the origin is
 * cosmetic (a static body is never touched by a field) and the innermost orbit clears it by
 * 1.48 m.
 *
 * Nothing here sleeps: the slowest orbiter moves at 1.73 m/s against `SLEEP.linearTolerance` of
 * 0.05, and in any case a field can never wake a sleeper (ADR-006) — an orbiter that *did* fall
 * asleep would stay asleep for the rest of the run, which is the failure the speed margin rules
 * out.
 */
import { circleBody, v2, writeScene } from './lib'
import type { BodyDesc } from '../../src/core/types'
import type { Scene } from '../../src/core/world/scene-types'

export const ATTRACTOR = {
  strength: 12,
  /** Orbit radii, and the compass angle each body starts at (radians, CCW from +x). */
  orbits: [
    { r: 2, phase: 0 },
    { r: 2.5, phase: Math.PI * 1.5 },
    { r: 3, phase: Math.PI },
    { r: 4, phase: Math.PI * 0.5 },
  ],
  bodyRadius: 0.12,
  sunRadius: 0.4,
}

/** The circular-orbit speed at radius `r` for an inverse-square field: `sqrt(strength / r)`. */
export const orbitSpeed = (r: number): number => Math.sqrt(ATTRACTOR.strength / r)

export const orbiterId = (i: number): string => `orbiter${i}`

export function build(): Scene {
  const bodies: BodyDesc[] = [
    circleBody('sun', 0, 0, ATTRACTOR.sunRadius, { static: true, tags: ['attractor'] }),
  ]
  for (let i = 0; i < ATTRACTOR.orbits.length; i++) {
    const { r, phase } = ATTRACTOR.orbits[i]
    const v = orbitSpeed(r)
    // Position on the circle, velocity along the CCW tangent (-sin, cos) * v.
    bodies.push(circleBody(orbiterId(i), r * Math.cos(phase), r * Math.sin(phase),
                           ATTRACTOR.bodyRadius, {
      velocity: v2(-v * Math.sin(phase), v * Math.cos(phase)),
      restitution: 0,
      tags: ['orbiter'],
    }))
  }
  return {
    version: 1,
    name: '06-attractor',
    world: { gravity: v2(0, 0), fixedTimeStep: 1 / 60, seed: 0 },
    bodies,
    fields: [
      { kind: 'radial', center: v2(0, 0), strength: ATTRACTOR.strength, falloff: 'inverseSquare' },
    ],
    joints: [],
    rules: [],
  }
}

export const stem = '06-attractor'
export const emit = (): void => writeScene(stem, build())
