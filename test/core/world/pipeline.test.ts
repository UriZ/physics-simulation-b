/**
 * The parts of `world.md`'s sub-step order that are observable from outside, pinned so that a
 * reordering fails a test rather than quietly changing every scene's numbers.
 *
 * With a Gauss-Seidel solver the order *is* the result (ADR-004), so these are not style tests.
 */
import { describe, expect, it } from 'vitest'
import { box, circle, ground, log, steps, world } from './harness'

const H = 1 / 60
const G = -9.81

describe('pipeline step 3: fields run after integrateVelocities', () => {
  it('damps this sub-step\'s gravity increment, in that order exactly', () => {
    const k = 0.5
    const v0 = -3
    // The initial velocity is what makes the two orders distinguishable at all: starting from
    // rest, `v * (1 - k*h)` is zero either way and a mutant that applies drag *first* produces
    // the same number. With `v0` non-zero the two closed forms differ in the 2nd decimal.
    const w = world()
    w.addBody(circle('ball', 0, 10, 0.25, { velocity: { x: 0, y: v0 } }))
    w.addField({ kind: 'drag', linear: k })
    w.step()

    // Orchestrator decision (T012 brief, from T007's handoff): gravity first, then drag, so drag
    // damps the increment gravity just added. The two orders differ by a sub-step of damping on
    // every body in every scene, which is why this is pinned by a closed form rather than by a
    // tolerance.
    const gravityThenDrag = (v0 + G * H) * (1 - k * H)
    const dragThenGravity = v0 * (1 - k * H) + G * H
    expect(gravityThenDrag).not.toBe(dragThenGravity)
    expect(Object.is(w.getBody('ball')!.velocity.y, gravityThenDrag)).toBe(true)
  })
})

describe('pipeline step 4: computeAabbs runs every sub-step', () => {
  it('survives a body added between steps', () => {
    // The broadphase throws a `RangeError` when its AABB rows do not match the body count
    // (D012), and that throw is the *detectable* half. The undetectable half — a body that
    // merely moved — is why the bounds are rebuilt unconditionally rather than when the count
    // changes.
    const w = world()
    w.addBody(ground('floor', { restitution: 0 }))
    for (let i = 0; i < 6; i++) {
      w.addBody(circle(`ball${i}`, i * 0.3, 1 + i, 0.2))
      w.step()
      expect(w.diagnostics()).toEqual([])
    }
    steps(w, 60)
    expect(w.diagnostics()).toEqual([])
    for (const b of w.bodies()) expect(Number.isFinite(b.position.y)).toBe(true)
  })

  it('survives a body removed between steps, including the last one', () => {
    const w = world()
    w.addBody(ground('floor', { restitution: 0 }))
    for (let i = 0; i < 5; i++) w.addBody(circle(`ball${i}`, i * 0.5, 1 + i, 0.2))
    steps(w, 30)
    w.removeBody('ball0')
    w.step()
    w.removeBody('ball4')
    w.step()
    w.removeBody('floor')
    steps(w, 10)
    expect(w.diagnostics()).toEqual([])
    expect(w.bodies().map(b => b.id)).toEqual(['ball1', 'ball2', 'ball3'])
  })
})

describe('pipeline step 16: the destroy queue', () => {
  it('applies several destroys from one sub-step in descending index order', () => {
    // Ascending order would be a defect that only shows up here: removing a low index shifts
    // every index above it, so the second removal would take the wrong body.
    const w = world({ gravity: { x: 0, y: 0 } })
    w.addBody(box('left', -1.4, 0, 1, 1, { tags: ['bullet'] }))
    w.addBody(box('mid', 0, 0, 1, 1, { tags: ['wall'] }))
    w.addBody(box('right', 1.4, 0, 1, 1, { tags: ['bullet'] }))
    w.addBody(box('bystander', 20, 0, 1, 1, { tags: ['bystander'] }))
    // Both bullets touch the wall, so one sub-step queues two destroys.
    w.addRule({
      when: { event: 'contact', a: 'bullet', b: 'wall' },
      then: [{ do: 'destroy', target: 'a' }],
    })
    const events = log(w)
    // Push them together so both contacts begin in the same sub-step.
    w.editBody('left', { velocity: { x: 2, y: 0 } })
    w.editBody('right', { velocity: { x: -2, y: 0 } })
    steps(w, 30)

    expect(w.bodies().map(b => b.id)).toEqual(['mid', 'bystander'])
    expect(events.of('bodyRemoved').map(e => e.a).sort()).toEqual(['left', 'right'])
  })

  it('destroying the same body twice in one sub-step is one removal', () => {
    const w = world({ gravity: { x: 0, y: 0 } })
    w.addBody(box('wall', 0, 0, 1, 1, { tags: ['wall'] }))
    w.addBody(box('bullet', 1.4, 0, 1, 1, { tags: ['bullet'] }))
    w.addRule({
      when: { event: 'contact', a: 'bullet', b: 'wall' },
      then: [{ do: 'destroy', target: 'a' }, { do: 'destroy', target: 'a' }],
    })
    const events = log(w)
    w.editBody('bullet', { velocity: { x: -2, y: 0 } })
    steps(w, 30)
    expect(w.bodies().map(b => b.id)).toEqual(['wall'])
    expect(events.of('bodyRemoved').length).toBe(1)
  })

  it('two rules destroying one body remove ONE body, not the one that shifts into its row', () => {
    // The dedupe in `queueDestroy` is the only thing standing between a duplicated queue entry
    // and a *second* removal at the same index — which, because `removeBodyAt` shifts every row
    // above `i` down by one (ADR-009 forbids swap-with-last), takes the body that was at `i + 1`.
    //
    // The test above cannot see that: with the bullet at the highest index, the duplicate entry
    // is out of range by the time it is reached and `applyQueues`' bounds check discards it. The
    // bystander here occupies index 2, so the duplicate is *in* range and destroys an innocent
    // body. Two rules rather than one rule with two actions, because that is the authored shape
    // of the failure: neither rule can see what the other queued.
    const w = world({ gravity: { x: 0, y: 0 } })
    w.addBody(box('wall', 0, 0, 1, 1, { tags: ['wall'] }))           // index 0
    w.addBody(box('bullet', 1.4, 0, 1, 1, { tags: ['bullet'] }))     // index 1 — the target
    w.addBody(box('bystander', 20, 0, 1, 1, { tags: ['bystander'] })) // index 2 — shifts into 1
    for (const id of ['score-it', 'count-it']) {
      w.addRule({
        id,
        when: { event: 'contact', a: 'bullet', b: 'wall' },
        then: [{ do: 'destroy', target: 'a' }],
      })
    }
    const events = log(w)
    w.editBody('bullet', { velocity: { x: -2, y: 0 } })
    steps(w, 30)

    expect(w.bodies().map(b => b.id)).toEqual(['wall', 'bystander'])
    expect(events.of('bodyRemoved').map(e => e.a)).toEqual(['bullet'])
    // Both rules did fire, so the test is measuring the dedupe and not a rule that never ran.
    expect(events.of('ruleFired').map(e => e.ruleId)).toEqual(['score-it', 'count-it'])
  })
})

describe('pipeline step 17: flush() runs after the rules, not before them', () => {
  it('a contactBegin listener sees the score the rule that contact triggered already added', () => {
    // `evaluateContactRules` is step 15 and `flush()` is step 17, so by the time a listener runs
    // the rules fired by *its own* event have already applied their actions. A `flush()` hoisted
    // above step 15 still delivers every event and still scores — it just delivers them one
    // sub-step early relative to the rules, and a listener reading `score()` then observes 0.
    const w = world()
    w.addBody(ground('floor', { tags: ['floor'], restitution: 0 }))
    w.addBody(circle('ball', 0, 0.6, 0.5, { tags: ['ball'], restitution: 0 }))
    w.addRule({ when: { event: 'contact', a: 'ball', b: 'floor' }, then: [{ do: 'score', amount: 1 }] })

    const seen: number[] = []
    w.on('contactBegin', () => { seen.push(w.score()) })
    steps(w, 60)

    expect(seen).toEqual([1])
    expect(w.score()).toBe(1)
  })
})

describe('pipeline step 9: joints are solved per island and sleeping islands are skipped', () => {
  it('a rigid joint holds its body against gravity while the rest of the world settles', () => {
    const w = world()
    w.addBody(ground('floor', { restitution: 0 }))
    w.addBody(box('crate', 0, 0.5, 1, 1, { restitution: 0 }))
    w.addBody(circle('hung', 10, 4, 0.2))
    w.addJoint({ kind: 'distance', a: 'hung', b: null, anchorA: { x: 10, y: 4 }, anchorB: { x: 10, y: 5 } })
    steps(w, 600)

    // The hung body is held at one metre below its anchor and has gone to sleep there.
    const hung = w.getBody('hung')!
    expect(Math.abs(hung.position.y - 4)).toBeLessThan(0.01)
    expect(hung.asleep).toBe(true)
    // Its position does not drift once the island is asleep: the joint is not solved for it, and
    // its warm-start impulse is not re-applied to a sleeping body.
    const y = hung.position.y
    steps(w, 300)
    expect(w.getBody('hung')!.position.y).toBe(y)
  })
})

describe('stats().contactCount', () => {
  it('counts the constraints the last sub-step solved, and drops to zero when a pile sleeps', () => {
    const w = world()
    w.addBody(ground('floor', { restitution: 0 }))
    w.addBody(box('crate', 0, 0.5, 1, 1, { restitution: 0 }))
    steps(w, 30)
    expect(w.stats().contactCount).toBe(1)
    steps(w, 400)
    // A sleeping pile produces no constraints at all, which is the point of sleeping — and the
    // contacts are still *recorded* as touching, so no contactEnd fired (see sleep.test.ts).
    expect(w.getBody('crate')!.asleep).toBe(true)
    expect(w.stats().contactCount).toBe(0)
  })
})
