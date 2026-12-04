/**
 * §6 `02-stack`: ten boxes stacked vertically on static ground.
 *
 * **Plausible proportions, deliberately.** The cheap way to make a ten-box stack stand is to use
 * 2 m wide, 10 cm tall slabs, which is a wall, not a stack. These are 0.5 m cubes — aspect ratio
 * 1:1, so the stack is 5 m tall and 0.5 m wide and a 1 cm lateral drift at the top is visible.
 * If a cube stack will not stand, that is a solver defect to report, not a geometry to retune
 * (T013 brief).
 *
 * Centres are `0.25 + 0.5k`, i.e. **exactly touching** with the ground top at y = 0. That matters
 * twice: a 0.02–0.04 m gap would never reach the narrowphase at all for bodies with no relative
 * velocity (TRAPS, T012), and a gap large enough to close would have the stack arrive as ten
 * small impacts instead of starting at rest.
 *
 * Materials come from the scene table rather than from per-body overrides, so this scene is also
 * the corpus's test that §3's `materials` resolution works from an authored file.
 */
import { boxBody, v2, writeScene } from './lib'
import type { BodyDesc } from '../../src/core/types'
import type { Scene } from '../../src/core/world/scene-types'

export const STACK = {
  count: 10,
  size: 0.5,
  groundTop: 0,
  x: 0,
}

/** The centre height of box `k`, counting from the bottom. */
export const boxY = (k: number): number => STACK.groundTop + STACK.size * (k + 0.5)

export function build(): Scene {
  const bodies: BodyDesc[] = [
    boxBody('ground', 0, STACK.groundTop - 0.5, 20, 1,
            { static: true, material: 'concrete', tags: ['ground'] }),
  ]
  for (let k = 0; k < STACK.count; k++) {
    bodies.push(boxBody(`box${k}`, STACK.x, boxY(k), STACK.size, STACK.size,
                        { material: 'crate', tags: ['crate'] }))
  }
  return {
    version: 1,
    name: '02-stack',
    world: { gravity: v2(0, -9.81), fixedTimeStep: 1 / 60, seed: 0 },
    materials: {
      // restitution 0 on **both** sides of every pair: the combination rule is `max(ea, eb)`
      // (TRAPS, T012), so a default-0.2 ground would make the whole stack breathe on contact.
      concrete: { density: 1, restitution: 0, friction: 0.6 },
      crate: { density: 1, restitution: 0, friction: 0.6 },
    },
    bodies,
    fields: [],
    joints: [],
    rules: [],
  }
}

export const stem = '02-stack'
export const emit = (): void => writeScene(stem, build())
