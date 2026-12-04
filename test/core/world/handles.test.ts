/**
 * Id allocation (ADR-008), `remove(handleId)` for each of the three handle kinds, and the
 * `bodies()` order invariant.
 *
 * That invariant is load-bearing rather than cosmetic: `bodies()` order is body-store index
 * order, which is creation order, which is `serialize()` order, which is `loadScene()` insertion
 * order. The cycle closing is what makes the §3 round-trip bit-exact, so an order that changed
 * under a removal would break serialisation rather than merely surprising a UI list.
 */
import { describe, expect, it } from 'vitest'
import { box, circle, fromScene, steps, viaJson, world } from './harness'

describe('id allocation', () => {
  it('generates b<n>, f<n>, j<n>, r<n> from four independent counters', () => {
    const w = world()
    expect(w.addBody({ shape: { kind: 'circle', radius: 1 }, position: { x: 0, y: 0 } })).toBe('b0')
    expect(w.addBody({ shape: { kind: 'circle', radius: 1 }, position: { x: 3, y: 0 } })).toBe('b1')
    expect(w.addField({ kind: 'uniform', force: { x: 0, y: 1 } })).toBe('f0')
    expect(w.addField({ kind: 'drag', linear: 0.1 })).toBe('f1')
    expect(w.addJoint({ kind: 'distance', a: 'b0', b: 'b1' })).toBe('j0')
    expect(w.addRule({ when: { event: 'interval', everySeconds: 1 }, then: [] })).toBe('r0')
    expect(w.diagnostics()).toEqual([])
  })

  it('uses a supplied id verbatim, and suffixes a collision rather than throwing', () => {
    const w = world()
    expect(w.addBody(circle('ball', 0, 0))).toBe('ball')
    const second = w.addBody(circle('ball', 5, 0))
    expect(second).toBe('ball#2')
    expect(w.addBody(circle('ball', 9, 0))).toBe('ball#3')
    // Both bodies exist, both are addressable, and the store and its index agree.
    expect(w.bodies().map(b => b.id)).toEqual(['ball', 'ball#2', 'ball#3'])
    expect(w.getBody('ball#2')!.position.x).toBe(5)
    expect(w.diagnostics()).toEqual([
      'id "ball" is already taken; using "ball#2"',
      'id "ball" is already taken; using "ball#3"',
    ])
  })

  it('never reuses a counter value, so a destroyed body is not resurrected', () => {
    const w = world()
    const first = w.addBody(circle(undefined as unknown as string, 0, 0))
    expect(first).toBe('b0')
    w.removeBody('b0')
    expect(w.addBody(circle(undefined as unknown as string, 0, 0))).toBe('b1')
  })

  it("a rule's own id is its handle id when it is free", () => {
    const w = world()
    expect(w.addRule({ id: 'scorer', when: { event: 'interval', everySeconds: 1 }, then: [] })).toBe('scorer')
    expect(w.addRule({ id: 'scorer', when: { event: 'interval', everySeconds: 1 }, then: [] })).toBe('scorer#2')
  })
})

describe('remove(handleId)', () => {
  it('removes a field and stops its effect', () => {
    const w = world({ gravity: { x: 0, y: 0 } })
    w.addBody(circle('ball', 0, 0, 0.25))
    const f = w.addField({ kind: 'uniform', force: { x: 10, y: 0 } })
    steps(w, 10)
    const movedBy = w.getBody('ball')!.velocity.x
    expect(movedBy).toBeGreaterThan(1)

    w.remove(f)
    steps(w, 10)
    // Velocity is unchanged: no force, and nothing else acts on the body.
    expect(w.getBody('ball')!.velocity.x).toBe(movedBy)
  })

  it('removes a joint and frees the body', () => {
    const w = world()
    w.addBody(circle('bob', 1, 0, 0.1))
    const j = w.addJoint({ kind: 'distance', a: 'bob', b: null, anchorA: { x: 1, y: 0 }, anchorB: { x: 0, y: 0 } })
    steps(w, 30)
    // Held at roughly one metre from the anchor.
    expect(Math.hypot(w.getBody('bob')!.position.x, w.getBody('bob')!.position.y)).toBeCloseTo(1, 2)

    w.remove(j)
    steps(w, 60)
    expect(w.getBody('bob')!.position.y).toBeLessThan(-0.5)
  })

  it('removes a rule and stops it firing', () => {
    const w = world()
    const r = w.addRule({ when: { event: 'interval', everySeconds: 0.01 }, then: [{ do: 'score', amount: 1 }] })
    steps(w, 3)
    const scored = w.score()
    expect(scored).toBe(3)
    w.remove(r)
    steps(w, 3)
    expect(w.score()).toBe(scored)
  })

  it('is a silent no-op for an unknown handle and for a body id', () => {
    const w = world()
    w.addBody(circle('ball', 0, 0))
    w.remove('nothing')
    w.remove('ball')                  // a body is removed with removeBody, not remove
    w.remove(undefined as unknown as string)
    expect(w.bodies().map(b => b.id)).toEqual(['ball'])
    expect(w.diagnostics()).toEqual([])
  })

  it('searches fields, then joints, then rules, so one id can only match one table', () => {
    const w = world()
    w.addBody(circle('a', 0, 0, 0.5))
    w.addBody(circle('b', 2, 0, 0.5))
    // A rule claiming the id a joint would generate: the joint table is searched first.
    w.addRule({ id: 'j0', when: { event: 'interval', everySeconds: 1 }, then: [{ do: 'score', amount: 1 }] })
    const j = w.addJoint({ kind: 'distance', a: 'a', b: 'b' })
    expect(j).toBe('j0#2')            // the rule took "j0" first, so the joint is suffixed
    w.remove('j0')                    // no joint by that name, so the rule is removed
    steps(w, 70)
    expect(w.score()).toBe(0)
  })
})

describe('bodies() order', () => {
  it('is creation order, and stays creation order across removals, steps and a round-trip', () => {
    const w = world({ gravity: { x: 0, y: 0 } })
    for (let i = 0; i < 5; i++) w.addBody(box(`b${i}`, i * 3, 0))
    expect(w.bodies().map(b => b.id)).toEqual(['b0', 'b1', 'b2', 'b3', 'b4'])

    // Removal is an order-preserving splice, never swap-with-last (ADR-009).
    w.removeBody('b2')
    expect(w.bodies().map(b => b.id)).toEqual(['b0', 'b1', 'b3', 'b4'])

    steps(w, 10)
    expect(w.bodies().map(b => b.id)).toEqual(['b0', 'b1', 'b3', 'b4'])

    // A new body appends; it does not fill the hole.
    w.addBody(box('later', 20, 0))
    expect(w.bodies().map(b => b.id)).toEqual(['b0', 'b1', 'b3', 'b4', 'later'])

    const reloaded = fromScene(viaJson(w.serialize()))
    expect(reloaded.bodies().map(b => b.id)).toEqual(['b0', 'b1', 'b3', 'b4', 'later'])
  })

  it('getBody follows a body across a removal that shifts its index', () => {
    const w = world({ gravity: { x: 0, y: 0 } })
    w.addBody(box('first', 0, 0))
    w.addBody(box('second', 5, 0))
    w.removeBody('first')
    expect(w.getBody('second')!.position.x).toBe(5)
    expect(w.getBody('first')).toBeUndefined()
  })
})
