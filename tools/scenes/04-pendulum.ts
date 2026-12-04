/**
 * §6 `04-pendulum`: a 1 m distance joint from a world anchor, released at a small angle.
 *
 * `length` is **omitted on purpose**. A distance joint's rest length defaults to the current
 * anchor separation (TRAPS, T005), so placing the bob exactly 1 m from the anchor is what puts it
 * at rest length on step 0 — no initial constraint error, no first-step kick, and the period test
 * measures a pendulum rather than a pendulum plus a transient.
 *
 * Release angle 5° from vertical. The small-angle period is `2*pi*sqrt(L/g) = 2.0064 s` at
 * L = 1, g = 9.81, and the first finite-amplitude correction is `1 + phi^2/16 = 1.00048`, i.e.
 * under 1 ms — so the closed form is the right thing to assert against at this amplitude.
 *
 * It also must not fall asleep, which constrains the amplitude from below: peak speed is
 * `L*phi*omega = 0.273 m/s`, and the swing spends only 0.12 s per half-period under
 * `SLEEP.linearTolerance` (0.05 m/s) against the 0.5 s sleeping needs. At 1° it would sleep at
 * the first extreme and the scene would be a hanging weight.
 *
 * The mount is cosmetic — a static block at the anchor so the scene reads as a pendulum rather
 * than a floating ball. Its underside is at y = 5.0 and the bob never rises above y = 4.004, so
 * it cannot collide.
 */
import { boxBody, circleBody, deg, v2, writeScene } from './lib'
import type { Scene } from '../../src/core/world/scene-types'

export const PENDULUM = {
  anchor: { x: 0, y: 5 },
  length: 1,
  releaseDeg: 5,
  bobRadius: 0.1,
  g: 9.81,
}

/** `2*pi*sqrt(L/g)` — 2.0064 s at L = 1. */
export const idealPeriod = (): number =>
  2 * Math.PI * Math.sqrt(PENDULUM.length / PENDULUM.g)

/** The bob's release position: `length` from the anchor, `releaseDeg` off the downward vertical. */
export function bobStart(): { x: number; y: number } {
  const phi = deg(PENDULUM.releaseDeg)
  return {
    x: PENDULUM.anchor.x + PENDULUM.length * Math.sin(phi),
    y: PENDULUM.anchor.y - PENDULUM.length * Math.cos(phi),
  }
}

export function build(): Scene {
  const p = bobStart()
  return {
    version: 1,
    name: '04-pendulum',
    world: { gravity: v2(0, -PENDULUM.g), fixedTimeStep: 1 / 60, seed: 0 },
    bodies: [
      boxBody('mount', PENDULUM.anchor.x, PENDULUM.anchor.y + 0.15, 0.3, 0.3,
              { static: true, tags: ['mount'] }),
      circleBody('bob', p.x, p.y, PENDULUM.bobRadius, { restitution: 0, tags: ['bob'] }),
    ],
    fields: [],
    joints: [
      {
        id: 'rod',
        kind: 'distance',
        a: 'bob',
        b: null,
        // `anchorA` omitted: it defaults to the body's origin, which for a circle is its centre.
        // `length` omitted: it defaults to the current separation, i.e. exactly 1 m.
        anchorB: v2(PENDULUM.anchor.x, PENDULUM.anchor.y),
      },
    ],
    rules: [],
  }
}

export const stem = '04-pendulum'
export const emit = (): void => writeScene(stem, build())
