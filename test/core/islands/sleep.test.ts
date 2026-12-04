import { describe, expect, it } from 'vitest'
import { buildIslands, createIslandSet } from '../../../src/core/islands/build'
import type { IslandSet } from '../../../src/core/islands/build'
import { sleepCandidate, updateSleep, wakeBody, wakeIsland } from '../../../src/core/islands/sleep'
import { SLEEP } from '../../../src/core/islands/tuning'
import { BodyFlag, createBodyStore, isAsleep, pushBody, removeBodyAt, indexOf }
  from '../../../src/core/bodies/store'
import type { BodyStore } from '../../../src/core/bodies/store'
import { resolveMaterial } from '../../../src/core/bodies/material'
import { readBodyState } from '../../../src/core/bodies/state'
import { applyImpulseAt, integratePositions, integrateVelocities }
  from '../../../src/core/bodies/integrate'
import type { BodyDesc } from '../../../src/core/types'

const H = 1 / 60

/**
 * Sub-steps of `H` needed to cross `timeToSleep`, derived by the same repeated addition the
 * implementation does. Not `Math.ceil(timeToSleep / h)`: thirty additions of `1/60` come to
 * 0.49999999999999994, so the closed form says 30 and the real answer is 31.
 */
const stepsToSleep = (): number => {
  let t = 0, n = 0
  while (t < SLEEP.timeToSleep) { t += H; n++ }
  return n
}
const STEPS_TO_SLEEP = stepsToSleep()

let uid = 0
const add = (s: BodyStore, d: BodyDesc): number =>
  pushBody(s, d, d.id ?? `b${uid}`, uid++, resolveMaterial(d, undefined))

const box = (id: string, x: number, y: number, extra: Partial<BodyDesc> = {}): BodyDesc =>
  ({ shape: { kind: 'box', width: 1, height: 1 }, position: { x, y }, id, ...extra })

const build = (s: BodyStore, contacts: [number, number][] = [],
               out: IslandSet = createIslandSet(8)): IslandSet => {
  const a = Int32Array.from(contacts.map(p => p[0]))
  const b = Int32Array.from(contacts.map(p => p[1]))
  buildIslands(s, a, b, contacts.length, new Int32Array(0), new Int32Array(0), 0, out)
  return out
}

/** `n` sub-steps of nothing but the sleep update, which is what runs when a body is at rest. */
const tick = (s: BodyStore, set: IslandSet, n: number): void => {
  for (let k = 0; k < n; k++) updateSleep(s, set, H)
}

describe('sleepCandidate', () => {
  it('requires both linear and angular velocity below tolerance', () => {
    const s = createBodyStore(8)
    const i = add(s, box('a', 0, 0))

    expect(sleepCandidate(s, i)).toBe(true)

    s.w[i] = SLEEP.angularTolerance * 10
    expect(sleepCandidate(s, i)).toBe(false)

    s.w[i] = 0
    s.vx[i] = SLEEP.linearTolerance * 10
    expect(sleepCandidate(s, i)).toBe(false)
  })

  it('measures linear velocity as a magnitude, not per component', () => {
    const s = createBodyStore(8)
    const i = add(s, box('a', 0, 0))
    // Each component is below tolerance but the speed is not: 0.04² + 0.04² > 0.05².
    s.vx[i] = 0.04
    s.vy[i] = 0.04
    expect(Math.abs(s.vx[i])).toBeLessThan(SLEEP.linearTolerance)
    expect(sleepCandidate(s, i)).toBe(false)
  })

  it('is false for a static body and for a NeverSleep body', () => {
    const s = createBodyStore(8)
    const g = add(s, box('ground', 0, 0, { static: true }))
    const n = add(s, box('awake', 0, 1))
    s.flags[n] |= BodyFlag.NeverSleep

    expect(sleepCandidate(s, g)).toBe(false)
    expect(sleepCandidate(s, n)).toBe(false)
  })

  // The boundary itself. `islands.md` specifies strict `<`, so a body sitting exactly on a
  // tolerance is awake. Nothing else pins the operator: at `h = 1/60` a `<=` here changes no
  // outcome, and `tuning.ts` belongs to `solver-surgeon`, so a retune would make it matter
  // without any test noticing.
  it('is false at exactly linearTolerance and exactly angularTolerance', () => {
    const s = createBodyStore(8)
    const i = add(s, box('a', 0, 0))

    s.vx[i] = SLEEP.linearTolerance
    expect(sleepCandidate(s, i)).toBe(false)
    s.vx[i] = SLEEP.linearTolerance * (1 - Number.EPSILON)
    expect(sleepCandidate(s, i)).toBe(true)

    s.vx[i] = 0
    s.w[i] = SLEEP.angularTolerance
    expect(sleepCandidate(s, i)).toBe(false)
    s.w[i] = -SLEEP.angularTolerance
    expect(sleepCandidate(s, i)).toBe(false)
    s.w[i] = SLEEP.angularTolerance * (1 - Number.EPSILON)
    expect(sleepCandidate(s, i)).toBe(true)
  })

  it('is false for a NaN velocity and for an out-of-range index', () => {
    const s = createBodyStore(8)
    const i = add(s, box('a', 0, 0))
    s.vy[i] = NaN
    expect(sleepCandidate(s, i)).toBe(false)
    expect(sleepCandidate(s, -1)).toBe(false)
    expect(sleepCandidate(s, 99)).toBe(false)
  })
})

describe('updateSleep — the spinner', () => {
  it('does not sleep a body spinning in place', () => {
    const s = createBodyStore(8)
    const i = add(s, box('top', 0, 0, { angularVelocity: 1 }))
    const set = build(s)

    tick(s, set, STEPS_TO_SLEEP * 4)

    expect(isAsleep(s, i)).toBe(false)
    expect(s.sleepTimer[i]).toBe(0)
    expect(s.w[i]).toBe(1)
  })

  it('sleeps it once the spin decays below tolerance, and not before', () => {
    const s = createBodyStore(8)
    const i = add(s, box('top', 0, 0, { angularVelocity: 1 }))
    const set = build(s)

    tick(s, set, STEPS_TO_SLEEP)
    expect(isAsleep(s, i)).toBe(false)

    s.w[i] = SLEEP.angularTolerance * 0.5
    tick(s, set, STEPS_TO_SLEEP - 1)
    expect(isAsleep(s, i)).toBe(false)     // the timer restarted when the spin crossed down
    tick(s, set, 1)
    expect(isAsleep(s, i)).toBe(true)
    expect(s.w[i]).toBe(0)
  })
})

describe('updateSleep — timing and the flag', () => {
  it('accumulates h per sub-step and sleeps on the step the timer reaches timeToSleep', () => {
    const s = createBodyStore(8)
    const i = add(s, box('a', 0, 0))
    const set = build(s)

    tick(s, set, 1)
    expect(s.sleepTimer[i]).toBe(H)

    tick(s, set, STEPS_TO_SLEEP - 2)
    expect(isAsleep(s, i)).toBe(false)
    tick(s, set, 1)
    expect(isAsleep(s, i)).toBe(true)
  })

  // The timer's comparison is `>=`, and at `h = 1/60` that is indistinguishable from `>`: thirty
  // additions of 1/60 give 0.49999999999999994 and the thirty-first overshoots 0.5, so neither
  // operator ever sees equality. At `h = 0.25` two additions land exactly on `timeToSleep` and
  // the two operators differ by a full sub-step. Same reason as the test above: `tuning.ts` is
  // `solver-surgeon`'s, and a retune can make `h = 1/60` land exactly on the boundary too.
  it('sleeps on the sub-step the timer equals timeToSleep exactly (h = 0.25)', () => {
    const s = createBodyStore(8)
    const i = add(s, box('a', 0, 0))
    const set = build(s)
    const h = SLEEP.timeToSleep / 2

    updateSleep(s, set, h)
    expect(s.sleepTimer[i]).toBe(h)
    expect(isAsleep(s, i)).toBe(false)

    updateSleep(s, set, h)
    expect(s.sleepTimer[i]).toBe(SLEEP.timeToSleep)
    expect(isAsleep(s, i)).toBe(true)
  })

  it('resets the timer the moment a body moves', () => {
    const s = createBodyStore(8)
    const i = add(s, box('a', 0, 0))
    const set = build(s)

    tick(s, set, 10)
    expect(s.sleepTimer[i]).toBeCloseTo(10 * H, 12)
    s.vx[i] = 5
    tick(s, set, 1)
    expect(s.sleepTimer[i]).toBe(0)
  })

  it('zeroes velocity exactly on sleep', () => {
    const s = createBodyStore(8)
    const i = add(s, box('a', 0, 0))
    // Below tolerance but not zero — the sleeping body must stop dead, not drift.
    s.vx[i] = SLEEP.linearTolerance * 0.5
    s.w[i] = SLEEP.angularTolerance * 0.5
    const set = build(s)

    tick(s, set, STEPS_TO_SLEEP)

    expect(isAsleep(s, i)).toBe(true)
    expect(Object.is(s.vx[i], 0)).toBe(true)
    expect(Object.is(s.vy[i], 0)).toBe(true)
    expect(Object.is(s.w[i], 0)).toBe(true)
  })

  it('never sets Asleep on a static body, and never reports one asleep', () => {
    const s = createBodyStore(8)
    const g = add(s, box('ground', 0, 0, { static: true }))
    const a = add(s, box('a', 0, 1))
    const set = build(s, [[g, a]])

    tick(s, set, STEPS_TO_SLEEP * 2)

    expect(s.flags[g] & BodyFlag.Asleep).toBe(0)
    expect(s.sleepTimer[g]).toBe(0)
    expect(readBodyState(s, g).asleep).toBe(false)
    expect(readBodyState(s, a).asleep).toBe(true)

    // Even with the bit forced on, a static body reports awake (`factory/state/TRAPS.md`).
    s.flags[g] |= BodyFlag.Asleep
    expect(readBodyState(s, g).asleep).toBe(false)
  })

  it('leaves a NeverSleep body awake and the rest of its island awake with it', () => {
    const s = createBodyStore(8)
    const a = add(s, box('a', 0, 1))
    const b = add(s, box('b', 0, 2))
    s.flags[b] |= BodyFlag.NeverSleep
    const set = build(s, [[a, b]])

    tick(s, set, STEPS_TO_SLEEP * 2)

    expect(isAsleep(s, a)).toBe(false)
    expect(isAsleep(s, b)).toBe(false)
  })
})

describe('updateSleep — per island, not per body', () => {
  it('holds a whole island awake while one member is still moving', () => {
    const s = createBodyStore(16)
    const g = add(s, box('ground', 0, 0, { static: true }))
    const lower = add(s, box('lower', 0, 1))
    const upper = add(s, box('upper', 0, 2))
    const set = build(s, [[g, lower], [lower, upper]])

    for (let k = 0; k < STEPS_TO_SLEEP * 2; k++) {
      s.vx[lower] = 1          // the bottom box keeps being shoved
      updateSleep(s, set, H)
    }

    expect(isAsleep(s, upper)).toBe(false)
    expect(isAsleep(s, lower)).toBe(false)
    // The quiet member's own timer did mature — the island decision is what held it awake.
    expect(s.sleepTimer[upper]).toBeGreaterThanOrEqual(SLEEP.timeToSleep)
  })

  it('sleeps one island while a neighbouring island stays awake', () => {
    const s = createBodyStore(16)
    const g = add(s, box('ground', 0, 0, { static: true }))
    const quiet = add(s, box('quiet', -5, 1))
    const busy = add(s, box('busy', 5, 1))
    const set = build(s, [[g, quiet], [g, busy]])

    expect(set.count).toBe(2)
    for (let k = 0; k < STEPS_TO_SLEEP * 2; k++) {
      s.vx[busy] = 2
      updateSleep(s, set, H)
    }

    expect(isAsleep(s, quiet)).toBe(true)
    expect(isAsleep(s, busy)).toBe(false)
  })

  it('sleeps every member of a ten-box stack in the same sub-step', () => {
    const s = createBodyStore(16)
    const g = add(s, box('ground', 0, 0, { static: true }))
    const boxes: number[] = []
    for (let i = 0; i < 10; i++) boxes.push(add(s, box(`s${i}`, 0, 0.5 + i)))
    const contacts: [number, number][] = [[g, boxes[0]]]
    for (let i = 1; i < boxes.length; i++) contacts.push([boxes[i - 1], boxes[i]])
    const set = build(s, contacts)
    expect(set.count).toBe(1)

    tick(s, set, STEPS_TO_SLEEP - 1)
    expect(boxes.some(i => isAsleep(s, i))).toBe(false)
    tick(s, set, 1)
    expect(boxes.every(i => isAsleep(s, i))).toBe(true)
  })

  // Skipped deliberately: this is the brief's "ten-box stack settles and then sleeps" test, and
  // it needs the solver — `factory/contracts/solver.md` is the next slice and nothing resolves a
  // contact yet, so ten boxes released under gravity interpenetrate and fall through the ground
  // rather than coming to rest. The island *structure* and the sleep *decision* are both tested
  // above with velocities supplied directly. Loosening a tolerance to make this green would hide
  // exactly the settling defect `solver-surgeon` exists to find.
  it.skip('settles a released ten-box stack and sleeps it within 2 s (needs the solver)', () => {
    expect(true).toBe(false)
  })
})

describe('wake sources', () => {
  /** A one-body island asleep, with its island set, ready to be woken. */
  const sleeping = (): { s: BodyStore; set: IslandSet; i: number } => {
    const s = createBodyStore(8)
    const i = add(s, box('a', 0, 0))
    const set = build(s)
    tick(s, set, STEPS_TO_SLEEP)
    expect(isAsleep(s, i)).toBe(true)
    return { s, set, i }
  }

  it('wakeBody clears the flag and the timer and leaves velocity alone', () => {
    const { s, i } = sleeping()
    s.vx[i] = 3
    wakeBody(s, i)
    expect(isAsleep(s, i)).toBe(false)
    expect(s.sleepTimer[i]).toBe(0)
    expect(s.vx[i]).toBe(3)
  })

  it('wakeBody is a no-op for a world anchor and an out-of-range index', () => {
    const { s, i } = sleeping()
    wakeBody(s, -1)
    wakeBody(s, 99)
    expect(isAsleep(s, i)).toBe(true)
  })

  it('an applied impulse wakes the body it is aimed at', () => {
    const { s, set, i } = sleeping()
    applyImpulseAt(s, i, 0, 5, s.cx[i], s.cy[i])
    wakeBody(s, i)                       // the §2 mutation path's duty
    expect(isAsleep(s, i)).toBe(false)
    expect(s.vy[i]).toBeGreaterThan(0)
    // And it stays awake while it is moving.
    updateSleep(s, set, H)
    expect(isAsleep(s, i)).toBe(false)
  })

  it('wakeIsland wakes every member and is a no-op for island -1', () => {
    const s = createBodyStore(16)
    const g = add(s, box('ground', 0, 0, { static: true }))
    const a = add(s, box('a', 0, 1))
    const b = add(s, box('b', 0, 2))
    const set = build(s, [[g, a], [a, b]])
    tick(s, set, STEPS_TO_SLEEP)
    expect(isAsleep(s, a) && isAsleep(s, b)).toBe(true)

    wakeIsland(s, set, set.islandOf[g])          // -1: static bodies have no island
    expect(isAsleep(s, a)).toBe(true)

    wakeIsland(s, set, set.islandOf[b])
    expect(isAsleep(s, a)).toBe(false)
    expect(isAsleep(s, b)).toBe(false)
    expect(s.sleepTimer[a]).toBe(0)
  })

  it('a new contact with an awake body wakes the sleeping island it joins', () => {
    const s = createBodyStore(16)
    const g = add(s, box('ground', 0, 0, { static: true }))
    const resting = add(s, box('resting', 0, 1))
    const thrown = add(s, box('thrown', 0, 5, { velocity: { x: 0, y: -8 } }))

    const set = build(s, [[g, resting]])
    tick(s, set, STEPS_TO_SLEEP)
    expect(isAsleep(s, resting)).toBe(true)
    expect(isAsleep(s, thrown)).toBe(false)

    // The thrown box arrives: the pipeline hands us the new contact, which makes one island.
    const joined = build(s, [[g, resting], [resting, thrown]], createIslandSet(8))
    expect(joined.count).toBe(1)
    updateSleep(s, joined, H)

    expect(isAsleep(s, resting)).toBe(false)
    expect(s.sleepTimer[resting]).toBe(0)
  })

  it('a joint to an awake body wakes the sleeping end', () => {
    const s = createBodyStore(16)
    const asleepBody = add(s, box('asleep', 0, 1))
    const awake = add(s, box('awake', 5, 1, { velocity: { x: 3, y: 0 } }))

    const set = build(s)
    tick(s, set, STEPS_TO_SLEEP)
    expect(isAsleep(s, asleepBody)).toBe(true)
    expect(isAsleep(s, awake)).toBe(false)

    const jointA = Int32Array.from([asleepBody])
    const jointB = Int32Array.from([awake])
    const joined = createIslandSet(8)
    buildIslands(s, new Int32Array(0), new Int32Array(0), 0, jointA, jointB, 1, joined)
    expect(joined.count).toBe(1)
    updateSleep(s, joined, H)

    expect(isAsleep(s, asleepBody)).toBe(false)
  })

  it('does not wake an island where every member is already asleep', () => {
    const s = createBodyStore(16)
    const a = add(s, box('a', 0, 1))
    const b = add(s, box('b', 5, 1))
    const set = build(s)
    tick(s, set, STEPS_TO_SLEEP)
    expect(isAsleep(s, a) && isAsleep(s, b)).toBe(true)

    // Two sleeping islands merge into one: nothing is moving, so nothing wakes.
    const merged = build(s, [[a, b]], createIslandSet(8))
    expect(merged.count).toBe(1)
    updateSleep(s, merged, H)

    expect(isAsleep(s, a)).toBe(true)
    expect(isAsleep(s, b)).toBe(true)
  })

  it('a destroyed neighbour wakes the survivor', () => {
    const s = createBodyStore(16)
    const g = add(s, box('ground', 0, 0, { static: true }))
    const lower = add(s, box('lower', 0, 1))
    const upper = add(s, box('upper', 0, 2))
    const set = build(s, [[g, lower], [lower, upper]])
    tick(s, set, STEPS_TO_SLEEP)
    expect(isAsleep(s, upper)).toBe(true)

    // The pipeline's duty on removal: wake what the removed body was touching. Indices shift, so
    // the survivor is re-found by id (`factory/state/TRAPS.md`: `removeBodyAt` invalidates every
    // index at or above `i`, island membership included).
    removeBodyAt(s, lower)
    const survivor = indexOf(s, 'upper')
    expect(survivor).toBe(1)
    wakeBody(s, survivor)

    expect(isAsleep(s, survivor)).toBe(false)
    expect(s.sleepTimer[survivor]).toBe(0)
  })

  it('gravity does not wake a sleeper, and a sleeping body is bit-stable', () => {
    const s = createBodyStore(8)
    const i = add(s, box('a', 1.25, 3.5, { angle: 0.75 }))
    const set = build(s)
    tick(s, set, STEPS_TO_SLEEP)
    expect(isAsleep(s, i)).toBe(true)

    const snapshot = [s.cx[i], s.cy[i], s.angle[i], s.vx[i], s.vy[i], s.w[i]]
    for (let k = 0; k < 600; k++) {
      integrateVelocities(s, { x: 0, y: -9.81 }, H)
      integratePositions(s, H)
      updateSleep(s, set, H)
    }

    expect(isAsleep(s, i)).toBe(true)
    expect([s.cx[i], s.cy[i], s.angle[i], s.vx[i], s.vy[i], s.w[i]]).toEqual(snapshot)
    for (const v of [s.cx[i], s.cy[i], s.angle[i]]) expect(Number.isNaN(v)).toBe(false)
  })

  it('does not wake anything for a force written into the accumulator (fields)', () => {
    const s = createBodyStore(8)
    const i = add(s, box('a', 0, 0))
    const set = build(s)
    tick(s, set, STEPS_TO_SLEEP)

    // A world-sized drag field writes forces every step. If that woke sleepers, 08-stress-300
    // would never sleep and the frame budget would be gone (ADR-006).
    for (let k = 0; k < 120; k++) {
      s.fx[i] = 100
      s.fy[i] = -50
      integrateVelocities(s, { x: 0, y: -9.81 }, H)
      updateSleep(s, set, H)
    }

    expect(isAsleep(s, i)).toBe(true)
    expect(s.vx[i]).toBe(0)
  })

  // The consequence of `buildIslands` dropping sensor contacts. `build.test.ts` covers the
  // mechanism (a sensor contact is not an island edge); this covers what that is *for* — a
  // trigger volume sweeping over a settled pile must not wake it. Asserted here because the
  // mechanism and the consequence live in different files and nothing joined them up.
  it('an awake sensor overlapping a sleeping island leaves it asleep', () => {
    const s = createBodyStore(8)
    const i = add(s, box('resting', 0, 0))
    const trigger = add(s, box('trigger', 0, 0, { sensor: true }))

    // No edge yet: the sensor is its own island and never settles, the body sleeps on its own.
    const apart = build(s)
    for (let k = 0; k < STEPS_TO_SLEEP; k++) {
      s.vx[trigger] = 5
      updateSleep(s, apart, H)
    }
    expect(isAsleep(s, i)).toBe(true)
    expect(isAsleep(s, trigger)).toBe(false)

    // Now the sensor overlaps it. The contact is dropped, so the islands stay separate and the
    // mixed-island wake in `updateSleep` never fires.
    const overlapping = build(s, [[i, trigger]])
    expect(overlapping.count).toBe(2)
    for (let k = 0; k < 10; k++) {
      s.vx[trigger] = 5
      updateSleep(s, overlapping, H)
    }
    expect(isAsleep(s, i)).toBe(true)
    expect(s.vx[i]).toBe(0)
  })
})
