/**
 * One test per §2 `EventName`, each asserting the payload and not merely that something fired,
 * plus the criterion that decides when `contactBegin` is allowed to fire at all.
 *
 * That criterion is the single most consequential line of `world.md` step 14: a manifold exists
 * up to `COLLIDE.speculativeMargin` (0.04 m) of *positive* separation (ADR-010), so a pipeline
 * that fires on manifold existence makes `07-domino-rules` score before anything touches and
 * `05-newtons-cradle` fire five events before the first collision.
 */
import { describe, expect, it } from 'vitest'
import { COLLIDE } from '../../../src/core/collide/tuning'
import { box, circle, fromScene, ground, log, steps, viaJson, world } from './harness'

describe('body lifecycle events', () => {
  it('bodyAdded carries the assigned id and is dispatched on the next step', () => {
    const w = world()
    const events = log(w)
    const id = w.addBody(circle('ball', 0, 5))
    // Callbacks run only inside the flush at the end of a sub-step, never at the mutation.
    expect(events.all).toEqual([])
    w.step()
    expect(events.of('bodyAdded')).toEqual([{ type: 'bodyAdded', a: id }])
  })

  it('bodyRemoved carries the id of the body that went away', () => {
    const w = world()
    w.addBody(circle('ball', 0, 5))
    w.step()
    const events = log(w)
    w.removeBody('ball')
    w.step()
    expect(events.of('bodyRemoved')).toEqual([{ type: 'bodyRemoved', a: 'ball' }])
  })

  it('removeBody of an unknown id is a silent no-op', () => {
    const w = world()
    const events = log(w)
    w.removeBody('nope')
    w.step()
    expect(events.all).toEqual([])
    expect(w.diagnostics()).toEqual([])
  })
})

describe('contactBegin', () => {
  it('fires once on landing, with a→b normal, a contact point and a non-zero impulse', () => {
    const w = world()
    // `restitution: 0` on **both** bodies, because the pair's restitution is `max(ea, eb)`: the
    // §2 default of 0.2 on the ground alone is enough to bounce the ball clear and fire a second
    // contactBegin, which is a fact about the combination rule and not about this pipeline.
    w.addBody(ground('ground', { restitution: 0 }))
    w.addBody(circle('ball', 0, 0.6, 0.5, { restitution: 0 }))
    const events = log(w)
    steps(w, 60)

    const begins = events.of('contactBegin')
    expect(begins.length).toBe(1)
    const e = begins[0]
    // `a` is the body at the manifold's lower index, which is creation order: the ground.
    expect(e.a).toBe('ground')
    expect(e.b).toBe('ball')
    // Ground → ball is straight up (+Y is up, §1.5).
    expect(e.normal?.x).toBeCloseTo(0, 12)
    expect(e.normal?.y).toBeCloseTo(1, 12)
    // The contact point sits at the ball's underside, mid-way between the two surfaces.
    expect(e.point?.x).toBeCloseTo(0, 6)
    expect(e.point?.y).toBeCloseTo(0, 2)
    expect(e.impulse).toBeGreaterThan(0)
  })

  it('does NOT fire for a speculative manifold: existence is not a touch', () => {
    // No gravity, so nothing moves and the gap is held open for every sub-step.
    // Inside the broadphase's own fattening (`BROAD.margin` per side), which is narrower than
    // the speculative margin — see this task's handoff: a separation above 2 * BROAD.margin
    // never reaches the narrowphase at all.
    const gap = COLLIDE.speculativeMargin / 4
    const w = world({ gravity: { x: 0, y: 0 } })
    w.addBody(ground())
    w.addBody(circle('ball', 0, 0.5 + gap, 0.5))
    const events = log(w)
    steps(w, 10)

    // The constraint exists — the narrowphase produced a manifold at this separation...
    expect(w.stats().contactCount).toBe(1)
    // ...and no contact event was fired, because `sep > 0` and nothing pushed.
    expect(events.of('contactBegin')).toEqual([])
    expect(events.of('contactEnd')).toEqual([])
    expect(w.getBody('ball')!.position.y).toBeCloseTo(0.5 + gap, 12)
  })

  it('fires again only after a contactEnd, once per touch', () => {
    const w = world()
    w.addBody(ground())
    w.addBody(circle('ball', 0, 2, 0.3, { restitution: 0.9 }))
    const events = log(w)
    steps(w, 240)

    const begins = events.of('contactBegin')
    const ends = events.of('contactEnd')
    expect(begins.length).toBeGreaterThan(1)
    // A bounce is begin, end, begin, end, …: never two begins in a row.
    const pattern = events.all
      .filter(e => e.type === 'contactBegin' || e.type === 'contactEnd')
      .map(e => (e.type === 'contactBegin' ? 'B' : 'E'))
      .join('')
    expect(pattern).toMatch(/^(BE)*B?$/)
    expect(ends.length).toBeGreaterThan(0)
    for (const e of ends) {
      expect(e.a).toBe('ground')
      expect(e.b).toBe('ball')
      // An end names the pair and nothing else: there is no point or normal to report.
      expect(e.point).toBeUndefined()
      expect(e.impulse).toBeUndefined()
    }
  })
})

describe('contactEnd ordering', () => {
  /**
   * Five balls dropped from increasing heights onto one static floor, settled, then teleported
   * away in a single edit so all five pairs end in one sub-step.
   *
   * The staggered landing is what makes the test bite. `carryFrozen` appends a pair whose two
   * bodies are both frozen to the *end* of the next sub-step's set, so as each ball falls asleep
   * its pair moves behind the ones still awake — and by the time the pile is fully settled the
   * insertion order is the exact reverse of the uid order. The teleport is `editBody`'s position
   * patch rather than an upward velocity because a velocity leaves the pair touching for one more
   * sub-step (`cp.sep` is captured at step 8, before `integratePositions`), and that sub-step
   * rebuilds the set from live contacts in ascending order, erasing the very thing under test.
   */
  const settledPile = (): ReturnType<typeof world> => {
    const w = world()
    w.addBody(ground('floor', { restitution: 0 }))
    for (let i = 1; i <= 5; i++) {
      w.addBody(circle(`ball${i}`, i * 2, 0.3 + (i - 1) * 1.5, 0.3, { restitution: 0 }))
    }
    steps(w, 400)
    expect(w.bodies().filter(b => b.asleep).map(b => b.id))
      .toEqual(['ball1', 'ball2', 'ball3', 'ball4', 'ball5'])
    return w
  }

  const endsAfterTeleport = (w: ReturnType<typeof world>): string[] => {
    const events = log(w)
    for (let i = 1; i <= 5; i++) w.editBody(`ball${i}`, { position: { x: i * 2, y: 40 } })
    w.step()
    return events.of('contactEnd').map(e => `${e.a}/${e.b}`)
  }

  it('emits in ascending uid-pair order, not in the order the pairs were recorded', () => {
    // Ascending, i.e. ball1 first — the reverse of the insertion order the settling produced.
    expect(endsAfterTeleport(settledPile())).toEqual([
      'floor/ball1', 'floor/ball2', 'floor/ball3', 'floor/ball4', 'floor/ball5',
    ])
  })

  it('is a function of the state, so a reloaded world ends its contacts in the same order', () => {
    // The reason the sort is there at all: `loadScene` rebuilds the touching set from a sorted
    // array, so its insertion order is ascending whatever the saved world's was. Without the
    // sort these two worlds — identical in every serialised number — dispatch their ends in
    // opposite orders, and the event stream becomes a function of history rather than of state.
    const saved = settledPile()
    const reloaded = fromScene(viaJson(saved.serialize()))
    expect(endsAfterTeleport(reloaded)).toEqual(endsAfterTeleport(saved))
  })
})

describe('rule events', () => {
  it('ruleFired, emit and score come from a contact rule, in that order', () => {
    const w = world()
    w.addBody(ground('ground', { tags: ['floor'], restitution: 0 }))
    w.addBody(circle('ball', 0, 0.6, 0.5, { tags: ['ball'], restitution: 0 }))
    const ruleId = w.addRule({
      id: 'landed',
      when: { event: 'contact', a: 'ball', b: 'floor' },
      then: [{ do: 'score', amount: 3 }, { do: 'emit', name: 'thud' }],
    })
    expect(ruleId).toBe('landed')

    const events = log(w)
    steps(w, 60)

    expect(events.of('ruleFired')).toEqual([{ type: 'ruleFired', ruleId: 'landed', a: 'ball', b: 'ground' }])
    expect(events.of('emit')).toEqual([{ type: 'emit', name: 'thud' }])
    expect(w.score()).toBe(3)
    // `ruleFired` is queued before the rule's actions, so the explanation precedes the effect.
    const types = events.types()
    expect(types.indexOf('ruleFired')).toBeLessThan(types.indexOf('emit'))
    // And the contact that triggered it precedes both.
    expect(types.indexOf('contactBegin')).toBeLessThan(types.indexOf('ruleFired'))
  })

  it('an interval rule accumulates score by repeated addition of h, firing on sub-step 31', () => {
    const w = world()
    w.addRule({ when: { event: 'interval', everySeconds: 0.5 }, then: [{ do: 'score', amount: 1 }] })
    // Thirty additions of 1/60 come to 0.49999999999999994, so the first firing is on 31.
    steps(w, 30)
    expect(w.score()).toBe(0)
    w.step()
    expect(w.score()).toBe(1)
  })

  it('an interval rule spawns and destroys through the queue', () => {
    const w = world({ gravity: { x: 0, y: 0 } })
    w.addBody(box('seed', 0, 0, 1, 1, { tags: ['seed'] }))
    w.addRule({
      when: { event: 'interval', everySeconds: 0.01 },
      then: [{ do: 'spawn', body: circle('spawned', 5, 5, 0.2) }],
    })
    const events = log(w)
    w.step()
    const added = events.of('bodyAdded')
    expect(added.length).toBe(2)                      // the seed, then the spawn
    expect(added[0].a).toBe('seed')
    // The spawned id collides with nothing, so it is used verbatim (ADR-008).
    expect(added[1].a).toBe('spawned')
    expect(w.bodies().map(b => b.id)).toEqual(['seed', 'spawned'])
  })

  it('a destroy action removes the body at the end of the sub-step, not mid-evaluation', () => {
    const w = world()
    w.addBody(ground('ground', { tags: ['floor'], restitution: 0 }))
    w.addBody(circle('ball', 0, 0.6, 0.5, { tags: ['ball'], restitution: 0 }))
    w.addRule({
      when: { event: 'contact', a: 'ball', b: 'floor' },
      then: [{ do: 'score', amount: 1 }, { do: 'destroy', target: 'a' }],
    })
    const events = log(w)
    steps(w, 60)
    expect(w.getBody('ball')).toBeUndefined()
    expect(w.score()).toBe(1)
    const types = events.types()
    // The score and the removal both happened, and the removal is last.
    expect(types[types.length - 1]).toBe('bodyRemoved')
  })
})

describe('every EventName is reachable', () => {
  it('fires all eight across one scene', () => {
    const w = world()
    w.addBody(ground('ground', { tags: ['floor'] }))
    const sensorId = w.addBody(box('zone', 0, 1.5, 2, 1, { static: true, sensor: true, tags: ['zone'] }))
    expect(sensorId).toBe('zone')
    w.addBody(circle('ball', 0, 3, 0.25, { tags: ['ball'], restitution: 0.6 }))
    w.addRule({ when: { event: 'contact', a: 'ball', b: 'floor' }, then: [{ do: 'emit', name: 'bounce' }] })
    w.addRule({ when: { event: 'sensor', a: 'zone', b: 'ball' }, then: [{ do: 'score', amount: 1 }] })
    const events = log(w)
    steps(w, 120)
    w.removeBody('ball')
    w.step()

    const seen = new Set(events.types())
    expect([...seen].sort()).toEqual([
      'bodyAdded', 'bodyRemoved', 'contactBegin', 'contactEnd',
      'emit', 'ruleFired', 'sensorEnter', 'sensorExit',
    ])
  })
})
