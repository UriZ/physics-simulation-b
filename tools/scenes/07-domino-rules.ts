/**
 * §6 `07-domino-rules`: a chain of dominoes, a sensor trigger, and rules that score, spawn and
 * destroy.
 *
 * The scene is a causal chain, because the brief requires every rule to be *observed firing* and
 * the cheapest way to guarantee that is to make each rule's trigger a consequence of the last:
 *
 *   domino 0 is released with `angularVelocity` -> domino/domino contacts fire `r-topple`
 *   (score +1, emit) -> the last domino falls into the static sensor pad -> `r-goal` fires
 *   (score +10, emit, **spawn** a ball over the destructor pad) -> the ball lands on the pad and
 *   `r-cleanup` fires (**destroy** the ball, score +5, emit). `r-tick` is an interval rule and
 *   fires on its own.
 *
 * Three details that would each silently kill a rule:
 *
 *  - The release is `angularVelocity: -1.5` on domino 0, not a nudging body. The tipping
 *    threshold is `atan(w/h) = 0.0997 rad` and the rotational energy at omega = 1 already exceeds
 *    the `m*g*0.003 m` the COM has to climb, so -1.5 tips it with margin and without the
 *    energy of an impact. Spacing 0.7 m against a 1.2 m domino means a falling domino's far tip
 *    reaches 0.56 m past its neighbour's base, so the chain propagates.
 *  - The spawn uses the action's own `position` (no `at`), not `at: 'contact'`. The sensor contact
 *    is in among the dominoes; spawning there would drop the ball into the pile instead of over
 *    the destructor pad, and `r-cleanup` would never fire.
 *  - The dominoes' bases are exactly on the ground plane (centre `height/2`), not hovering: a
 *    0.02–0.04 m gap never reaches the narrowphase for bodies with no relative velocity (TRAPS,
 *    T012), and `restitution: 0` is on the ground as well as the dominoes because the pair rule
 *    is `max(ea, eb)`.
 *
 * `r-topple` scores on domino/domino contact rather than on manifold existence; the pipeline's
 * touching criterion is what keeps it from scoring before anything has touched (ADR-010).
 */
import { boxBody, circleBody, v2, writeScene } from './lib'
import type { BodyDesc, RuleDesc } from '../../src/core/types'
import type { Scene } from '../../src/core/world/scene-types'

export const DOMINO = {
  count: 12,
  width: 0.12,
  height: 1.2,
  spacing: 0.7,
  x0: -4,
  groundTop: 0,
  /** Clockwise, so the chain falls towards +x. */
  release: -1.5,
}

/** The sensor pad, just past where the last domino's tip lands. */
export const SENSOR = {
  x: DOMINO.x0 + DOMINO.spacing * (DOMINO.count - 1) + 1.0,
  y: 0.7,
  width: 0.6,
  height: 1.4,
}

/** The destructor pad and the spawn point above it, well clear of the domino run. */
export const PAD = { x: 8, y: 0.25, width: 2, height: 0.5 }
export const SPAWN = { x: 8, y: 4, radius: 0.2 }

export const dominoId = (k: number): string => `domino${k}`
export const dominoX = (k: number): number => DOMINO.x0 + DOMINO.spacing * k

export const RULE_IDS = ['r-topple', 'r-goal', 'r-cleanup', 'r-tick'] as const
export const EMIT_NAMES = ['topple', 'goal', 'cleanup', 'tick'] as const

export function build(): Scene {
  const bodies: BodyDesc[] = [
    boxBody('ground', 0, DOMINO.groundTop - 0.5, 40, 1,
            { static: true, material: 'floor', tags: ['ground'] }),
  ]
  for (let k = 0; k < DOMINO.count; k++) {
    bodies.push(boxBody(dominoId(k), dominoX(k), DOMINO.groundTop + DOMINO.height / 2,
                        DOMINO.width, DOMINO.height, {
      material: 'wood',
      tags: ['domino'],
      ...(k === 0 ? { angularVelocity: DOMINO.release } : {}),
    }))
  }
  bodies.push(boxBody('goal', SENSOR.x, SENSOR.y, SENSOR.width, SENSOR.height, {
    static: true, sensor: true, tags: ['goal'],
  }))
  bodies.push(boxBody('pad', PAD.x, PAD.y, PAD.width, PAD.height, {
    static: true, material: 'floor', tags: ['pad'],
  }))

  const spawned: BodyDesc = circleBody('', SPAWN.x, SPAWN.y, SPAWN.radius, {
    material: 'wood',
    tags: ['spawned'],
  })
  // No authored id: the world assigns one, and generated ids are not contiguous (TRAPS, T012),
  // so the test identifies the spawn from the `bodyAdded` event rather than by guessing `b18`.
  delete spawned.id

  const rules: RuleDesc[] = [
    {
      id: 'r-topple',
      when: { event: 'contact', a: 'domino', b: 'domino' },
      then: [{ do: 'score', amount: 1 }, { do: 'emit', name: 'topple' }],
    },
    {
      id: 'r-goal',
      // For a sensor rule `when.a` is the sensor's tag (§2).
      when: { event: 'sensor', a: 'goal', b: 'domino' },
      then: [
        { do: 'score', amount: 10 },
        { do: 'spawn', body: spawned },
        { do: 'emit', name: 'goal' },
      ],
    },
    {
      id: 'r-cleanup',
      when: { event: 'contact', a: 'spawned', b: 'pad' },
      then: [
        { do: 'destroy', target: 'a' },
        { do: 'score', amount: 5 },
        { do: 'emit', name: 'cleanup' },
      ],
    },
    {
      id: 'r-tick',
      when: { event: 'interval', everySeconds: 1 },
      then: [{ do: 'emit', name: 'tick' }],
    },
  ]

  return {
    version: 1,
    name: '07-domino-rules',
    world: { gravity: v2(0, -9.81), fixedTimeStep: 1 / 60, seed: 0 },
    materials: {
      floor: { density: 1, restitution: 0, friction: 0.6 },
      wood: { density: 1, restitution: 0, friction: 0.6 },
    },
    bodies,
    fields: [],
    joints: [],
    rules,
  }
}

export const stem = '07-domino-rules'
export const emit = (): void => writeScene(stem, build())
