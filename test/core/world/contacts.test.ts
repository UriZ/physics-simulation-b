/**
 * `WorldInternal.contacts()` — the live contact set the §5 debug overlay draws.
 *
 * Everything here is hand-computed rather than snapshotted, because the whole value of this
 * accessor is that its three conventions are the same ones the rest of the engine uses: the
 * normal runs from `a` to `b`, the separation is signed, and the ids are §2 body ids. A test that
 * compared against recorded output would pass just as happily with any of the three inverted.
 *
 * The reference case is a unit box at rest on the ground, for which every number is derivable:
 * a 1x1 box at the default density has mass 1, so one sub-step of gravity is an impulse of
 * `m * g * h = 9.81 / 60 = 0.1635 N·s`, split evenly between the face's two clipped points; the
 * points sit at the box's half-width, `x = ±0.5`; and the contact point is **mid-way** between the
 * two surfaces (`factory/state/TRAPS.md`, from T003), so `point.y === separation / 2`.
 */
import { describe, expect, it } from 'vitest'
import { box, ground, steps, world } from './harness'

/** 9.81 / 60: one sub-step of gravity on a unit mass, which a resting contact must cancel. */
const WEIGHT_IMPULSE = 9.81 / 60

describe('contacts()', () => {
  it('reports both points of a resting box, with the weight impulse split between them', () => {
    const w = world()
    w.addBody(ground('ground', { restitution: 0 }))
    w.addBody(box('b', 0, 0.5, 1, 1, { restitution: 0 }))
    w.step()

    const cs = w.contacts()
    expect(cs).toHaveLength(2)
    expect(cs.map(c => [c.a, c.b])).toEqual([['ground', 'b'], ['ground', 'b']])

    // The clipped face's two points, at the box's half-width either side of its centre.
    expect(cs.map(c => c.point.x).sort((p, q) => p - q)).toEqual([-0.5, 0.5])
    for (const c of cs) {
      // `normal` runs from `a` to `b`: `a` is the ground, so it points up.
      expect(c.normal.x).toBeCloseTo(0, 15)
      expect(c.normal.y).toBe(1)
      // Placed exactly touching, so the box has not yet sunk to its steady-state overlap.
      expect(c.separation).toBeLessThanOrEqual(0)
      expect(c.separation).toBeGreaterThan(-1e-9)
      // Mid-way between the two surfaces, not on A's.
      expect(c.point.y).toBeCloseTo(c.separation / 2, 15)
      // 8 digits, not more: after one sub-step the sequential-impulse sweeps have not fully
      // converged, and the residual lands here. Measured 1.2e-9 per point, 2.8e-10 on the sum,
      // at the shipped sweep count.
      expect(c.impulse).toBeCloseTo(WEIGHT_IMPULSE / 2, 8)
    }
    expect(cs[0].impulse + cs[1].impulse).toBeCloseTo(WEIGHT_IMPULSE, 9)
  })

  it('reports a negative separation and a mid-way point for a box pushed into the ground', () => {
    const w = world()
    w.addBody(ground('ground', { restitution: 0 }))
    // 0.01 m of overlap, authored: centre at 0.49 puts the box's underside 0.01 m below y = 0.
    w.addBody(box('b', 0, 0.49, 1, 1, { restitution: 0 }))
    w.step()

    const cs = w.contacts()
    expect(cs).toHaveLength(2)
    for (const c of cs) {
      expect(c.separation).toBeCloseTo(-0.01, 12)
      expect(c.point.y).toBeCloseTo(-0.005, 12)
      expect(c.normal.y).toBe(1)
    }
  })

  it('points the normal from a to b, not merely upwards', () => {
    // Same geometry, bodies added in the other order, so the *box* is the lower store index and
    // therefore `a`. The normal must invert with it. This is the assertion that distinguishes the
    // a→b convention from "the normal points away from the static body".
    const w = world()
    w.addBody(box('b', 0, 0.5, 1, 1, { restitution: 0 }))
    w.addBody(ground('ground', { restitution: 0 }))
    w.step()

    const cs = w.contacts()
    expect(cs).toHaveLength(2)
    for (const c of cs) {
      expect([c.a, c.b]).toEqual(['b', 'ground'])
      expect(c.normal.y).toBe(-1)
    }
  })

  it('tracks a sliding box instead of reporting its first-touch point', () => {
    // The reason this accessor exists: a UI driven by `contactBegin` alone can only draw the
    // position the pair first touched at, which for a sliding body is wrong by `v * t`.
    const w = world()
    w.addBody(ground('ground', { restitution: 0, friction: 0 }))
    w.addBody(box('b', 0, 0.5, 1, 1,
                  { restitution: 0, friction: 0, velocity: { x: 4, y: 0 } }))

    const xs: number[] = []
    for (let n = 0; n < 5; n++) {
      w.step()
      xs.push(w.contacts()[0].point.x)
    }

    // The contact geometry is `prepareContacts`'s, captured at step 8 — *before*
    // `integratePositions` at step 10 — so after `n` sub-steps the point has advanced by `n - 1`
    // sub-steps of travel, exactly one behind the body. With no friction the box does not
    // decelerate, so each gap is exactly `v * h`.
    for (let n = 0; n < 5; n++) expect(xs[n]).toBeCloseTo(-0.5 + n * 4 / 60, 12)
    expect(w.getBody('b')!.position.x).toBeCloseTo(5 * 4 / 60, 12)
  })

  it('is empty for a sleeping island, and for a world that has never stepped', () => {
    const w = world()
    w.addBody(ground('ground', { restitution: 0 }))
    w.addBody(box('b', 0, 0.5, 1, 1, { restitution: 0 }))
    expect(w.contacts()).toEqual([])

    // A settled island produces no constraints at all — the pipeline drops a pair with no
    // awake-and-dynamic side — so its markers vanish. Documented behaviour, not a defect: the
    // touching *set* is carried across the sleep transition, but the constraints are gone.
    steps(w, 120)
    expect(w.getBody('b')!.asleep).toBe(true)
    expect(w.contacts()).toEqual([])
    expect(w.stats().contactCount).toBe(0)

    // ... and they come back on waking.
    w.editBody('b', { velocity: { x: 0.5, y: 0 } })
    w.step()
    expect(w.contacts()).toHaveLength(2)
  })

  it('resolves ids through uids, so a removed body renames nothing', () => {
    // `ContactConstraint.a/b` are body *indices* and `removeBody` shifts every index above it.
    // Without the uid snapshot the surviving pair would be read out of the removed body's old
    // row — reporting `ground/b` for a contact that is really `ground/c`, silently.
    const w = world()
    w.addBody(ground('ground', { restitution: 0 }))
    w.addBody(box('b', 0, 0.5, 1, 1, { restitution: 0 }))
    w.addBody(box('c', 3, 0.5, 1, 1, { restitution: 0 }))
    w.step()
    expect(new Set(w.contacts().map(c => `${c.a}/${c.b}`))).toEqual(new Set(['ground/b', 'ground/c']))

    w.removeBody('b')
    expect(w.contacts().map(c => `${c.a}/${c.b}`)).toEqual(['ground/c', 'ground/c'])
  })

  it('returns one entry per contact point, where stats() counts pairs', () => {
    // Worth pinning: the two numbers are deliberately different, and a UI that compared them
    // would conclude one of them is broken. A box-on-ground pair carries two points.
    const w = world()
    w.addBody(ground('ground', { restitution: 0 }))
    w.addBody(box('b', 0, 0.5, 1, 1, { restitution: 0 }))
    w.addBody(box('c', 3, 0.5, 1, 1, { restitution: 0 }))
    w.step()
    expect(w.stats().contactCount).toBe(2)
    expect(w.contacts()).toHaveLength(4)
  })

  it('hands out copies, so a caller cannot write into the solver through them', () => {
    const w = world()
    w.addBody(ground('ground', { restitution: 0 }))
    w.addBody(box('b', 0, 0.5, 1, 1, { restitution: 0 }))
    w.step()
    const first = w.contacts()
    first[0].point.x = 999
    first[0].normal.y = 999
    expect(w.contacts()[0].point.x).toBe(-0.5)
    expect(w.contacts()[0].normal.y).toBe(1)
  })
})
