/**
 * ORACLE: D024 — **warm starting must survive a body being removed.**
 *
 * This is a physics property, not a unit test, which is why it lives here rather than in
 * `test/core/solver/warmstart.test.ts`. The thing being asserted is observable entirely through
 * §2: a settled stack must not get measurably more overlapped because an unrelated body was
 * deleted.
 *
 * ## Why it matters, and why the existing suite could not see it
 *
 * T009's acceptance criterion said warm starting "matches on `(uid, uid, fid)`, never body index",
 * and only the **write** side was pinned: `warmstart.test.ts` asserts the *contents* of the
 * exported entries, which is `storeImpulses`' output. Switching only the **read** in
 * `prepareContacts` to `warmStartKey(a, b, cp.fid)` with body indices passes all 426 tests — every
 * lookup misses from the first removal onwards and the solve goes silently cold.
 *
 * It is live, not hypothetical: bodies are removed by the `destroy` rule action, by the §5 UI
 * delete, and in `07-domino-rules`. `removeBodyAt` is an order-preserving splice (ADR-009), so
 * every index at or above the removed one shifts down while uids never move.
 *
 * ## The configuration, which took two attempts to get right
 *
 * Two things make this test vacuous if you get them wrong, and both are worth stating because
 * they are the reason a reasonable version of this test passes under the mutant:
 *
 *  1. **The removed body must not be supporting the stack.** Deleting a box from the middle of a
 *     settled pile makes everything above it fall a full metre, and the resulting impact overlap
 *     is 0.0303 m on the *shipped* tree — indistinguishable from the mutant's 0.0279 m. The
 *     removed body here is a spare disc 50 m away at a lower index: removing it shifts every
 *     stack body's index down by one and changes nothing physical.
 *  2. **The stack must still be awake.** A settled pile produces no constraints at all, so after
 *     it sleeps the overlap is frozen and the mutant is invisible: measured, with 240 sub-steps
 *     of settling the shipped and mutated trees both report 6.89e-4 m. Ten boxes stay awake until
 *     sub-step 134, so the removal happens at 60.
 *
 * ## Measured
 *
 * Deepest overlap over the 120 sub-steps after the removal, ten boxes, removal at sub-step 60:
 *
 * | tree | deepest overlap | vs `linearSlop` | vs before the removal |
 * |---|---|---|---|
 * | shipped | **7.396e-4 m** | 0.148 | 1.05x |
 * | read side keyed by body index (the D024 mutant) | **1.109e-2 m** | 2.218 | 15.8x |
 *
 * A factor of 15. The bound is `0.4 * SOLVER.linearSlop` — 2.7x the shipped measurement and 5.5x
 * below the mutant's — plus a ratio bound of 3x against the overlap immediately before the
 * removal, which is the scale-free version of the same statement.
 */
import { describe, expect, it } from 'vitest'
import { box, circle, createWorld, ground, loadScene, stackOverlap, viaJson } from './harness'
import { SOLVER } from '../../src/core/solver/tuning'

const N = 10
const IDS = Array.from({ length: N }, (_, k) => `s${k}`)

/** Ground, a spare body at a *lower* index than the stack, then `N` boxes. */
function stackWithSpare() {
  const w = createWorld()
  w.addBody(ground())
  w.addBody(circle('spare', 50, 0.2, 0.2, { restitution: 0, friction: 0.5 }))
  for (let k = 0; k < N; k++) {
    w.addBody(box(IDS[k], 0, 0.5 + k, 1, 1, { restitution: 0, friction: 0.5 }))
  }
  return w
}

describe('ORACLE D024: warm starting survives a body being removed', () => {
  it('keeps a still-settling ten-box stack under 0.4 slop after an unrelated removal', () => {
    const w = stackWithSpare()
    for (let k = 0; k < 60; k++) w.step()

    const before = stackOverlap(w, IDS)
    // The stack must still be awake, or there is nothing to solve and nothing to measure.
    expect(w.bodies().filter(b => b.asleep).length).toBe(0)
    expect(before).toBeGreaterThan(0)

    w.removeBody('spare')
    expect(w.getBody('spare')).toBeUndefined()

    let worst = 0
    for (let k = 0; k < 120; k++) {
      w.step()
      worst = Math.max(worst, stackOverlap(w, IDS))
    }

    // Measured 7.396e-4 m shipped against 1.109e-2 m with the read side keyed by index.
    expect(worst).toBeLessThan(0.4 * SOLVER.linearSlop)
    // The scale-free form: the removal must not change the solve quality at all. Measured ratio
    // 1.05 shipped, 15.8 mutated.
    expect(worst / before).toBeLessThan(3)
    // And the stack is intact rather than merely shallow: every box still in place, in order.
    for (let k = 0; k < N; k++) {
      const b = w.getBody(IDS[k])!
      expect(b.position.y, `${IDS[k]}`).toBeGreaterThan(0.5 + k - 0.05)
      expect(b.position.y, `${IDS[k]}`).toBeLessThanOrEqual(0.5 + k)
    }
  })

  it('survives three successive removals, each shifting every index again', () => {
    // One removal shifts indices by one, and a cache keyed by index would then be wrong by a
    // constant — which, on a uniform stack, happens to hand box `k` the impulses of box `k+1`
    // and can look almost right. Three removals at different times stop that from being a lucky
    // alignment, and the last one happens after the stack has woken again.
    const w = createWorld()
    w.addBody(ground())
    for (let k = 0; k < 3; k++) {
      w.addBody(circle(`spare${k}`, 40 + k * 4, 0.2, 0.2, { restitution: 0, friction: 0.5 }))
    }
    for (let k = 0; k < N; k++) {
      w.addBody(box(IDS[k], 0, 0.5 + k, 1, 1, { restitution: 0, friction: 0.5 }))
    }

    let worst = 0
    for (let k = 1; k <= 200; k++) {
      if (k === 30) w.removeBody('spare0')
      if (k === 60) w.removeBody('spare1')
      if (k === 90) w.removeBody('spare2')
      w.step()
      if (k >= 30) worst = Math.max(worst, stackOverlap(w, IDS))
    }
    expect(worst).toBeLessThan(0.4 * SOLVER.linearSlop)
    expect(w.bodies().map(b => b.id)).toEqual(['ground', ...IDS])
  })

  it('survives a removal by the destroy rule action, which is how it happens in a scene', () => {
    // `07-domino-rules` removes bodies through the `destroy` action, so this is the live path.
    // The destroyed body is a disc that rolls in, touches a tagged pad on the ground beside the
    // stack and is deleted — never touching the stack, but sitting below it in index order.
    const w = createWorld()
    w.addBody(ground({ tags: ['pad'] }))
    w.addBody(circle('runner', -6, 0.25, 0.25,
      { velocity: { x: 4, y: 0 }, restitution: 0, friction: 0.5, tags: ['runner'] }))
    for (let k = 0; k < N; k++) {
      w.addBody(box(IDS[k], 0, 0.5 + k, 1, 1, { restitution: 0, friction: 0.5 }))
    }
    w.addRule({
      id: 'cull', when: { event: 'contact', a: 'runner', b: 'pad' },
      then: [{ do: 'destroy', target: 'a' }],
    })

    let worst = 0
    let destroyedAt = -1
    for (let k = 1; k <= 200; k++) {
      w.step()
      if (destroyedAt < 0 && w.getBody('runner') === undefined) destroyedAt = k
      if (destroyedAt > 0) worst = Math.max(worst, stackOverlap(w, IDS))
    }
    // Not vacuous: the rule really did fire and the removal really did happen while the stack
    // was still being solved.
    expect(destroyedAt).toBeGreaterThan(0)
    expect(destroyedAt).toBeLessThan(134)
    expect(worst).toBeLessThan(0.4 * SOLVER.linearSlop)
  })

  it('and a removal does not break the warm-started solve across a serialise round-trip', () => {
    // The cache is serialised by uid (ADR-011), so a world saved after a removal carries entries
    // whose uids no longer match any index. Loading it must still find them.
    const w = stackWithSpare()
    for (let k = 0; k < 60; k++) w.step()
    w.removeBody('spare')
    for (let k = 0; k < 10; k++) w.step()

    const scene = viaJson(w.serialize())
    expect((scene.state?.warmStart ?? []).length).toBeGreaterThan(0)
    const loaded = loadScene(scene)

    let worst = 0
    for (let k = 0; k < 120; k++) {
      loaded.step()
      worst = Math.max(worst, stackOverlap(loaded, IDS))
    }
    expect(worst).toBeLessThan(0.4 * SOLVER.linearSlop)
  })
})
