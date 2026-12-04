/**
 * §6 `08-stress-300`: 300 mixed circles and boxes poured into a static container.
 *
 * Exactly 300 **dynamic** bodies (20 columns x 15 rows), plus three statics for the container —
 * the test asserts the dynamic count, so the grid dimensions are the specification here and
 * `COLS * ROWS === 300` is checked at generation time.
 *
 * The pour starts as a lattice above the floor rather than as a pre-made pile: at 0.55 m pitch
 * with bodies of at most 0.22 m half-extent and ±0.03 m of jitter, the closest two bodies can
 * start is 0.07 m apart, so nothing is interpenetrating on load and nothing is in contact either
 * — every body free-falls for the first few sub-steps and the pile assembles itself. (It also
 * keeps the initial gaps clear of the 0.02–0.04 m band where a stationary pair never reaches the
 * narrowphase at all; TRAPS, T012.)
 *
 * Scatter comes from `lcg(0x5EED)` at generation time, never `Math.random()`, so regenerating the
 * file produces identical bytes. The simulation itself needs no randomness.
 *
 * Container walls are 20 m tall against a settled pile of roughly 3.5 m (300 bodies averaging
 * 0.1 m^2 over an 11.5 m floor at ~0.75 packing), so "none escape" is a claim about the solver
 * and not about the walls being too short to climb.
 */
import { boxBody, circleBody, lcg, spread, v2, writeScene } from './lib'
import type { BodyDesc } from '../../src/core/types'
import type { Scene } from '../../src/core/world/scene-types'

export const STRESS = {
  cols: 20,
  rows: 15,
  pitch: 0.55,
  jitter: 0.03,
  /** Inner faces of the two walls, i.e. the container's interior half-width. */
  innerHalfWidth: 5.75,
  wallThickness: 0.5,
  wallHeight: 20,
  floorTop: 0,
  floorWidth: 13,
  seed: 0x5eed,
}

export const DYNAMIC_COUNT = STRESS.cols * STRESS.rows

export function build(): Scene {
  if (DYNAMIC_COUNT !== 300) {
    throw new Error(`08-stress-300 must have exactly 300 dynamic bodies, got ${DYNAMIC_COUNT}`)
  }
  const rand = lcg(STRESS.seed)
  const bodies: BodyDesc[] = [
    boxBody('floor', 0, STRESS.floorTop - 0.5, STRESS.floorWidth, 1,
            { static: true, material: 'wall', tags: ['container', 'floor'] }),
  ]
  for (const side of [-1, 1]) {
    const cx = side * (STRESS.innerHalfWidth + STRESS.wallThickness / 2)
    bodies.push(boxBody(side < 0 ? 'wall-left' : 'wall-right', cx, STRESS.wallHeight / 2,
                        STRESS.wallThickness, STRESS.wallHeight,
                        { static: true, material: 'wall', tags: ['container', 'wall'] }))
  }

  // Column centres span 10.45 m, centred: ±5.225, so the widest jittered body clears the walls.
  const x0 = -((STRESS.cols - 1) * STRESS.pitch) / 2
  for (let r = 0; r < STRESS.rows; r++) {
    for (let c = 0; c < STRESS.cols; c++) {
      const i = r * STRESS.cols + c
      const x = x0 + c * STRESS.pitch + spread(rand, STRESS.jitter)
      const y = STRESS.floorTop + 0.35 + r * STRESS.pitch + spread(rand, STRESS.jitter)
      // `u` is drawn unconditionally so the stream does not depend on the branch below.
      const u = rand()
      const a = spread(rand, 0.3)
      bodies.push(i % 2 === 0
        ? circleBody(`ball${i}`, x, y, 0.16 + 0.04 * u, { material: 'pebble', tags: ['poured'] })
        : boxBody(`crate${i}`, x, y, 0.28 + 0.06 * u, 0.28 + 0.06 * u,
                  { angle: a, material: 'pebble', tags: ['poured'] }))
    }
  }

  return {
    version: 1,
    name: '08-stress-300',
    world: { gravity: v2(0, -9.81), fixedTimeStep: 1 / 60, seed: 0 },
    materials: {
      wall: { density: 1, restitution: 0, friction: 0.5 },
      pebble: { density: 1, restitution: 0.1, friction: 0.4 },
    },
    bodies,
    fields: [],
    joints: [],
    rules: [],
  }
}

export const stem = '08-stress-300'
export const emit = (): void => writeScene(stem, build())
