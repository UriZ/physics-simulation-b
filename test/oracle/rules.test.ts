/**
 * ORACLE: §4 MUST — "interaction rules as specified by `RuleDesc`: declarative, evaluated inside
 * the core, firing `ruleFired` and applying their actions. **All six actions must work.**"
 *
 * The property is that each action has an effect **observable through the §2 API**, not that the
 * action dispatch reaches a case label. `test/core/rules/evaluate.test.ts` covers the dispatch
 * against a mock context; this file covers the consequence in a running world, which is what the
 * requirement actually says and what `07-domino-rules` depends on.
 *
 * All three `when` kinds are exercised too (`contact`, `sensor`, `interval`), because a rule
 * engine that only wires up contacts type-checks perfectly.
 *
 * **Tolerances**: `applyImpulse` is checked against `dv = J / m` to 1e-9 relative, which is float
 * accumulation over the sub-steps between the impulse and the read. `setMaterial` is checked
 * against an exact density ratio. Everything else is a count or an identity and has no tolerance.
 */
import { describe, expect, it } from 'vitest'
import { box, circle, createWorld, ground, loadScene, log, steps } from './harness'
import type { Scene, SimEvent } from './harness'

const emitted = (events: SimEvent[], name: string): SimEvent[] =>
  events.filter(e => e.type === 'emit' && e.name === name)

describe('ORACLE §4: all six RuleActions have an effect visible through §2', () => {
  it('destroy removes the body, and bodyRemoved says so', () => {
    const w = createWorld()
    const events = log(w)
    w.addBody(ground({ tags: ['ground'] }))
    w.addBody(circle('ball', 0, 1, 0.3, { restitution: 0, friction: 0.5, tags: ['ball'] }))
    w.addRule({
      id: 'r', when: { event: 'contact', a: 'ball', b: 'ground' },
      then: [{ do: 'destroy', target: 'a' }],
    })
    steps(w, 60)

    expect(w.getBody('ball')).toBeUndefined()
    expect(w.bodies().map(b => b.id)).toEqual(['ground'])
    expect(w.stats().bodyCount).toBe(1)
    expect(events.filter(e => e.type === 'bodyRemoved').map(e => e.a)).toEqual(['ball'])
    // And the world keeps stepping cleanly afterwards, which is where a stale contact or island
    // index would surface as a throw or a NaN.
    steps(w, 120)
    expect(Number.isFinite(w.getBody('ground')!.position.y)).toBe(true)
  })

  it('spawn adds a body at the contact point, and bodyAdded says so', () => {
    const w = createWorld()
    const events = log(w)
    w.addBody(ground({ tags: ['ground'] }))
    w.addBody(circle('ball', 0.75, 1, 0.3, { restitution: 0, friction: 0.5, tags: ['ball'] }))
    w.addRule({
      id: 'r', when: { event: 'contact', a: 'ball', b: 'ground' },
      then: [{
        do: 'spawn', at: 'contact',
        body: { shape: { kind: 'circle', radius: 0.2 }, position: { x: 0, y: 0 }, tags: ['spawned'] },
      }],
    })
    steps(w, 60)

    const spawned = w.bodies().filter(b => b.tags.includes('spawned'))
    expect(spawned).toHaveLength(1)
    // `at: 'contact'` means the contact point, which is under the ball and at the ground's
    // surface — not the `{0, 0}` in the desc, which is what a spawn ignoring `at` would use.
    expect(spawned[0].position.x).toBeCloseTo(0.75, 1)
    expect(Math.abs(spawned[0].position.y)).toBeLessThan(0.3)
    expect(events.filter(e => e.type === 'bodyAdded').map(e => e.a))
      .toEqual(['ground', 'ball', spawned[0].id])
    // The spawned body is a real participant: it falls and lands rather than being inert.
    steps(w, 120)
    expect(w.getBody(spawned[0].id)!.position.y).toBeCloseTo(0.2, 1)
  })

  it('applyImpulse changes the velocity by J/m, on the targeted body only', () => {
    const w = createWorld({ gravity: { x: 0, y: 0 } })
    w.addBody(circle('mover', -1, 0, 0.3,
      { velocity: { x: 2, y: 0 }, friction: 0, restitution: 0, tags: ['mover'] }))
    w.addBody(circle('post', 1, 0, 0.3, { static: true, friction: 0, restitution: 0, tags: ['post'] }))
    w.addRule({
      id: 'r', when: { event: 'contact', a: 'mover', b: 'post' },
      then: [{ do: 'applyImpulse', target: 'a', impulse: { x: 0, y: 9 } }],
    })
    const m = w.getBody('mover')!.mass
    steps(w, 60)

    const b = w.getBody('mover')!
    // The rule fires on every sub-step the contact is reported as beginning. With no gravity and
    // no restitution the mover rests against the post, so `contactBegin` fires once and the
    // impulse is applied once: `dv = J / m`.
    expect(b.velocity.y / (9 / m)).toBeCloseTo(1, 9)
    expect(b.velocity.y).toBeGreaterThan(0)
    // Applied at the centre of mass, so it is a pure translation: no spin.
    expect(Math.abs(b.angularVelocity)).toBeLessThan(1e-12)
    // And the static post is unmoved, because every write to it multiplies by a zero inverse
    // mass — the `Infinity * 0` hazard, which would show up as a NaN here.
    const post = w.getBody('post')!
    expect(post.position.x).toBe(1)
    expect(post.mass).toBe(Infinity)
    expect(Number.isFinite(b.position.y)).toBe(true)
  })

  it('setMaterial re-resolves density, restitution and friction, and recomputes mass', () => {
    // Through `loadScene`, because a material *table* is a scene-level thing and `setMaterial`
    // takes a name into it.
    //
    // Note the trap: a body with its own `density` override keeps it. `resolveMaterial` is per
    // field and first *valid* match wins (`factory/state/TRAPS.md`), so a body declared with
    // `density: 1` shows **no mass change at all** when switched to a density-7 material. This
    // test deliberately omits the override, and asserts the override case too so the behaviour is
    // pinned rather than rediscovered.
    const scene = (override: boolean): Scene => ({
      version: 1,
      name: 'setMaterial',
      materials: { heavy: { density: 7, restitution: 0.1, friction: 0.9 } },
      bodies: [
        { shape: { kind: 'box', width: 40, height: 1 }, position: { x: 0, y: -0.5 },
          id: 'ground', static: true, restitution: 0, friction: 0.5, tags: ['ground'] },
        { shape: { kind: 'circle', radius: 0.3 }, position: { x: 0, y: 1 },
          id: 'ball', tags: ['ball'], ...(override ? { density: 1 } : {}) },
      ],
      rules: [{
        id: 'r', when: { event: 'contact', a: 'ball', b: 'ground' },
        then: [{ do: 'setMaterial', target: 'a', material: 'heavy' }],
      }],
    })

    const w = loadScene(scene(false))
    const m0 = w.getBody('ball')!.mass, i0 = w.getBody('ball')!.inertia
    steps(w, 60)
    const b = w.getBody('ball')!
    // Density 7 against the default 1: mass and inertia both scale by exactly 7, since the
    // geometry did not change.
    expect(b.mass / m0).toBeCloseTo(7, 12)
    expect(b.inertia / i0).toBeCloseTo(7, 12)

    const o = loadScene(scene(true))
    const om0 = o.getBody('ball')!.mass
    steps(o, 60)
    expect(o.getBody('ball')!.mass).toBe(om0)       // the body's own density override wins
  })

  it('score accumulates through score(), and only when a rule fires', () => {
    const w = createWorld()
    w.addBody(ground({ tags: ['ground'] }))
    w.addBody(circle('ball', 0, 1, 0.3, { restitution: 0, friction: 0.5, tags: ['ball'] }))
    w.addRule({
      id: 'r', when: { event: 'contact', a: 'ball', b: 'ground' },
      then: [{ do: 'score', amount: 5 }],
    })
    expect(w.score()).toBe(0)
    steps(w, 10)
    expect(w.score()).toBe(0)                       // still falling
    steps(w, 50)
    expect(w.score()).toBe(5)                       // landed once, scored once
    steps(w, 300)
    expect(w.score()).toBe(5)                       // resting, not re-scoring every sub-step
  })

  it('emit reaches an on("emit") subscriber with the authored name', () => {
    // No gravity: the bullet has to still be at the gate's height when it arrives.
    const w = createWorld({ gravity: { x: 0, y: 0 } })
    const events = log(w)
    w.addBody(box('gate', 0, 0, 2, 2, { static: true, sensor: true, tags: ['gate'] }))
    w.addBody(circle('bullet', -4, 0, 0.2,
      { velocity: { x: 5, y: 0 }, tags: ['bullet'] }))
    w.addRule({
      id: 'r', when: { event: 'sensor', a: 'gate', b: 'bullet' },
      then: [{ do: 'emit', name: 'gate-tripped' }],
    })
    steps(w, 200)
    expect(emitted(events, 'gate-tripped')).toHaveLength(1)
    // An unknown name must not be invented.
    expect(emitted(events, 'something-else')).toHaveLength(0)
  })
})

describe('ORACLE §4: the three RuleDesc when kinds all trigger', () => {
  it('fires a contact rule, a sensor rule and an interval rule in one world', () => {
    const w = createWorld()
    const events = log(w)
    w.addBody(ground({ tags: ['ground'] }))
    w.addBody(circle('ball', 0, 1, 0.3, { restitution: 0, friction: 0.5, tags: ['ball'] }))
    w.addBody(box('gate', 4, 1, 2, 2, { static: true, sensor: true, tags: ['gate'] }))
    w.addBody(circle('bullet', 1.5, 1, 0.2,
      { velocity: { x: 6, y: 0 }, restitution: 0, friction: 0, tags: ['bullet'] }))
    w.addRule({ id: 'c', when: { event: 'contact', a: 'ball', b: 'ground' }, then: [{ do: 'emit', name: 'c' }] })
    w.addRule({ id: 's', when: { event: 'sensor', a: 'gate', b: 'bullet' }, then: [{ do: 'emit', name: 's' }] })
    w.addRule({ id: 'i', when: { event: 'interval', everySeconds: 0.5 }, then: [{ do: 'emit', name: 'i' }] })
    steps(w, 200)

    for (const name of ['c', 's', 'i']) {
      expect(emitted(events, name), `the ${name} rule never fired`).not.toHaveLength(0)
    }
    expect(new Set(events.filter(e => e.type === 'ruleFired').map(e => e.ruleId)))
      .toEqual(new Set(['c', 's', 'i']))
  })

  it('a rule removed with remove(handleId) stops firing', () => {
    // `remove` resolves a handle id against fields, joints and rules in order, so a rule handle
    // that collided with a field handle would silently remove the wrong thing.
    const w = createWorld()
    const events = log(w)
    const id = w.addRule({
      when: { event: 'interval', everySeconds: 0.1 }, then: [{ do: 'emit', name: 'tick' }],
    })
    steps(w, 60)
    const before = emitted(events, 'tick').length
    expect(before).toBeGreaterThan(5)
    w.remove(id)
    steps(w, 60)
    expect(emitted(events, 'tick')).toHaveLength(before)
  })

  it('a rule naming a tag no body carries is inert, not an error', () => {
    // Scene JSON is untrusted and §7.3 forbids console output, so a rule that matches nothing
    // must simply never fire.
    const w = createWorld()
    const events = log(w)
    w.addBody(ground({ tags: ['ground'] }))
    w.addBody(circle('ball', 0, 1, 0.3, { restitution: 0, friction: 0.5, tags: ['ball'] }))
    w.addRule({ id: 'ghost', when: { event: 'contact', a: 'nobody', b: 'ground' }, then: [{ do: 'score', amount: 1 }] })
    steps(w, 200)
    expect(w.score()).toBe(0)
    expect(events.filter(e => e.type === 'ruleFired')).toHaveLength(0)
  })
})
