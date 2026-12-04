/**
 * §6 `02-stack` / §4 SHOULD "a stack of ten boxes that stays standing and still".
 *
 * "Standing" and "still" are both asserted, and so is the thing that makes the claim worth
 * anything: the boxes are 0.5 m **cubes**. A 2 m x 0.1 m slab stack is a wall and would stand for
 * any solver, so the aspect ratio is checked here rather than trusted to the generator.
 *
 * Measured on the shipped solver (24 biased + 4 relax sweeps, T016): all ten asleep after 600
 * sub-steps with velocity exactly `0`, worst sag 4.24 mm (under one `COLLIDE.linearSlop` per
 * contact), worst lateral drift 21.8 mm at the top box, top-box tilt 6.8 mrad. T016 measured
 * first sleep at sub-step 134 (2.23 s).
 */
import { describe, expect, it } from 'vitest'
import { SLEEP } from '../../src/core/islands/tuning'
import { COLLIDE } from '../../src/core/collide/tuning'
import { STACK, boxY } from '../../tools/scenes/02-stack'
import { bodyOf, expectFinite, loadBenchmark, speed, steps } from './harness'

const ids = [...Array(STACK.count)].map((_, k) => `box${k}`)

describe('02-stack', () => {
  it('is ten unit-aspect boxes, not ten slabs', () => {
    const w = loadBenchmark('02-stack')
    expect(ids.map(id => w.getBody(id) !== undefined)).toEqual(ids.map(() => true))
    const scene = w.serialize()
    for (const id of ids) {
      const desc = scene.bodies?.find(b => b.id === id)
      expect(desc?.shape).toEqual({ kind: 'box', width: STACK.size, height: STACK.size })
    }
    // 10 x 0.5 m: the stack is 5 m tall and 0.5 m wide, so a 2 cm drift at the top is visible.
    expect(STACK.size * STACK.count).toBe(5)
  })

  it('all ten boxes are still standing and asleep after 600 sub-steps', () => {
    const w = loadBenchmark('02-stack')
    steps(w, 600)
    for (let k = 0; k < STACK.count; k++) {
      const b = bodyOf(w, `box${k}`)
      expectFinite(b)
      // Still *stacked*: each box is within a slop budget of its authored height, and in order.
      expect(Math.abs(b.position.y - boxY(k))).toBeLessThan(2 * COLLIDE.linearSlop)
      // Still *upright*: a toppling box would be far past this.
      expect(Math.abs(b.angle)).toBeLessThan(0.05)
      expect(b.asleep).toBe(true)
      // Sleeping zeroes velocity exactly (TRAPS, T006), so this is an identity, not a tolerance.
      expect(speed(b)).toBe(0)
      expect(b.angularVelocity).toBe(0)
    }
    // Heights strictly ascending: nothing swapped places or fell through a neighbour.
    for (let k = 1; k < STACK.count; k++) {
      expect(bodyOf(w, `box${k}`).position.y)
        .toBeGreaterThan(bodyOf(w, `box${k - 1}`).position.y)
    }
  })

  it('bounds the top box x-drift to 5 cm over 600 sub-steps', () => {
    const w = loadBenchmark('02-stack')
    steps(w, 600)
    const top = bodyOf(w, `box${STACK.count - 1}`)
    // Measured 21.8 mm. The bound is 5 cm — a tenth of the box width, so a stack that had started
    // to walk would fail it long before it fell over.
    expect(Math.abs(top.position.x - STACK.x)).toBeLessThan(0.05)
  })

  it('settles rather than creeping: no box moves after the island sleeps', () => {
    const w = loadBenchmark('02-stack')
    steps(w, 400)
    const before = ids.map(id => ({ ...bodyOf(w, id).position }))
    expect(ids.every(id => bodyOf(w, id).asleep)).toBe(true)
    steps(w, 600)
    // A sleeping island is bit-stable, so these are exact comparisons: any drift at all means a
    // code path wrote velocity to a sleeper (TRAPS, T006).
    ids.forEach((id, k) => {
      const p = bodyOf(w, id).position
      expect(p.x).toBe(before[k].x)
      expect(p.y).toBe(before[k].y)
    })
  })

  it('does not fall asleep while it is still settling', () => {
    const w = loadBenchmark('02-stack')
    // The pile is dropped onto exactly-touching contacts, so it has to absorb its own weight
    // first. Sleeping needs 0.5 s continuously under both tolerances; T016 measured the first
    // such window ending at sub-step 134.
    steps(w, 20)
    const anyAwake = ids.some(id => !bodyOf(w, id).asleep)
    expect(anyAwake).toBe(true)
    // ...and the motion it has is small: this is a settling stack, not a collapsing one.
    for (const id of ids) expect(speed(bodyOf(w, id))).toBeLessThan(10 * SLEEP.linearTolerance)
  })
})
