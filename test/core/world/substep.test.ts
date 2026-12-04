/**
 * Adaptive sub-stepping — the §4 anti-tunnelling mechanism added for D032. `shapeMinWidth` is
 * tested directly because it is pure geometry; everything else goes through the §2 surface,
 * because the properties that matter are observable there and a test that built a `WorldState`
 * by hand would pin the implementation instead of the behaviour.
 *
 * `test/oracle/tunnelling.test.ts` owns the measured envelope (60 start phases per speed). What
 * is here is the three properties a reader of this module needs pinned: the count is inert for
 * ordinary scenes, it is a pure function of world state, and a micro-step is invisible from
 * outside `subStep`.
 */
import { describe, expect, it } from 'vitest'
import { box, circle, fromScene, ground, H, world } from './harness'
import { shapeMinWidth } from '../../../src/core/world/substep'
import { makeShape } from '../../../src/core/shapes/shape'
import { WORLD } from '../../../src/core/world/tuning'
import { COLLIDE } from '../../../src/core/collide/tuning'

describe('shapeMinWidth', () => {
  it('is the diameter for a circle and the short side for a box', () => {
    expect(shapeMinWidth(makeShape({ kind: 'circle', radius: 0.05 }))).toBe(0.1)
    expect(shapeMinWidth(makeShape({ kind: 'box', width: 0.1, height: 10 }))).toBeCloseTo(0.1, 12)
    expect(shapeMinWidth(makeShape({ kind: 'box', width: 10, height: 0.04 }))).toBeCloseTo(0.04, 12)
  })

  it('is the minimum over edge normals, not over the AABB', () => {
    // A long thin diamond: its AABB is 2 x 2, its minimum width is the short diagonal's
    // perpendicular span, which only an edge-normal search finds. The value is what makes the
    // rule sound for a rotated body — the quantity is a property of the shape, so a spinning
    // plank never needs it recomputed.
    const s = makeShape({ kind: 'polygon', points: [
      { x: -1, y: 0 }, { x: 0, y: -0.05 }, { x: 1, y: 0 }, { x: 0, y: 0.05 },
    ] })
    const w = shapeMinWidth(s)
    expect(w).toBeGreaterThan(0)
    expect(w).toBeLessThan(0.1)         // far below the 2 m AABB extent
  })
})

describe('the micro-step count is inert for ordinary scenes', () => {
  it('leaves a settling ten-box stack identical to a single-pass sub-step', () => {
    // The guard that matters most: `n > 1` re-solves the whole world, so any scene that asks for
    // it pays for it. A stack never closes fast enough to ask. The figure is the oracle's and is
    // unchanged by the mechanism's introduction — first-all-asleep on sub-step 134.
    const w = world()
    w.addBody(ground('ground', { restitution: 0, friction: 0.5 }))
    const ids = Array.from({ length: 10 }, (_, k) => `s${k}`)
    for (let k = 0; k < 10; k++) w.addBody(box(ids[k], 0, 0.5 + k, 1, 1, { restitution: 0, friction: 0.5 }))
    let first = -1
    for (let n = 1; n <= 600 && first < 0; n++) {
      w.step()
      if (ids.every(id => w.getBody(id)!.asleep)) first = n
    }
    expect(first).toBe(134)
  })

  it('does not sub-step a fast body with nothing in reach', () => {
    // Why the count is read off the swept *pair list* and not off the body store. A free-falling
    // body in open space cannot tunnel through anything, and sub-stepping it would move it off
    // the semi-implicit Euler closed form that `test/oracle/conservation.test.ts` pins to 1e-11.
    const w = world({ gravity: { x: 0, y: 0 } })
    w.addBody(circle('ball', 0, 0, 0.05, { velocity: { x: 60, y: 0 } }))
    // The reference is the integrator's own recurrence at the full `h`. `n` micro-steps of
    // `h / n` would give a different double, so `toBe` is the assertion and not `toBeCloseTo`.
    let x = 0
    for (let k = 1; k <= 30; k++) {
      x += 60 * H
      w.step()
      expect(w.getBody('ball')!.position.x).toBe(x)
    }
  })
})

describe('a micro-step is not a step anyone outside subStep can see', () => {
  it('counts fixed sub-steps in stats().steps while sub-stepping', () => {
    const w = world({ gravity: { x: 0, y: 0 } })
    w.addBody(box('wall', 0, 0, 0.1, 10, { static: true, restitution: 0, friction: 0 }))
    w.addBody(circle('bullet', -2, 0, 0.1, { velocity: { x: 30, y: 0 }, restitution: 0, friction: 0 }))
    for (let k = 0; k < 20; k++) w.step()
    // 20 `step()` calls is 20 sub-steps, whatever happened inside them. `state.steps` round-trips
    // against this count (`world.md`), so a micro-step leaking into it would break §3.
    expect(w.stats().steps).toBe(20)
  })

  it('keeps the §3 round-trip bit-exact through a sub-stepping sub-step', () => {
    const build = () => {
      const w = world()
      w.addBody(ground('ground', { restitution: 0, friction: 0.5 }))
      w.addBody(box('wall', 3, 2, 0.1, 4, { static: true, restitution: 0, friction: 0.3 }))
      w.addBody(circle('bullet', -1, 2, 0.08, { velocity: { x: 30, y: 0 }, restitution: 0.4 }))
      return w
    }
    const ref = build()
    let round = build()
    const fingerprint = (w: ReturnType<typeof build>): string =>
      JSON.stringify({ b: w.bodies(), s: w.serialize(), n: w.stats().steps })
    // Serialised and reloaded after *every* sub-step, which is the harshest form of the §3
    // requirement: anything the micro-step loop derived and failed to round-trip shows up here.
    for (let k = 0; k < 40; k++) {
      ref.step()
      round.step()
      round = fromScene(JSON.parse(JSON.stringify(round.serialize())))
    }
    expect(fingerprint(round)).toBe(fingerprint(ref))
  })
})

describe('the mechanism it was added for', () => {
  it('stops a 30 m/s circle at a 0.1 m wall instead of letting it through', () => {
    // D032's headline case. One sub-step of travel at 30 m/s is 0.5 m against 0.3 m of crossing
    // width, and `COLLIDE.speculativeMargin` covers 0.04 m of it — which is why the speculative
    // contact alone could not do this and the sub-step split is what does.
    expect(30 / 60).toBeGreaterThan(COLLIDE.speculativeMargin)
    const w = world({ gravity: { x: 0, y: 0 } })
    w.addBody(box('wall', 0, 0, 0.1, 10, { static: true, restitution: 0, friction: 0 }))
    w.addBody(circle('bullet', -2, 0, 0.1, { velocity: { x: 30, y: 0 }, restitution: 0, friction: 0 }))
    for (let k = 0; k < 200; k++) w.step()
    expect(w.getBody('bullet')!.position.x).toBeLessThan(0)
  })

  it('reports the cap rather than pretending it is not there', () => {
    // `WORLD.maxMicroSteps` bounds the worst-case cost of one `step()`, so it also bounds the
    // speed the mechanism covers. The envelope is measured in the oracle; what is pinned here is
    // that the cap exists and is the number the oracle's bound was measured against.
    expect(WORLD.maxMicroSteps).toBe(16)
    expect(WORLD.tunnelSafeFraction).toBeGreaterThan(0)
    expect(WORLD.tunnelSafeFraction).toBeLessThanOrEqual(0.5)
  })
})
