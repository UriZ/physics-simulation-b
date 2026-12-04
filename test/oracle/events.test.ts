/**
 * ORACLE: §2/§4 — "event bus covering every `EventName`", with a correct payload.
 *
 * All eight names in one scene, because the failure mode is a name nothing ever emits: a §2 union
 * member with no producer type-checks perfectly and an app subscribing to it waits forever. The
 * test therefore asserts a **non-zero count for every one of the eight** and then checks each
 * payload field §2 declares for it.
 *
 * **Tolerances**: the only numeric payload is `contactBegin.impulse`, bounded below by zero and
 * above by a generous multiple of `m g h` — see the comment there. Everything else is identity
 * and ordering, which have no tolerance.
 *
 * Two traps this file is built around:
 *
 *  - **Events are queued during a sub-step and flushed at the end of it.** `addBody` and
 *    `removeBody` outside a `step()` queue their event and nothing dispatches it, so a test that
 *    removes a body and then reads the log sees nothing. Every mutation here is followed by a
 *    `step()`.
 *  - **Speculative contacts are not touches.** A manifold exists up to 0.04 m of separation
 *    (ADR-010), so `contactBegin` must fire on *touching* and not on manifold existence. Asserted
 *    by dropping a body from a height and demanding the first `contactBegin` carries a non-zero
 *    impulse and a contact point at the surface, not 4 cm above it.
 */
import { describe, expect, it } from 'vitest'
import { ALL_EVENTS, box, circle, createWorld, ground, log, steps } from './harness'
import type { EventName, SimEvent } from './harness'

/** A scene that produces all eight event names within 150 sub-steps. */
function everything() {
  const w = createWorld()
  const events = log(w)
  w.addBody(ground({ tags: ['ground'] }))
  w.addBody(circle('ball', 0, 1.2, 0.3, { restitution: 0, friction: 0.5, tags: ['ball'] }))
  w.addBody(box('trigger', 5, 1, 2, 2, { static: true, sensor: true, tags: ['trigger'] }))
  // The flier needs a bounce for `contactEnd` to be reachable at all: at restitution 0 it slides
  // along the ground and its contact never ends, so eight-of-eight coverage would be seven.
  w.addBody(circle('flier', 2, 1, 0.2,
    { velocity: { x: 6, y: 0 }, restitution: 0.4, friction: 0.5, tags: ['flier'] }))
  w.addRule({
    id: 'r-contact', when: { event: 'contact', a: 'ball', b: 'ground' },
    then: [{ do: 'score', amount: 3 }, { do: 'emit', name: 'landed' }],
  })
  w.addRule({
    id: 'r-sensor', when: { event: 'sensor', a: 'trigger', b: 'flier' },
    then: [{ do: 'emit', name: 'tripped' }],
  })
  w.addRule({
    id: 'r-interval', when: { event: 'interval', everySeconds: 0.25 },
    then: [{ do: 'emit', name: 'tick' }],
  })
  return { w, events }
}

const of = (events: SimEvent[], type: EventName): SimEvent[] => events.filter(e => e.type === type)

describe('ORACLE §2: every EventName fires, with the payload §2 declares', () => {
  it('produces all eight names in one 150-sub-step scene', () => {
    const { w, events } = everything()
    steps(w, 150)
    // `bodyRemoved` needs a removal, and a removal needs a following `step()` to flush: the bus
    // queues during a sub-step and dispatches at the end of it, so `removeBody` on its own
    // produces nothing observable.
    w.removeBody('flier')
    expect(of(events, 'bodyRemoved')).toHaveLength(0)
    w.step()

    const counts = Object.fromEntries(ALL_EVENTS.map(n => [n, of(events, n).length]))
    for (const name of ALL_EVENTS) {
      expect(counts[name], `no ${name} was ever dispatched`).toBeGreaterThan(0)
    }
    expect(counts.bodyAdded).toBe(4)
    expect(counts.bodyRemoved).toBe(1)
    expect(w.score()).toBe(3)
  })

  it('contactBegin carries a, b, point, normal and a non-zero impulse', () => {
    const w = createWorld()
    const events = log(w)
    w.addBody(ground())
    w.addBody(box('crate', 0, 2, 1, 1, { restitution: 0, friction: 0.5 }))
    steps(w, 120)

    const begun = of(events, 'contactBegin')
    expect(begun).toHaveLength(1)
    const e = begun[0]
    expect(new Set([e.a, e.b])).toEqual(new Set(['ground', 'crate']))
    // The normal is `a -> b` and the ground is A here, so it points up out of the ground.
    expect(e.normal!.x).toBeCloseTo(0, 12)
    expect(e.normal!.y).toBeCloseTo(1, 12)
    expect(Math.hypot(e.normal!.x, e.normal!.y)).toBeCloseTo(1, 12)

    // Touching, not speculative. The contact point must be at the ground's top face
    // (`y = 0`) within one slop, *not* up to `COLLIDE.speculativeMargin = 0.04 m` above it —
    // which is what `contactBegin` firing on manifold existence rather than on touching would
    // give. Measured -0.0144 m: the crate has already closed the gap and overlaps slightly.
    expect(e.point!.y).toBeLessThan(0.005)
    expect(e.point!.y).toBeGreaterThan(-0.05)

    // A real impulse was exchanged. Lower bound 0: a zero impulse means the event fired on a
    // manifold that carried no force. Upper bound `4 m g h`: the crate fell 1.5 m, arriving at
    // 5.4 m/s, so a single sub-step's normal impulse is around `m dv = 5.6 N s` — measured
    // 5.559. The bound is loose on purpose because the exact figure depends on which sub-step
    // the contact is first reported in, and tight enough to reject a nonsense magnitude.
    const m = w.getBody('crate')!.mass
    expect(e.impulse!).toBeGreaterThan(0)
    expect(e.impulse!).toBeLessThan(4 * m * Math.sqrt(2 * 9.81 * 1.5))
  })

  it('a speculative manifold does not fire contactBegin (ADR-010)', () => {
    // **Found by mutation.** `if (cp.sep <= 0 || cp.jn !== 0) touching = true` replaced by an
    // unconditional `touching = true` — i.e. firing on manifold *existence* — survives the
    // assertion above, because a crate dropped from 1.5 m is closing at 0.09 m per sub-step and
    // is already overlapping on the first sub-step a manifold exists. The gap has to be small and
    // the approach slow for the speculative band to be visible at all.
    //
    // A 0.015 m gap, released from rest: under the 0.02 m the broadphase can see at zero relative
    // velocity (`factory/state/TRAPS.md` — at exactly 0.02 m it is a coin flip on float
    // rounding), and 2.7x under `COLLIDE.speculativeMargin`, so a manifold exists from the first
    // sub-step with a positive separation.
    //
    //   | tree | fires at sub-step | point.y | impulse |
    //   |---|---|---|---|
    //   | shipped | 3 | +0.00341 | 0.0810 |
    //   | fires on manifold existence | 1 | +0.00750 | **0** |
    //
    // The zero impulse is the tell: `07-domino-rules` would score on a domino that is still
    // 7.5 mm away and has received no force at all.
    const w = createWorld()
    const at: number[] = []
    const events = log(w)
    w.on('contactBegin', () => { at.push(w.stats().steps) })
    w.addBody(ground())
    w.addBody(box('crate', 0, 0.515, 1, 1, { restitution: 0, friction: 0.5 }))
    steps(w, 30)

    const begun = of(events, 'contactBegin')
    expect(begun).toHaveLength(1)
    expect(at[0]).toBeGreaterThan(1)
    expect(begun[0].impulse!).toBeGreaterThan(0)
  })

  it('contactEnd fires once per ended contact and carries both ids', () => {
    const w = createWorld({ gravity: { x: 0, y: 0 } })
    const events = log(w)
    w.addBody(circle('a', -1, 0, 0.3, { velocity: { x: 3, y: 0 }, restitution: 1, friction: 0 }))
    w.addBody(circle('b', 1, 0, 0.3, { restitution: 1, friction: 0 }))
    steps(w, 200)

    expect(of(events, 'contactBegin')).toHaveLength(1)
    const ended = of(events, 'contactEnd')
    expect(ended).toHaveLength(1)
    expect(new Set([ended[0].a, ended[0].b])).toEqual(new Set(['a', 'b']))
    // `contactEnd` has no point or normal: the contact no longer exists, so there is nowhere to
    // report. Asserted so an implementation cannot start inventing one.
    expect(ended[0].point).toBeUndefined()
    expect(ended[0].normal).toBeUndefined()
    // Ordering: begin strictly before end.
    expect(events.findIndex(e => e.type === 'contactBegin'))
      .toBeLessThan(events.findIndex(e => e.type === 'contactEnd'))
  })

  it('a pile falling asleep does not end its contacts', () => {
    // A sleeping pile produces no constraints at all, so a naive contact diff fires `contactEnd`
    // for every contact in the pile the moment it settles and `contactBegin` again when it is
    // nudged — which would make `07-domino-rules` re-score every time. Asserted here because it
    // is an *event* property, observable only through this surface.
    const w = createWorld()
    const events = log(w)
    w.addBody(ground())
    for (let k = 0; k < 5; k++) {
      w.addBody(box(`s${k}`, 0, 0.5 + k, 1, 1, { restitution: 0, friction: 0.5 }))
    }
    steps(w, 300)
    expect(w.bodies().filter(b => b.asleep).length).toBe(5)
    const beganWhileSettling = of(events, 'contactBegin').length
    const endedWhileSettling = of(events, 'contactEnd').length
    expect(beganWhileSettling).toBeGreaterThanOrEqual(5)
    expect(endedWhileSettling).toBe(0)

    // 600 more sub-steps of a sleeping pile: no new events of any kind.
    const before = events.length
    steps(w, 600)
    expect(events.length).toBe(before)
  })

  it('sensorEnter and sensorExit fire with the sensor as a, and exert no impulse', () => {
    const w = createWorld({ gravity: { x: 0, y: 0 } })
    const events = log(w)
    w.addBody(box('gate', 0, 0, 2, 2, { static: true, sensor: true, tags: ['gate'] }))
    w.addBody(circle('bullet', -4, 0, 0.2, { velocity: { x: 5, y: 0 }, tags: ['bullet'] }))
    steps(w, 200)

    const enter = of(events, 'sensorEnter'), exit = of(events, 'sensorExit')
    expect(enter).toHaveLength(1)
    expect(exit).toHaveLength(1)
    expect(enter[0].a).toBe('gate')          // the sensor is always `a`
    expect(enter[0].b).toBe('bullet')
    expect(exit[0].a).toBe('gate')
    expect(exit[0].b).toBe('bullet')
    expect(events.indexOf(enter[0])).toBeLessThan(events.indexOf(exit[0]))

    // §4: "sensors never exert or receive contact impulses". The bullet's velocity must be
    // untouched to the last bit — a sensor that leaked even a tiny impulse would show here as a
    // sixteenth-digit change, which `Object.is` sees and a `toBeCloseTo` would not.
    const b = w.getBody('bullet')!
    expect(Object.is(b.velocity.x, 5)).toBe(true)
    expect(Object.is(b.velocity.y, 0)).toBe(true)
    expect(Object.is(b.angularVelocity, 0)).toBe(true)
    // And no contact events at all: a sensor overlap is not a contact.
    expect(of(events, 'contactBegin')).toHaveLength(0)
  })

  it('ruleFired carries the rule id and precedes the actions it explains', () => {
    const { w, events } = everything()
    steps(w, 150)
    const fired = of(events, 'ruleFired')
    expect(fired.length).toBeGreaterThan(0)
    for (const e of fired) {
      expect(['r-contact', 'r-sensor', 'r-interval']).toContain(e.ruleId)
    }
    // The contact rule's `ruleFired` must come before the `emit` it produced, so a log reader can
    // attribute an effect to its cause.
    const landed = events.findIndex(e => e.type === 'emit' && e.name === 'landed')
    const cause = events.findIndex(e => e.type === 'ruleFired' && e.ruleId === 'r-contact')
    expect(cause).toBeGreaterThanOrEqual(0)
    expect(cause).toBeLessThan(landed)
    // A contact rule names its two bodies; an interval rule has none to name.
    expect(events[cause].a).toBeDefined()
    const interval = events.find(e => e.type === 'ruleFired' && e.ruleId === 'r-interval')!
    expect(interval.a).toBeUndefined()
    expect(interval.b).toBeUndefined()
  })

  it('emit carries the author name, and interval rules fire on a fixed period', () => {
    const { w, events } = everything()
    steps(w, 150)
    expect(new Set(of(events, 'emit').map(e => e.name)))
      .toEqual(new Set(['tick', 'tripped', 'landed']))

    // The period, measured on its own world so the sub-step numbers are not confounded by the
    // other two rules.
    const t = createWorld()
    const ticks: number[] = []
    t.on('emit', () => { ticks.push(t.stats().steps) })
    t.addRule({ when: { event: 'interval', everySeconds: 0.25 }, then: [{ do: 'emit', name: 'tick' }] })
    steps(t, 150)
    // `everySeconds: 0.25` is 15 sub-steps at `h = 1/60`, and the ticks land on sub-steps
    // **16, 31, 46, ...** — period exactly 15, first one one sub-step "late". Same arithmetic as
    // sleeping (`factory/state/TRAPS.md`): fifteen additions of 1/60 do not reach 0.25 from
    // below, so the sixteenth is the first to cross it. An oracle computing `2.5 / 0.25 = 10`
    // reads that as an off-by-one bug; it is a float-accumulation fact, and the period is what
    // actually matters. Asserted exactly, not approximately: the interval timer is part of the
    // serialised state and a drifting period is a round-trip divergence waiting to happen.
    const period = 15
    expect(ticks).toHaveLength(9)
    for (const [k, at] of ticks.entries()) expect(at).toBe(period + 1 + k * period)
  })

  it('on() returns a working unsubscribe, and a throwing listener cannot stop the step', () => {
    const w = createWorld()
    w.addBody(ground())
    let seen = 0
    const off = w.on('contactBegin', () => { seen++ })
    // §7.3: a listener that throws must not take the world down or reach the console. The
    // guarantee belongs to the bus; asserted here because the app will subscribe from React.
    w.on('contactBegin', () => { throw new Error('listener blew up') })
    w.addBody(box('crate', 0, 2, 1, 1, { restitution: 0, friction: 0.5 }))
    steps(w, 120)
    expect(seen).toBe(1)
    expect(w.getBody('crate')!.asleep).toBe(true)

    off()
    off()                                   // idempotent
    w.addBody(box('crate2', 3, 2, 1, 1, { restitution: 0, friction: 0.5 }))
    steps(w, 120)
    expect(seen).toBe(1)                    // unsubscribed, so the second landing is not counted
  })
})
