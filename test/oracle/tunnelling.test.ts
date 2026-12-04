/**
 * ORACLE: §4 SHOULD — "anti-tunnelling for small fast bodies (continuous collision, speculative
 * contacts, or sub-stepping)". ADR-010 chose speculative contacts plus swept broadphase AABBs.
 *
 * **This requirement is not met at the speeds it was written for, and the oracle says so.** The
 * measurements are below and the defect is D032. The file is built in three parts so that the
 * working envelope is pinned, the failure is recorded as an executing test rather than a comment,
 * and the known-uncovered case (angular sweeping) is stated rather than asserted.
 *
 * ## What was measured
 *
 * A circle fired at a static vertical wall with no gravity, 60 start offsets per speed so a pass
 * is not a lucky phase alignment. "Crossing width" is `thickness + 2 * radius`, the distance the
 * centre must travel to be clear of the wall.
 *
 * | wall | radius | crossing width | one-step speed | tunnels from |
 * |---|---|---|---|---|
 * | 0.1 m | 0.05 m | 0.20 m | 12.0 m/s | **9 m/s** (4/60 phases) |
 * | 0.1 m | 0.10 m | 0.30 m | 18.0 m/s | **12 m/s** (3/60) |
 * | 0.2 m | 0.10 m | 0.40 m | 24.0 m/s | **16 m/s** (7/60) |
 * | 0.5 m | 0.25 m | 1.00 m | 60.0 m/s | 30 m/s: 0/24 |
 *
 * Tunnelling starts at roughly `v h = 0.65 * crossingWidth` — i.e. *below* the speed at which the
 * body could cross in one step — and by 18 m/s on the 0.1 m wall it is through on half the
 * phases. ADR-010's "a body arriving at 30 m/s therefore stops at the surface instead of passing
 * through it" is false: measured, a 0.1 m circle at 30 m/s passes a 0.1 m wall on 11 of 24 phases.
 *
 * ## Why
 *
 * The swept AABB does emit the pair — that half works — but `collidePair` then produces a manifold
 * only up to `COLLIDE.speculativeMargin = 0.04 m` of separation, and that margin does not scale
 * with the closing speed. So the speculative contact can only catch a body whose per-sub-step
 * travel is under 0.04 m, which is **2.4 m/s**. Above that the body is stopped only when a sample
 * happens to land inside the wall, which is ordinary discrete detection and is exactly what
 * ADR-010 set out to replace.
 */
import { describe, expect, it } from 'vitest'
import { circle, createWorld, H } from './harness'
import { COLLIDE } from '../../src/core/collide/tuning'

/**
 * Fires a disc of `radius` from `x0` at `speed` into a static wall of thickness `thick` centred
 * at the origin, and reports whether it ended up on the far side and how deep it ever got.
 */
function shot(speed: number, thick: number, radius: number, x0: number) {
  const w = createWorld({ gravity: { x: 0, y: 0 } })
  w.addBody({
    shape: { kind: 'box', width: thick, height: 10 }, position: { x: 0, y: 0 },
    id: 'wall', static: true, restitution: 0, friction: 0,
  })
  w.addBody(circle('bullet', x0, 0, radius,
    { velocity: { x: speed, y: 0 }, restitution: 0, friction: 0 }))
  const face = -thick / 2 - radius            // where the bullet's centre must stop
  let deepest = 0
  for (let k = 0; k < 400; k++) {
    w.step()
    const x = w.getBody('bullet')!.position.x
    if (x > thick / 2 + radius + 1e-3) return { through: true, deepest, x }
    deepest = Math.max(deepest, x - face)
  }
  return { through: false, deepest, x: w.getBody('bullet')!.position.x }
}

/** How many of `n` start offsets tunnel. Phase matters, so one offset proves nothing. */
function phases(speed: number, thick: number, radius: number, n = 60) {
  let through = 0
  let deepest = 0
  for (let k = 0; k < n; k++) {
    const r = shot(speed, thick, radius, -2 - k * 0.00731)
    if (r.through) through++
    else deepest = Math.max(deepest, r.deepest)
  }
  return { through, of: n, deepest }
}

describe('ORACLE §4: the verified anti-tunnelling envelope', () => {
  it('stops a body whose per-sub-step travel is under the speculative margin, at every phase', () => {
    // The regime ADR-010's mechanism actually covers: `v h <= COLLIDE.speculativeMargin`, so the
    // narrowphase sees the pair as a speculative contact before it penetrates. 2.4 m/s at
    // h = 1/60 is exactly the margin; 2 m/s leaves 17% of headroom.
    expect(2 * H).toBeLessThan(COLLIDE.speculativeMargin)
    const r = phases(2, 0.1, 0.05)
    expect(r.through).toBe(0)
    // And it stops essentially *at* the surface rather than after penetrating: the whole point of
    // a speculative contact is that there is nothing for the position pass to correct. Measured
    // deepest penetration 1.5e-3 m across all 60 phases; bound one `linearSlop`.
    expect(r.deepest).toBeLessThan(COLLIDE.linearSlop)
  })

  it('stops a body up to 8 m/s against a 0.1 m wall, at every one of 60 phases', () => {
    // 8 m/s is 0.133 m per sub-step, 3.3x the speculative margin — beyond the mechanism's reach,
    // so this is discrete detection succeeding because the crossing width (0.3 m) is still wider
    // than the per-step travel with margin to spare. Measured 0/60 through at 1, 2, 2.4, 3, 4, 6
    // and 8 m/s; the first failure is at 12.
    for (const v of [4, 6, 8]) {
      expect(phases(v, 0.1, 0.1).through, `${v} m/s`).toBe(0)
    }
  })

  it('stops a body at 30 m/s when the wall is thick relative to the step', () => {
    // 0.5 m wall, 0.25 m radius: crossing width 1.0 m against 0.5 m of travel per sub-step. This
    // is the configuration in which the SHOULD is met, and it is the one scene authors should
    // stay inside. Measured 0/24 through.
    expect(phases(30, 0.5, 0.25, 24).through).toBe(0)
  })
})

describe('ORACLE §4: anti-tunnelling fails above the measured envelope (D032)', () => {
  // Both marked `.fails` deliberately, and both execute the real assertion. The property asserted
  // is the §4 SHOULD as written — "a small fast body against a thin wall at a speed that would
  // cross it in one step must not pass through" — and it is false on the shipped tree. Keeping
  // them as executing `.fails` rather than comments or `it.skip` means that **the day someone
  // fixes D032 these two go red**, which is the signal to delete the `.fails` and the defect
  // entry. A skipped test would let the fix land unnoticed and a comment would rot.
  it.fails('a 0.1 m circle at 18 m/s does not pass a 0.1 m wall — see D032', () => {
    // 18 m/s is exactly the one-step crossing speed for this pair (0.3 m of crossing width at
    // h = 1/60). Measured: through on 29 of 60 phases.
    expect(phases(18, 0.1, 0.1).through).toBe(0)
  })

  it.fails('a 0.1 m circle at 30 m/s does not pass a 0.1 m wall — see D032', () => {
    // ADR-010's own example speed. Measured: through on 11 of 24 phases.
    expect(phases(30, 0.1, 0.1, 24).through).toBe(0)
  })

  it('records the measured boundary, so a fix or a regression is visible as a number', () => {
    // An executable record of the table in the file header. Not `.fails`: these are the measured
    // facts, and if any of them changes — in either direction — the engine's tunnelling behaviour
    // moved and D032 needs re-measuring.
    expect(phases(8, 0.1, 0.1).through).toBe(0)           // last clean speed
    expect(phases(12, 0.1, 0.1).through).toBeGreaterThan(0)   // measured 3/60
    expect(phases(18, 0.1, 0.1).through).toBeGreaterThan(20)  // measured 29/60
  })
})

describe('ORACLE §4: angular tunnelling is not covered, and is not asserted', () => {
  it('a fast-spinning thin plank can tunnel, which ADR-010 accepts', () => {
    // There is **no angular sweeping** in the broadphase (`factory/state/TRAPS.md`): the swept
    // AABB models linear motion only and `BROAD.margin`'s 0.01 m is the whole angular cover.
    // ADR-010 accepts this and requires that it be *reported* rather than claimed, so this test
    // asserts the limitation rather than the requirement — writing it the other way round would
    // be a red oracle for a gap that is a recorded decision, not a defect.
    //
    // A 2 m plank spinning at 60 rad/s sweeps its tip through 1 rad per sub-step, so the tip
    // moves a metre between samples while the AABB grows by a centimetre.
    const w = createWorld({ gravity: { x: 0, y: 0 } })
    w.addBody({
      shape: { kind: 'box', width: 0.04, height: 2 }, position: { x: 0, y: 0 },
      id: 'post', static: true, restitution: 0, friction: 0,
    })
    w.addBody({
      shape: { kind: 'box', width: 2, height: 0.04 }, position: { x: 1.6, y: 0 },
      id: 'plank', angularVelocity: 60, restitution: 0, friction: 0,
    })
    for (let k = 0; k < 120; k++) w.step()
    const b = w.getBody('plank')!
    // The property worth having is the one that must hold anyway: the plank is still finite, the
    // world did not explode, and the post did not move. Whether the plank's tip passed through
    // the post is deliberately unasserted.
    expect(Number.isFinite(b.position.x) && Number.isFinite(b.angle)).toBe(true)
    expect(Math.abs(b.angularVelocity)).toBeLessThan(200)
    expect(w.getBody('post')!.position.x).toBe(0)
  })
})
