/**
 * §3: `serialize()` → `loadScene()`, exact at t0 and exact 120 steps later.
 *
 * This is the hardest requirement in the core, and it fails in two distinct ways that look
 * nothing alike. The *visible* failure is a position that differs immediately. The expensive one
 * is a round-trip that matches at t0 and diverges a hundred steps later, because something
 * invisible — the warm-start cache, a joint impulse, a sleep timer, the touching set — was not
 * carried. Every test here that steps *after* reloading is testing for that second kind.
 */
import { describe, expect, it } from 'vitest'
import type { BodyDesc, Scene } from '../../../src/core/index'
import type { WorldInternal } from '../../../src/core/index'
import { H, box, circle, fromScene, ground, log, snapshot, steps, viaJson, world } from './harness'

/** A scene with one of everything: contacts, a joint, a field, a rule, a sensor and tags. */
function build(seed = 5): WorldInternal {
  const w = world({ seed })
  w.addBody(ground('floor', { tags: ['floor'], friction: 0.4 }))
  for (let i = 0; i < 4; i++) {
    w.addBody(box(`crate${i}`, 0.02 * i, 0.5 + i * 1.02, 1, 1, { tags: ['crate'], restitution: 0.1 }))
  }
  w.addBody(circle('ball', 3, 2, 0.4, { tags: ['ball'], restitution: 0.6 }))
  w.addBody(circle('bob', 6, 3, 0.2, { tags: ['bob'] }))
  // An off-centre polygon: its origin is NOT its centre of mass, which is the case where
  // re-deriving the COM on load costs an ULP (T002).
  w.addBody({
    shape: { kind: 'polygon', points: [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 1 }] },
    position: { x: -6, y: 4 },
    id: 'wedge',
    angle: 0.37,
    tags: ['wedge'],
  })
  w.addBody(box('zone', 3, 0.75, 1.5, 1.5, { static: true, sensor: true, tags: ['zone'] }))
  w.addJoint({ kind: 'distance', a: 'bob', b: null, anchorA: { x: 6, y: 3 }, anchorB: { x: 6, y: 5 } })
  w.addField({ kind: 'drag', linear: 0.05, region: { kind: 'circle', center: { x: 0, y: 0 }, radius: 50 } })
  w.addRule({ when: { event: 'contact', a: 'ball', b: 'floor' }, then: [{ do: 'score', amount: 2 }] })
  w.addRule({ when: { event: 'sensor', a: 'zone', b: 'ball' }, then: [{ do: 'score', amount: 5 }] })
  w.addRule({ when: { event: 'interval', everySeconds: 0.35 }, then: [{ do: 'emit', name: 'tick' }] })
  return w
}

describe('serialize / loadScene round-trip', () => {
  it('is bit-identical at t0 and after 120 further steps', () => {
    const a = build()
    steps(a, 90)
    const b = fromScene(viaJson(a.serialize()))

    expect(snapshot(b)).toBe(snapshot(a))
    expect(b.score()).toBe(a.score())
    expect(b.stats().steps).toBe(a.stats().steps)

    for (let i = 0; i < 120; i++) { a.step(); b.step() }
    expect(snapshot(b)).toBe(snapshot(a))
    expect(b.score()).toBe(a.score())
    // Serialising both again must give the same bytes, which also covers the state block itself:
    // the warm-start cache, the joint impulses, the sleep timers and the touching sets.
    expect(JSON.stringify(b.serialize())).toBe(JSON.stringify(a.serialize()))
  })

  it('is exact for an off-centre polygon, whose origin is not its centre of mass', () => {
    const a = build()
    steps(a, 40)
    const b = fromScene(viaJson(a.serialize()))
    const pa = a.getBody('wedge')!, pb = b.getBody('wedge')!
    // `Object.is`, not `toBeCloseTo`: an ULP of drift here is the whole defect.
    expect(Object.is(pa.position.x, pb.position.x)).toBe(true)
    expect(Object.is(pa.position.y, pb.position.y)).toBe(true)
    expect(Object.is(pa.angle, pb.angle)).toBe(true)
    for (let i = 0; i < 60; i++) { a.step(); b.step() }
    expect(Object.is(a.getBody('wedge')!.position.y, b.getBody('wedge')!.position.y)).toBe(true)
  })

  it('carries sleep state and sleep timers, so a settled pile stays settled', () => {
    const a = build()
    steps(a, 600)
    const sleepers = a.bodies().filter(x => x.asleep).map(x => x.id)
    expect(sleepers.length).toBeGreaterThan(0)

    const before = a.serialize()
    const b = fromScene(viaJson(before))
    expect(b.bodies().filter(x => x.asleep).map(x => x.id)).toEqual(sleepers)
    expect(b.serialize().state!.bodies.map(x => x.sleepTimer))
      .toEqual(before.state!.bodies.map(x => x.sleepTimer))
    // A reloaded sleeper must not be woken by the load itself, and must not drift.
    steps(b, 60)
    expect(b.bodies().filter(x => x.asleep).map(x => x.id)).toEqual(sleepers)
    expect(snapshot(b)).toBe(snapshot(a))
  })

  it('carries the touching sets, so a reload does not re-fire contactBegin or re-score', () => {
    const a = build()
    steps(a, 120)
    const scored = a.score()
    expect(scored).toBeGreaterThan(0)

    const b = fromScene(viaJson(a.serialize()))
    const events = log(b)
    b.step()
    // Every contact that was already touching stays touching: no begin, and no rule re-fires.
    expect(events.of('contactBegin')).toEqual([])
    expect(events.of('sensorEnter')).toEqual([])
    expect(events.of('ruleFired').filter(e => e.a !== undefined)).toEqual([])
    expect(b.score()).toBe(scored)
  })

  it('carries the touching set of an awake contact, which is the case a sleeping pile hides', () => {
    // The previous test round-trips a pile that has already fallen asleep, and a sleeping pile
    // produces no contacts at all — so an implementation that dropped the touching set entirely
    // would still fire nothing on the first step after the load. This one saves while the
    // contact is awake and live, which is the state the set actually has to carry.
    const a = world()
    a.addBody(ground('floor', { tags: ['floor'], restitution: 0 }))
    a.addBody(circle('ball', 0, 0.6, 0.5, { tags: ['ball'], restitution: 0 }))
    a.addRule({ when: { event: 'contact', a: 'ball', b: 'floor' }, then: [{ do: 'score', amount: 1 }] })
    steps(a, 30)
    expect(a.getBody('ball')!.asleep).toBe(false)
    expect(a.score()).toBe(1)
    expect(a.serialize().state!.touching.length).toBe(2)

    const b = fromScene(viaJson(a.serialize()))
    const events = log(b)
    steps(b, 5)
    expect(events.of('contactBegin')).toEqual([])
    expect(events.of('ruleFired')).toEqual([])
    expect(b.score()).toBe(1)
  })

  it('carries the warm-start cache and the joint impulses verbatim', () => {
    const a = build()
    steps(a, 90)
    const sa = a.serialize()
    expect(sa.state!.warmStart.length).toBeGreaterThan(0)
    const b = fromScene(viaJson(sa))
    const sb = b.serialize()
    expect(sb.state!.warmStart).toEqual(sa.state!.warmStart)
    expect(sb.state!.joints).toEqual(sa.state!.joints)
    expect(sb.state!.ruleTimers).toEqual(sa.state!.ruleTimers)
  })

  it('carries a mid-interval rule timer, so a reload does not restart the interval', () => {
    // ADR-011's named failure, and the one the test above structurally cannot see: it compares a
    // reloaded world's `state.ruleTimers` against its own parent's, so a `serialize()` that
    // emitted zeros for both would match itself. The observable consequence is a score that
    // diverges — a rule 25 sub-steps into a 0.5 s interval fires 6 sub-steps after the reload,
    // not 31.
    const a = world()
    a.addRule({ when: { event: 'interval', everySeconds: 0.5 }, then: [{ do: 'score', amount: 1 }] })
    steps(a, 25)
    expect(a.score()).toBe(0)

    // Derived by the same repeated addition the evaluator uses: twenty-five additions of 1/60 is
    // not 25/60, and the discrepancy is exactly what makes the first firing land on 31 (TRAPS).
    let timer = 0
    for (let i = 0; i < 25; i++) timer += H
    expect(a.serialize().state!.ruleTimers).toEqual([timer])

    const b = fromScene(viaJson(a.serialize()))
    steps(b, 5)
    expect(b.score()).toBe(0)
    b.step()                                        // the 31st addition of h, counting from zero
    expect(b.score()).toBe(1)
  })

  it('carries the joint impulses, so a jointed world does not start the next step cold', () => {
    // Same blind spot as the rule timers: comparing `state.joints` against the world it was
    // loaded from compares two copies of whatever `serialize()` wrote, zeros included. What a
    // dropped impulse actually costs is a cold `warmStartJoints` on the **first** sub-step after
    // the load, so this measures one step of divergence rather than the stored numbers.
    //
    // A pendulum part-way through its swing for the axial impulse, plus a motored revolute at its
    // lower limit for the other four: a rigid distance joint only ever accumulates `jAxial`, so a
    // mutant that dropped the motor or limit impulses alone would survive the pendulum.
    const a = world()
    a.addBody(circle('bob', 1.5, 3, 0.2))
    a.addJoint({ kind: 'distance', a: 'bob', b: null,
                 anchorA: { x: 1.5, y: 3 }, anchorB: { x: 0, y: 4 } })
    // Two arms with opposite motors, so one limit impulse is the lower and the other the upper:
    // a revolute driven one way only leaves `jUpper` at zero, and a mutant dropping that one
    // field alone would survive.
    for (const [id, speed] of [['arm-down', -4], ['arm-up', 4]] as [string, number][]) {
      a.addBody(box(id, 1, speed, 2, 0.2))
      a.addJoint({ kind: 'revolute', a: id, b: null, anchor: { x: 0, y: speed },
                   motorSpeed: speed, maxMotorTorque: 50, limits: [-0.6, 0.6] })
    }
    steps(a, 40)

    const js = a.serialize().state!.joints
    expect(a.getBody('bob')!.asleep).toBe(false)
    expect(js[0].jAxial).not.toBe(0)
    // Each revolute's point constraint, its motor, and the limit it has driven itself into.
    expect(js[1].jPointY).not.toBe(0)
    expect(js[1].jMotor).not.toBe(0)
    expect(js[1].jLower).not.toBe(0)
    expect(js[2].jUpper).not.toBe(0)

    const b = fromScene(viaJson(a.serialize()))
    expect(snapshot(b)).toBe(snapshot(a))
    // One step, and compared by `snapshot` (exact doubles): a cold warm start diverges on the
    // first sub-step, not after a hundred.
    a.step()
    b.step()
    expect(snapshot(b)).toBe(snapshot(a))
  })

  it('carries the id counters, so a reloaded world does not re-issue a live id', () => {
    const w = world()
    w.addBody(circle(undefined as unknown as string, 0, 0))   // b0
    w.addBody(circle(undefined as unknown as string, 3, 0))   // b1
    w.removeBody('b0')
    const reloaded = fromScene(viaJson(w.serialize()))
    expect(reloaded.addBody(circle(undefined as unknown as string, 9, 0))).toBe('b2')
    expect(reloaded.addField({ kind: 'drag', linear: 0.1 })).toBe('f0')
  })

  it('carries the accumulator, so a mid-frame save resumes mid-frame', () => {
    const a = build()
    a.step(1 / 90)                                       // less than one sub-step at h = 1/60
    expect(a.stats().steps).toBe(0)
    const b = fromScene(viaJson(a.serialize()))
    expect(b.serialize().state!.accumulator).toBe(a.serialize().state!.accumulator)
    a.step(1 / 90)
    b.step(1 / 90)
    expect(a.stats().steps).toBe(1)
    expect(snapshot(b)).toBe(snapshot(a))
  })

  it('keeps the PRNG stream in step', () => {
    const a = world({ seed: 123 })
    const sa = a.serialize()
    expect(sa.world!.seed).toBe(123)
    expect(sa.state!.rng).toBe(123)
    const b = fromScene(viaJson(sa))
    expect(b.serialize().state!.rng).toBe(123)
  })
})

describe('serialize() authoring fidelity', () => {
  it('re-emits a box as a box, never as a 4-point polygon', () => {
    const w = world()
    w.addBody(box('crate', 1, 2, 3, 4))
    const desc = w.serialize().bodies![0]
    expect(desc.shape).toEqual({ kind: 'box', width: 3, height: 4 })
    expect(desc.id).toBe('crate')
    expect(desc.position).toEqual({ x: 1, y: 2 })
  })

  it('re-emits the current pose, so the file loads in the right place with state stripped', () => {
    const a = build()
    steps(a, 90)
    const scene = viaJson(a.serialize())
    const positions = a.bodies().map(b => b.position)

    const stripped: Scene = { ...scene }
    delete stripped.state
    const b = fromScene(stripped)
    // Without `state` the descs are all there is, so this is close-but-not-exact by construction
    // — the exactness is what the `state` block is for.
    b.bodies().forEach((body, i) => {
      expect(body.position.x).toBeCloseTo(positions[i].x, 12)
      expect(body.position.y).toBeCloseTo(positions[i].y, 12)
    })
  })

  it('preserves a material name even when it resolves to nothing', () => {
    const w = world()
    w.addBody(box('crate', 0, 0, 1, 1, { material: 'adamantium' }))
    expect(w.diagnostics()).toEqual(['body "crate" names unknown material "adamantium"'])
    const scene = w.serialize()
    expect(scene.bodies![0].material).toBe('adamantium')
    // And the §2 defaults were used for the numbers, not the missing material's.
    expect(scene.state!.bodies[0].density).toBe(1)
    expect(scene.state!.bodies[0].friction).toBe(0.3)
  })

  it('round-trips a material table and the numbers it resolved to', () => {
    const scene: Scene = {
      version: 1,
      materials: { rubber: { density: 1.2, restitution: 0.85, friction: 0.5 } },
      bodies: [{ shape: { kind: 'circle', radius: 0.5 }, position: { x: 0, y: 0 }, id: 'ball', material: 'rubber' }],
    }
    const w = fromScene(scene)
    const out = w.serialize()
    expect(out.materials).toEqual(scene.materials)
    expect(out.state!.bodies[0].restitution).toBe(0.85)
    expect(out.state!.bodies[0].friction).toBe(0.5)
    expect(w.diagnostics()).toEqual([])
  })

  it('hands out a copy, so a caller mutating the scene cannot change the simulation', () => {
    const w = world()
    w.addBody(box('crate', 0, 5, 1, 1, { tags: ['a'] }))
    const scene = w.serialize()
    scene.bodies![0].tags!.push('injected')
    ;(scene.bodies![0].position as { x: number }).x = 999
    expect(w.getBody('crate')!.tags).toEqual(['a'])
    expect(w.getBody('crate')!.position.x).toBe(0)
  })
})

describe('loadScene of a hand-authored scene with no state block', () => {
  const authored: Scene = {
    version: 1,
    name: 'authored',
    world: { gravity: { x: 0, y: -9.81 }, seed: 9 },
    materials: { ice: { friction: 0.02 } },
    bodies: [
      { shape: { kind: 'box', width: 20, height: 1 }, position: { x: 0, y: -0.5 }, static: true, id: 'floor', tags: ['floor'] },
      { shape: { kind: 'circle', radius: 0.5 }, position: { x: 0, y: 4 }, id: 'ball', material: 'ice', tags: ['ball'] },
      { shape: { kind: 'circle', radius: 0.2 }, position: { x: 4, y: 3 }, id: 'bob' },
    ],
    fields: [{ kind: 'uniform', force: { x: 1, y: 0 }, region: { kind: 'all' } }],
    joints: [{ kind: 'distance', a: 'bob', b: null, anchorA: { x: 4, y: 3 }, anchorB: { x: 4, y: 5 } }],
    rules: [{ id: 'floorHit', when: { event: 'contact', a: 'ball', b: 'floor' }, then: [{ do: 'score', amount: 1 }] }],
  }

  it('loads every section, assigns no surprises and runs clean', () => {
    const w = fromScene(viaJson(authored))
    expect(w.diagnostics()).toEqual([])
    expect(w.bodies().map(b => b.id)).toEqual(['floor', 'ball', 'bob'])
    expect(w.serialize().name).toBe('authored')
    expect(w.serialize().world!.seed).toBe(9)
    // The material resolved: `ice` gives friction, the §2 default gives the rest.
    expect(w.serialize().state!.bodies[1].friction).toBe(0.02)
    expect(w.serialize().state!.bodies[1].density).toBe(1)

    steps(w, 180)
    // The field pushed everything right; the joint held the bob up; the rule scored the landing.
    expect(w.getBody('ball')!.position.x).toBeGreaterThan(0.5)
    expect(w.getBody('bob')!.position.y).toBeGreaterThan(2.5)
    expect(w.score()).toBeGreaterThan(0)
    expect(w.diagnostics()).toEqual([])
  })

  it('starts from zero: no steps, no score, no accumulator', () => {
    const state = fromScene(viaJson(authored)).serialize().state!
    expect(state.steps).toBe(0)
    expect(state.score).toBe(0)
    expect(state.accumulator).toBe(0)
    expect(state.warmStart).toEqual([])
    expect(state.touching).toEqual([])
  })

  it('is reproducible: two loads of the same file step identically', () => {
    const a = fromScene(viaJson(authored))
    const b = fromScene(viaJson(authored))
    steps(a, 200)
    steps(b, 200)
    expect(snapshot(b)).toBe(snapshot(a))
  })

  it('tolerates a scene with no bodies at all', () => {
    const w = fromScene({ version: 1 })
    expect(w.bodies()).toEqual([])
    steps(w, 10)
    expect(w.stats().steps).toBe(10)
    expect(w.diagnostics()).toEqual([])
  })
})

describe('serialize() after a destroy', () => {
  it('keeps the surviving order and the uid of each survivor', () => {
    const w = world({ gravity: { x: 0, y: 0 } })
    const descs: BodyDesc[] = [box('a', 0, 0), box('b', 3, 0), box('c', 6, 0)]
    for (const d of descs) w.addBody(d)
    steps(w, 2)
    w.removeBody('b')
    steps(w, 2)

    const scene = w.serialize()
    expect(scene.bodies!.map(b => b.id)).toEqual(['a', 'c'])
    // `c` keeps uid 2: uids are never reused and never remapped, which is what keeps the
    // warm-start cache correct across a removal.
    expect(scene.state!.bodies.map(b => b.uid)).toEqual([0, 2])
    const reloaded = fromScene(viaJson(scene))
    expect(reloaded.serialize().state!.bodies.map(b => b.uid)).toEqual([0, 2])
  })
})
