/**
 * Sensors: excluded at pipeline step 5 and nowhere else.
 *
 * A sensor has mass, integrates and falls; it is broadphased and narrowphased; it is never
 * islanded and never solved. The strongest available statement of "never exerts or receives a
 * contact impulse" is not an assertion about an impulse count — it is that a body falling through
 * a sensor is **bit-identical** to the same body falling through empty space, which is what the
 * first test measures.
 */
import { describe, expect, it } from 'vitest'
import { box, circle, ground, log, steps, world } from './harness'

/** A ball dropped past `y = 2`, with and without a sensor plate in the way. */
const trajectory = (withSensor: boolean): { y: number; vy: number; events: string[] } => {
  const w = world()
  w.addBody(ground('ground', { restitution: 0 }))
  if (withSensor) {
    w.addBody(box('zone', 0, 2, 2, 0.5, { static: true, sensor: true, tags: ['zone'] }))
  }
  w.addBody(circle('ball', 0, 5, 0.25, { tags: ['ball'], restitution: 0 }))
  const events = log(w)
  steps(w, 90)
  const b = w.getBody('ball')!
  return {
    y: b.position.y,
    vy: b.velocity.y,
    events: events.all.filter(e => e.type.startsWith('sensor')).map(e => `${e.type}:${e.a}:${e.b}`),
  }
}

describe('sensors never receive or exert a contact impulse', () => {
  it('a ball falls through a sensor bit-identically to falling through nothing', () => {
    const withSensor = trajectory(true)
    const without = trajectory(false)
    expect(Object.is(withSensor.y, without.y)).toBe(true)
    expect(Object.is(withSensor.vy, without.vy)).toBe(true)
    // And the sensor did report the traverse, so the comparison is not vacuous.
    expect(withSensor.events).toEqual(['sensorEnter:zone:ball', 'sensorExit:zone:ball'])
    expect(without.events).toEqual([])
  })

  it('a sensor and a solid body in the same position behave completely differently', () => {
    const solid = world()
    solid.addBody(box('plate', 0, 2, 2, 0.5, { static: true }))
    solid.addBody(circle('ball', 0, 3, 0.25, { restitution: 0 }))
    steps(solid, 90)
    // The solid plate stops the ball on its surface.
    expect(solid.getBody('ball')!.position.y).toBeGreaterThan(2.2)

    const sensor = world()
    sensor.addBody(box('plate', 0, 2, 2, 0.5, { static: true, sensor: true }))
    sensor.addBody(circle('ball', 0, 3, 0.25, { restitution: 0 }))
    steps(sensor, 90)
    expect(sensor.getBody('ball')!.position.y).toBeLessThan(0)
  })

  it('a dynamic sensor has mass, integrates and falls', () => {
    const w = world()
    const id = w.addBody(circle('probe', 0, 10, 0.5, { sensor: true }))
    expect(w.getBody(id)!.mass).toBeGreaterThan(0)
    expect(Number.isFinite(w.getBody(id)!.mass)).toBe(true)
    steps(w, 60)
    expect(w.getBody(id)!.position.y).toBeLessThan(10 - 0.4)
    expect(w.getBody(id)!.velocity.y).toBeLessThan(-9)
  })
})

describe('sensorEnter / sensorExit', () => {
  it('fires once each across a full traverse, with the overlap point and normal', () => {
    const w = world()
    w.addBody(box('zone', 0, 2, 2, 0.5, { static: true, sensor: true }))
    w.addBody(circle('ball', 0, 5, 0.25))
    const events = log(w)
    steps(w, 90)

    const enters = events.of('sensorEnter')
    const exits = events.of('sensorExit')
    expect(enters.length).toBe(1)
    expect(exits.length).toBe(1)
    expect(enters[0].a).toBe('zone')
    expect(enters[0].b).toBe('ball')
    expect(enters[0].point).toBeDefined()
    expect(enters[0].normal).toBeDefined()
    // An exit names the pair only: the bodies are no longer in contact, so there is no point.
    expect(exits[0]).toEqual({ type: 'sensorExit', a: 'zone', b: 'ball' })
    // Enter precedes exit.
    const types = events.types()
    expect(types.indexOf('sensorEnter')).toBeLessThan(types.indexOf('sensorExit'))
  })

  it('does not fire on a speculative overlap: the shapes must actually overlap', () => {
    // Separated by a hair less than the broadphase fattening, so a manifold is produced and
    // `sep > 0`. No gravity, so the gap is held open.
    const w = world({ gravity: { x: 0, y: 0 } })
    w.addBody(box('zone', 0, 0, 1, 1, { static: true, sensor: true }))
    w.addBody(circle('ball', 0, 0.5 + 0.5 + 0.01, 0.5))
    const events = log(w)
    steps(w, 10)
    expect(events.all.filter(e => e.type.startsWith('sensor'))).toEqual([])
  })

  it('drives a sensor rule, which binds when.a to the sensor', () => {
    const w = world()
    w.addBody(box('zone', 0, 2, 2, 0.5, { static: true, sensor: true, tags: ['zone'] }))
    w.addBody(circle('ball', 0, 5, 0.25, { tags: ['ball'] }))
    w.addRule({
      id: 'scored',
      when: { event: 'sensor', a: 'zone', b: 'ball' },
      then: [{ do: 'score', amount: 10 }, { do: 'emit', name: 'through' }],
    })
    const events = log(w)
    steps(w, 90)
    expect(w.score()).toBe(10)
    expect(events.of('ruleFired')).toEqual([
      { type: 'ruleFired', ruleId: 'scored', a: 'zone', b: 'ball' },
    ])
    expect(events.of('emit')).toEqual([{ type: 'emit', name: 'through' }])
  })

  it('a contact rule never sees a sensor pair, and a sensor rule never sees a contact', () => {
    const w = world()
    w.addBody(ground('ground', { tags: ['floor'], restitution: 0 }))
    w.addBody(box('zone', 0, 2, 2, 0.5, { static: true, sensor: true, tags: ['floor'] }))
    w.addBody(circle('ball', 0, 5, 0.25, { tags: ['ball'], restitution: 0 }))
    // Both rules match the same tag pair; only the event kind separates them.
    w.addRule({ id: 'contactRule', when: { event: 'contact', a: 'ball', b: 'floor' }, then: [] })
    w.addRule({ id: 'sensorRule', when: { event: 'sensor', a: 'floor', b: 'ball' }, then: [] })
    const events = log(w)
    steps(w, 120)

    const fired = events.of('ruleFired')
    // The sensor plate fired the sensor rule; the ground fired the contact rule. Neither crossed.
    expect(fired.map(e => `${e.ruleId}:${e.a}:${e.b}`)).toEqual([
      'sensorRule:zone:ball', 'contactRule:ball:ground',
    ])
  })
})
