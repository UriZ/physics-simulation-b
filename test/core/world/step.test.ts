/**
 * `step(dt)`, the accumulator and `stats()` — ADR-003 and ADR-012.
 *
 * The simulation never sees a variable `dt`: an explicit `dt` is accumulated and spent in whole
 * fixed sub-steps, capped at `WORLD.maxSubSteps`, with the excess dropped and reported. The
 * no-argument form runs exactly one sub-step and does not touch the accumulator, which is what
 * makes "the same scene plus the same number of `step()` calls" bit-identical (§1.4).
 */
import { describe, expect, it } from 'vitest'
import { WORLD } from '../../../src/core/world/tuning'
import { circle, world } from './harness'

const H = WORLD.fixedTimeStep
const accumulatorOf = (w: ReturnType<typeof world>): number => w.serialize().state!.accumulator

describe('WorldOptions defaults', () => {
  it('are gravity {0, -9.81}, fixedTimeStep 1/60 and seed 0', () => {
    const s = world().serialize()
    expect(s.world).toEqual({ gravity: { x: 0, y: -9.81 }, fixedTimeStep: 1 / 60, seed: 0 })
  })

  it('accepts overrides and ignores unusable ones', () => {
    const w = world({ gravity: { x: 1, y: -1 }, fixedTimeStep: 1 / 120, seed: 42 })
    expect(w.serialize().world).toEqual({ gravity: { x: 1, y: -1 }, fixedTimeStep: 1 / 120, seed: 42 })

    // A non-finite or non-positive timestep would make every sub-step a no-op or a NaN factory.
    const bad = world({ gravity: { x: NaN, y: NaN }, fixedTimeStep: 0, seed: NaN })
    expect(bad.serialize().world).toEqual({ gravity: { x: 0, y: -9.81 }, fixedTimeStep: 1 / 60, seed: 0 })
  })
})

describe('step()', () => {
  it('runs exactly one sub-step and leaves the accumulator alone', () => {
    const w = world()
    w.step()
    w.step()
    w.step()
    expect(w.stats().steps).toBe(3)
    expect(accumulatorOf(w)).toBe(0)
  })

  it('counts sub-steps, not calls', () => {
    const w = world()
    w.step(H * 2)
    expect(w.stats().steps).toBe(2)
  })
})

describe('step(dt)', () => {
  it('spends whole sub-steps and keeps the remainder in the accumulator', () => {
    const w = world()
    w.step(H * 2.5)
    expect(w.stats().steps).toBe(2)
    expect(accumulatorOf(w)).toBeCloseTo(H * 0.5, 15)
  })

  it('accumulates across calls: three thirds of a sub-step make one sub-step', () => {
    const w = world()
    w.step(H / 3)
    expect(w.stats().steps).toBe(0)
    w.step(H / 3)
    expect(w.stats().steps).toBe(0)
    w.step(H / 3)
    expect(w.stats().steps).toBe(1)
    expect(accumulatorOf(w)).toBeLessThan(H)
  })

  it('caps at maxSubSteps, drops the excess and records how much', () => {
    const w = world()
    w.step(1)                                     // 60 sub-steps' worth at h = 1/60
    expect(w.stats().steps).toBe(WORLD.maxSubSteps)
    // The remainder is taken against what was *wanted*, so the excess is gone rather than owed:
    // a stalled tab must not produce a catch-up spike on the frame after it.
    const left = accumulatorOf(w)
    expect(left).toBeGreaterThanOrEqual(0)
    expect(left).toBeLessThan(H)
    const dropped = w.diagnostics().filter(d => d.includes('dropped'))
    expect(dropped.length).toBe(1)
    expect(dropped[0]).toContain(`cap ${WORLD.maxSubSteps}`)

    // And the next frame starts from the remainder, not from a backlog.
    w.step(H)
    expect(w.stats().steps).toBe(WORLD.maxSubSteps + 1)
  })

  it('runs zero sub-steps for a non-positive or non-finite dt, and keeps the accumulator', () => {
    const w = world()
    w.step(H * 0.5)
    const before = accumulatorOf(w)
    for (const dt of [0, -1, NaN, Infinity, -Infinity]) w.step(dt)
    expect(w.stats().steps).toBe(0)
    expect(accumulatorOf(w)).toBe(before)
    expect(w.diagnostics()).toEqual([])
  })

  it('advances the simulation by the same amount as the equivalent step() calls', () => {
    const a = world()
    const b = world()
    a.addBody(circle('ball', 0, 10, 0.25))
    b.addBody(circle('ball', 0, 10, 0.25))
    for (let i = 0; i < 6; i++) a.step()
    b.step(H * 6)
    const pa = a.getBody('ball')!, pb = b.getBody('ball')!
    expect(Object.is(pa.position.y, pb.position.y)).toBe(true)
    expect(Object.is(pa.velocity.y, pb.velocity.y)).toBe(true)
  })
})

describe('stats()', () => {
  it('reports body and contact counts, sub-steps and a step time', () => {
    const w = world()
    w.addBody(circle('a', 0, 1, 0.5))
    w.addBody(circle('b', 0, 0, 0.5))
    w.step()
    const s = w.stats()
    expect(s.bodyCount).toBe(2)
    expect(s.contactCount).toBe(1)
    expect(s.steps).toBe(1)
    // ADR-012: the core never reads a clock, so with none injected this is exactly 0 — the
    // correct documented value, not a stub.
    expect(s.stepTimeMs).toBe(0)
  })

  it('uses the injected clock when one is given', () => {
    let now = 0
    const w = world({ clock: () => { now += 4; return now } })
    w.step()
    expect(w.stats().stepTimeMs).toBe(4)
  })

  // D037. §2 calls `stepTimeMs` "duration of the most recent step", and a `step(dt)` whose
  // accumulator did not reach a whole sub-step did not step. Writing it unconditionally
  // overwrote a real measurement with the cost of doing nothing, which at a 60 Hz rAF against
  // `h = 1/60` is ~20% of frames and rendered `step ms 0.00` in the §5 overlay.
  it('is not zeroed by a step(dt) too small to complete a sub-step', () => {
    // `tick` is how far the injected clock advances per read, so a call can be made to measure
    // exactly 0 without depending on how many times `step` reads the clock — which differs
    // between the fixed and unfixed code and would otherwise decide the outcome.
    let now = 0
    let tick = 7
    const w = world({ clock: () => { now += tick; return now } })

    w.step(H)
    expect(w.stats().steps).toBe(1)
    expect(w.stats().stepTimeMs).toBe(7)

    // A tenth of a sub-step: the accumulator grows, nothing runs, the reading stands.
    tick = 0
    w.step(H / 10)
    expect(w.stats().steps).toBe(1)
    expect(w.stats().stepTimeMs).toBe(7)
  })

  it('is left alone by a non-finite, non-positive or ignored step(dt)', () => {
    let now = 0
    let tick = 5
    const w = world({ clock: () => { now += tick; return now } })
    w.step()
    expect(w.stats().stepTimeMs).toBe(5)

    tick = 0
    for (const dt of [0, -1, NaN, Infinity]) {
      w.step(dt)
      expect(w.stats().stepTimeMs, `step(${dt})`).toBe(5)
    }
    expect(w.stats().steps).toBe(1)
  })

  it('still records the duration of a step(dt) that ran at least one sub-step', () => {
    let now = 0
    const w = world({ clock: () => { now += 3; return now } })
    w.step(H * 2)
    expect(w.stats().steps).toBe(2)
    expect(w.stats().stepTimeMs).toBe(3)
  })
})

describe('diagnostics()', () => {
  it('hands out a copy, so a caller clearing it cannot wipe the world\'s own record', () => {
    // `diagnostics()` is the only channel §7.3 leaves for an unresolved material, a duplicate id
    // or dropped time, and an app that drains it — reads the list, shows it, empties it — is the
    // obvious consumer. Returning the live array makes that drain delete the world's record,
    // and makes an app's own `push` into the returned list indistinguishable from a real
    // diagnostic on the next read.
    const w = world()
    w.on('bodyAdded', () => { w.step() })
    w.addBody(circle('ball', 0, 5, 0.25))
    w.step()

    const drained = w.diagnostics()
    expect(drained).toEqual(['step() called from inside an event callback; ignored'])
    drained.length = 0
    drained.push('injected by the caller')
    expect(w.diagnostics()).toEqual(['step() called from inside an event callback; ignored'])
  })
})

describe('re-entrancy', () => {
  it('ignores a step() called from inside an event callback, and says so', () => {
    const w = world()
    w.on('bodyAdded', () => { w.step() })
    w.addBody(circle('ball', 0, 5, 0.25))
    w.step()
    // The outer step ran; the inner one was refused rather than interleaving two sub-steps over
    // one body store.
    expect(w.stats().steps).toBe(1)
    expect(w.diagnostics()).toEqual(['step() called from inside an event callback; ignored'])
  })

  it('lets a callback mutate the world, taking effect from the next sub-step', () => {
    const w = world({ gravity: { x: 0, y: 0 } })
    const off = w.on('bodyAdded', (e) => {
      if (e.a === 'first') w.addBody(circle('second', 3, 0, 0.25))
    })
    w.addBody(circle('first', 0, 0, 0.25))
    w.step()
    expect(w.bodies().map(b => b.id)).toEqual(['first', 'second'])
    off()
    expect(w.diagnostics()).toEqual([])
  })
})
