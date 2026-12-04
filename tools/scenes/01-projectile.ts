/**
 * §6 `01-projectile`: one circle launched over flat ground, gravity only.
 *
 * The numbers exist to make the *assertion* possible, not to look pretty:
 *
 *  - `restitution: 0` on **the ground as well as the ball**. The pair's restitution is
 *    `max(ea, eb)` (TRAPS, T012), so leaving the ground at the §2 default of 0.2 makes the ball
 *    bounce and there is no single "lands on the ground" moment to assert.
 *  - The ground is 200 m long because a circle that lands rolling does not stop: friction drives
 *    rolling without slipping and nothing in SPEC §4 models rolling resistance, so the ball keeps
 *    its 8 m/s for the rest of the run. 600 steps is 10 s; landing is at t ≈ 2.91 s at x ≈ 3.3,
 *    and 7.1 s of rolling covers 57 m. A shorter ground would have the ball roll off the end,
 *    which is not a defect but is not what the scene is for either.
 *  - The launch is 8 m/s horizontally and 14 m/s vertically from 1 m up, which puts the apex at
 *    y ≈ 10.99 and the flight at 174 sub-steps — long enough that the trajectory test has a real
 *    sample, short enough to fit well inside the gate's 600.
 */
import { boxBody, circleBody, v2, writeScene } from './lib'
import type { Scene } from '../../src/core/world/scene-types'

export const LAUNCH = {
  x0: -20, y0: 1,
  vx: 8, vy: 14,
  radius: 0.25,
  /** Ground top surface, so the resting height of the ball's centre is exactly `radius`. */
  groundTop: 0,
}

export function build(): Scene {
  return {
    version: 1,
    name: '01-projectile',
    world: { gravity: v2(0, -9.81), fixedTimeStep: 1 / 60, seed: 0 },
    bodies: [
      boxBody('ground', 0, LAUNCH.groundTop - 0.5, 200, 1,
              { static: true, restitution: 0, friction: 0.3, tags: ['ground'] }),
      circleBody('ball', LAUNCH.x0, LAUNCH.y0, LAUNCH.radius, {
        velocity: v2(LAUNCH.vx, LAUNCH.vy),
        restitution: 0,
        friction: 0.3,
        tags: ['projectile'],
      }),
    ],
    fields: [],
    joints: [],
    rules: [],
  }
}

export const stem = '01-projectile'
export const emit = (): void => writeScene(stem, build())
