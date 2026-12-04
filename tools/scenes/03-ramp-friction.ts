/**
 * §6 `03-ramp-friction`: three identical boxes on static ramps at 10°, 25° and 40°, friction 0.5.
 *
 * **The whole point of the scene is a contrast, and it is decided by one number.** Coulomb
 * friction holds a block on an incline while `tan(theta) <= mu`; with `mu = 0.5` the critical
 * angle is `atan(0.5) = 26.565°`. So 10° (`tan = 0.176`) and 25° (`tan = 0.466`) must *not*
 * slide and 40° (`tan = 0.839`) must. A scene where all three stick, or all three slide, is wrong
 * even though it loads — which is why `test/scenes/03-ramp-friction.test.ts` asserts all three
 * individually rather than asserting "something moved".
 *
 * 25° is intentionally close to the critical angle: 1.6° of margin. That is the discriminating
 * case, and softening it to 20° would make the test pass for a solver whose friction cone was
 * 20% too loose.
 *
 * Geometry. Each ramp is a static box of length `RAMP.length` and thickness `RAMP.thickness`
 * rotated by `theta`, with its centre lifted so the ramp's **downhill bottom corner** sits on the
 * ground plane (`y0 = L/2 * sin(theta) + t/2 * cos(theta)`): every ramp then meets the ground at
 * its foot and climbs away, which is both what a ramp looks like and what lets a sliding box run
 * out onto the ground instead of into the void. The ramps' buried ends overlap the ground, which
 * is inert — two static bodies never reach the narrowphase.
 *
 * Each box starts `START_UP` metres up-slope of its ramp's centre and offset along the ramp
 * *normal* by exactly `t/2 + size/2`, i.e. **exactly touching** the ramp surface. A 0.02–0.04 m
 * gap would never reach the narrowphase for bodies with no relative velocity (TRAPS, T012), so a
 * box "just above" its ramp would free-fall instead of resting on it.
 */
import { boxBody, deg, v2, writeScene } from './lib'
import type { BodyDesc, Vec2 } from '../../src/core/types'
import type { Scene } from '../../src/core/world/scene-types'

export const RAMP = {
  angles: [10, 25, 40],
  /** Where each ramp's foot sits, left to right. 12 m apart; a ramp spans at most 8 m of x. */
  xs: [-14, 0, 14],
  length: 8,
  thickness: 0.4,
  groundTop: 0,
  friction: 0.5,
  boxSize: 0.5,
  /** Metres up-slope of the ramp centre where the box starts. */
  startUp: 2.5,
  /** `atan(0.5)` in degrees — the angle the three ramps straddle. */
  criticalDeg: (Math.atan(0.5) * 180) / Math.PI,
}

/** The ramp's centre, lifted so its downhill bottom corner touches `groundTop`. */
export function rampCentre(i: number): Vec2 {
  const t = deg(RAMP.angles[i])
  return {
    x: RAMP.xs[i] + (RAMP.length / 2) * Math.cos(t),
    y: RAMP.groundTop + (RAMP.length / 2) * Math.sin(t) + (RAMP.thickness / 2) * Math.cos(t),
  }
}

/** Unit vector up the slope. A box's displacement is measured along this. */
export const upSlope = (i: number): Vec2 => {
  const t = deg(RAMP.angles[i])
  return { x: Math.cos(t), y: Math.sin(t) }
}

/** The box's starting centre: up-slope of the ramp centre, exactly on the ramp surface. */
export function boxCentre(i: number): Vec2 {
  const t = deg(RAMP.angles[i])
  const c = rampCentre(i)
  const u = upSlope(i)
  // Ramp surface normal, pointing away from the ramp body.
  const nx = -Math.sin(t), ny = Math.cos(t)
  const off = RAMP.thickness / 2 + RAMP.boxSize / 2
  return { x: c.x + u.x * RAMP.startUp + nx * off, y: c.y + u.y * RAMP.startUp + ny * off }
}

export const rampId = (i: number): string => `ramp${RAMP.angles[i]}`
export const blockId = (i: number): string => `block${RAMP.angles[i]}`

export function build(): Scene {
  const bodies: BodyDesc[] = [
    boxBody('ground', 0, RAMP.groundTop - 0.5, 48, 1,
            { static: true, material: 'rough', tags: ['ground'] }),
  ]
  for (let i = 0; i < RAMP.angles.length; i++) {
    const c = rampCentre(i)
    bodies.push(boxBody(rampId(i), c.x, c.y, RAMP.length, RAMP.thickness, {
      static: true,
      angle: deg(RAMP.angles[i]),
      material: 'rough',
      tags: ['ramp'],
    }))
  }
  for (let i = 0; i < RAMP.angles.length; i++) {
    const b = boxCentre(i)
    bodies.push(boxBody(blockId(i), b.x, b.y, RAMP.boxSize, RAMP.boxSize, {
      angle: deg(RAMP.angles[i]),
      material: 'rough',
      tags: ['block'],
    }))
  }
  return {
    version: 1,
    name: '03-ramp-friction',
    world: { gravity: v2(0, -9.81), fixedTimeStep: 1 / 60, seed: 0 },
    materials: {
      // §6 says "friction 0.5", on both sides of the pair: friction combines as the geometric
      // mean, so putting 0.5 on only one side would give an effective mu of sqrt(0.5*0.3).
      rough: { density: 1, restitution: 0, friction: RAMP.friction },
    },
    bodies,
    fields: [],
    joints: [],
    rules: [],
  }
}

export const stem = '03-ramp-friction'
export const emit = (): void => writeScene(stem, build())
