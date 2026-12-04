/**
 * ORACLE: §4 SHOULD — "anti-tunnelling for small fast bodies (continuous collision, speculative
 * contacts, or sub-stepping)". ADR-010 chose speculative contacts plus swept broadphase AABBs.
 *
 * **This requirement is met from T021 on, by sub-stepping.** It was not before: the measurements
 * below are D032's, and the two properties that recorded the failure as executing `it.fails` are
 * now plain `it` and green. The file is still built in three parts — the verified envelope, the
 * properties D032 was filed on, and the known-uncovered case (angular sweeping) stated rather
 * than asserted.
 *
 * ## What was measured, before and after
 *
 * A circle fired at a static vertical wall with no gravity, 60 start offsets per speed so a pass
 * is not a lucky phase alignment. "Crossing width" is `thickness + 2 * radius`, the distance the
 * centre must travel to be clear of the wall. **Not one threshold, speed or phase count in this
 * file was changed by the fix** — only `.fails` markers and the recorded boundary below.
 *
 * | wall | radius | crossing width | one-step speed | tunnelled from | now clean to |
 * |---|---|---|---|---|---|
 * | 0.1 m | 0.05 m | 0.20 m | 12.0 m/s | **9 m/s** (4/60 phases) | **150 m/s** (first 8/60 at 160) |
 * | 0.1 m | 0.10 m | 0.30 m | 18.0 m/s | **12 m/s** (3/60) | **180 m/s** (first 2/60 at 190) |
 * | 0.5 m | 0.25 m | 1.00 m | 60.0 m/s | 30 m/s: 0/24 | unchanged |
 *
 * ## Why it failed, and what fixed it
 *
 * The swept AABB did emit the pair — that half of ADR-010 always worked — but `collidePair` then
 * produced a manifold only up to `COLLIDE.speculativeMargin = 0.04 m` of separation, and that
 * margin does not scale with the closing speed. So the speculative contact could only catch a
 * body whose per-sub-step travel was under 0.04 m, which is **2.4 m/s**.
 *
 * Above that, two failures compounded. The sample before entry was *beyond* the margin (measured
 * `sep = 0.045 m` at 9 m/s, 5 mm outside it), so no manifold existed; and the next sample was
 * already past the wall's mid-plane, where the narrowphase's argmax picks the **far** face — the
 * normal then points the way the body is going and the contact has nothing to resist. That is why
 * it failed at 9 m/s, *below* the one-step crossing speed, and why it was non-monotonic in phase.
 *
 * The fix is §4's third sanctioned mechanism, sub-stepping: `subStep` splits itself into `n`
 * micro-steps of `h / n` when a swept pair closes faster than its geometry tolerates
 * (`src/core/world/substep.ts`). `n` is 1 for every shipped scene, so nothing else moved.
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

describe('ORACLE §4: the speeds D032 was filed on (fixed in T021)', () => {
  // These two were `it.fails` from T014 to T021: they execute the §4 SHOULD as written — "a small
  // fast body against a thin wall at a speed that would cross it in one step must not pass
  // through" — and it was false on the tree. The `.fails` markers are gone because the property
  // now holds; **the assertions themselves are byte-for-byte what they were**, which is the point
  // of having written them that way.
  it('a 0.1 m circle at 18 m/s does not pass a 0.1 m wall — was D032', () => {
    // 18 m/s is exactly the one-step crossing speed for this pair (0.3 m of crossing width at
    // h = 1/60). Was through on 29 of 60 phases; now 0/60.
    expect(phases(18, 0.1, 0.1).through).toBe(0)
  })

  it('a 0.1 m circle at 30 m/s does not pass a 0.1 m wall — was D032', () => {
    // ADR-010's own example speed. Was through on 11 of 24 phases; now 0/24.
    expect(phases(30, 0.1, 0.1, 24).through).toBe(0)
  })

  it('records the measured boundary, so a fix or a regression is visible as a number', () => {
    // An executable record of the table in the file header, and the one test in this file whose
    // numbers T021 *had* to change: it recorded the defect, so fixing the defect turns it red by
    // design. If any of these moves — in either direction — the engine's tunnelling behaviour
    // moved and the envelope needs re-measuring.
    //
    // The 12 and 18 m/s lines are the before/after of the fix: both were non-zero.
    expect(phases(12, 0.1, 0.1).through).toBe(0)          // was 3/60
    expect(phases(18, 0.1, 0.1).through).toBe(0)          // was 29/60
    // Clean at every one of 60 phases to 180 m/s, which is 10x ADR-010's example speed and 6x
    // the fastest body in any shipped scene. The bound is where `WORLD.maxMicroSteps` runs out
    // (16 micro-steps of 1/960 s is 0.19 m of travel against 0.3 m of crossing width), so this
    // line is also the test that notices if that cap is lowered.
    expect(phases(180, 0.1, 0.1, 24).through).toBe(0)
    // And the far side of the cap is reported rather than asserted away: at 220 m/s it is
    // through on 10 of 60 phases. Raising `maxMicroSteps` moves this, at a frame-budget cost
    // measured in `src/core/world/tuning.ts`.
    expect(phases(220, 0.1, 0.1, 24).through).toBeGreaterThan(0)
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
