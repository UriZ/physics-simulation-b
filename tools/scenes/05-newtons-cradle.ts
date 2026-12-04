/**
 * §6 `05-newtons-cradle`: five equal touching circles on pendulum joints, restitution 1.0, one
 * raised.
 *
 * **"Exactly touching" is load-bearing in both directions** (T013 brief). Balls 1..4 sit at
 * centre spacing `2 * radius`, so their separations are 0: if they started overlapping the
 * position pass would shove them apart on sub-step 1 and the transfer would be ruined; if they
 * started separated the incident ball would drive a cascade of five staggered impacts instead of
 * one clean transfer. Ball 0 is the raised one, so its gap to ball 1 is intentional.
 *
 * Equal masses: identical radius and one shared material, so no per-ball density override can
 * drift. Friction 0 — the collisions are head-on and a tangential impulse here would only couple
 * the balls' spins into the transfer.
 *
 * Every rod is rigid (no `stiffness`) and its `length` is omitted, so each resolves to its
 * ball's current 1 m separation from its own anchor directly above it (TRAPS, T005).
 *
 * Restitution 1.0 is §6's. Note that `e = 1` *gains* a little energy per bounce in this engine
 * and the cause is the integrator, not the solver (ADR-013, TRAPS from T009): the restitution
 * reference velocity is captured after gravity has been integrated, so a bounce returns
 * `v + g*h`. The transfer test therefore bounds the outgoing speed from below (most of the
 * incident speed) and does not demand it be `<= 1.0 *` incident.
 */
import { circleBody, deg, v2, writeScene } from './lib'
import type { BodyDesc, Vec2 } from '../../src/core/types'
import type { Scene, SceneJoint } from '../../src/core/world/scene-types'

export const CRADLE = {
  count: 5,
  radius: 0.25,
  /** Rod length, anchor to ball centre. */
  length: 1,
  anchorY: 5,
  /** Ball 0 is pulled back to this angle off the downward vertical. */
  raiseDeg: 40,
  g: 9.81,
}

export const ballId = (i: number): string => `ball${i}`

/** Anchor of ball `i`: directly above its hanging position, spaced by one ball diameter. */
export const anchorOf = (i: number): Vec2 => ({
  x: (i - (CRADLE.count - 1) / 2) * 2 * CRADLE.radius,
  y: CRADLE.anchorY,
})

/** Where ball `i` starts. Ball 0 is raised; the rest hang in a touching row. */
export function ballStart(i: number): Vec2 {
  const a = anchorOf(i)
  const phi = i === 0 ? -deg(CRADLE.raiseDeg) : 0
  return { x: a.x + CRADLE.length * Math.sin(phi), y: a.y - CRADLE.length * Math.cos(phi) }
}

/** `sqrt(2*g*L*(1 - cos(raise)))` — 2.142 m/s at 40°, the speed ball 0 arrives with. */
export const idealIncidentSpeed = (): number =>
  Math.sqrt(2 * CRADLE.g * CRADLE.length * (1 - Math.cos(deg(CRADLE.raiseDeg))))

export function build(): Scene {
  const bodies: BodyDesc[] = []
  const joints: SceneJoint[] = []
  for (let i = 0; i < CRADLE.count; i++) {
    const p = ballStart(i)
    bodies.push(circleBody(ballId(i), p.x, p.y, CRADLE.radius, {
      material: 'steel',
      tags: ['ball'],
    }))
    joints.push({
      id: `rod${i}`,
      kind: 'distance',
      a: ballId(i),
      b: null,
      // `length` omitted => the current 1 m separation (TRAPS, T005).
      anchorB: v2(anchorOf(i).x, anchorOf(i).y),
    })
  }
  return {
    version: 1,
    name: '05-newtons-cradle',
    world: { gravity: v2(0, -CRADLE.g), fixedTimeStep: 1 / 60, seed: 0 },
    materials: {
      steel: { density: 1, restitution: 1, friction: 0 },
    },
    bodies,
    fields: [],
    joints,
    rules: [],
  }
}

export const stem = '05-newtons-cradle'
export const emit = (): void => writeScene(stem, build())
