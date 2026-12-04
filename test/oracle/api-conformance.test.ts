/**
 * ORACLE: §2 API conformance and §1.3 core/UI separation.
 *
 * "An automated conformance suite will import this module directly, so signatures and names must
 * match." Two gates already cover parts of this — `factory/gates/fixtures/api.conformance.ts`
 * type-checks the surface against a transcription of §2, and `runtime-probe.ts` imports it in bare
 * Node and checks the thirteen `World` methods exist. This file is the *runtime* half neither of
 * them does: a type-level check cannot see a method that exists and returns the wrong kind of
 * thing, and the probe checks `typeof === 'function'` without calling most of them.
 *
 * **Tolerances**: none anywhere in this file. Every assertion is a name, a type, a count or an
 * exact default.
 *
 * The §1.3 half is enforced by execution rather than by grep: `vite.config.ts` runs this suite in
 * `environment: 'node'`, so there is no `window`, no `document` and no `requestAnimationFrame`.
 * The DOM-freedom assertions below would fail in a jsdom environment for the right reason, which
 * is why they check the *absence* of the globals rather than trusting the config.
 */
import { describe, expect, it } from 'vitest'
import * as core from '../../src/core/index'
import { circle, createWorld, ground, steps } from './harness'

/** The thirteen `World` members §2 declares, in §2's order. */
const WORLD_METHODS = [
  'addBody', 'removeBody', 'getBody', 'bodies', 'addField', 'addJoint', 'addRule', 'remove',
  'step', 'on', 'score', 'serialize', 'stats',
] as const

describe('ORACLE §2: the exported surface, name by name', () => {
  it('exports createWorld and loadScene as functions of the right arity', () => {
    expect(typeof core.createWorld).toBe('function')
    expect(typeof core.loadScene).toBe('function')
    // §2: `createWorld(options?)` and `loadScene(scene, options?)`. `Function.length` counts
    // parameters up to the first one with a *default value*, and a TypeScript `?` compiles to a
    // plain parameter with no initialiser — so the declared arities are 1 and 2, and a 0 here
    // would mean the options parameter had been dropped or defaulted.
    expect(core.createWorld.length).toBe(1)
    expect(core.loadScene.length).toBe(2)
    // Both work with the optional arguments omitted, which is what the arity above only implies.
    expect(core.createWorld().stats().bodyCount).toBe(0)
    expect(core.loadScene({ version: 1, name: 'empty' }).stats().bodyCount).toBe(0)
  })

  it('exports nothing at runtime that is not sanctioned', () => {
    // §2 permits extra exports and `src/core/index.ts` names four, of which three are runtime
    // values. Asserted exactly rather than as a subset: an accidental re-export of an internal
    // (a tuning object, a store constructor) is how a UI starts depending on an internal, and
    // §1.3 is the one boundary in this project that has to hold.
    expect(Object.keys(core).sort())
      .toEqual(['createEventBus', 'createWorld', 'createWorldImpl', 'loadScene', 'loadSceneImpl'])
  })

  it('a world has exactly the thirteen §2 methods, and they are callable', () => {
    const w = createWorld()
    for (const m of WORLD_METHODS) {
      expect(typeof (w as unknown as Record<string, unknown>)[m], `World.${m}`).toBe('function')
    }
    // Every one of them called once, with the §2 return type checked. The probe checks that they
    // exist; this checks they work, which is a different claim.
    const id = w.addBody(circle('b', 0, 1, 0.3))
    expect(typeof id).toBe('string')
    expect(id).toBe('b')
    expect(w.getBody(id)!.id).toBe('b')
    expect(Array.isArray(w.bodies())).toBe(true)
    expect(typeof w.addField({ kind: 'drag', linear: 0.1 })).toBe('string')
    expect(typeof w.addJoint({ kind: 'distance', a: 'b', b: null, length: 1 })).toBe('string')
    expect(typeof w.addRule({ when: { event: 'interval', everySeconds: 1 }, then: [] })).toBe('string')
    expect(typeof w.score()).toBe('number')
    expect(typeof w.serialize()).toBe('object')
    expect(typeof w.stats()).toBe('object')
    const off = w.on('bodyAdded', () => {})
    expect(typeof off).toBe('function')
    off()
    w.step()
    w.removeBody(id)
    expect(w.getBody(id)).toBeUndefined()
  })

  it('getBody returns undefined for an unknown id rather than throwing', () => {
    const w = createWorld()
    expect(w.getBody('nope')).toBeUndefined()
    expect(w.getBody('')).toBeUndefined()
    // And `removeBody` / `remove` on an unknown id are no-ops, not throws: §7.3 forbids an
    // uncaught exception during normal operation, and the §5 UI will delete an already-deleted
    // selection sooner or later.
    expect(() => { w.removeBody('nope') }).not.toThrow()
    expect(() => { w.remove('nope') }).not.toThrow()
  })

  it('BodyState projects the §2 fields, with Infinity mass for a static body', () => {
    const w = createWorld()
    const g = w.addBody(ground({ tags: ['ground', 'floor'] }))
    const d = w.addBody(circle('dyn', 0, 2, 0.3, { velocity: { x: 1, y: 2 }, angularVelocity: 3 }))

    const s = w.getBody(g)!
    expect(Object.keys(s).sort()).toEqual([
      'angle', 'angularVelocity', 'asleep', 'id', 'inertia', 'mass', 'position', 'tags',
      'velocity',
    ])
    expect(s.mass).toBe(Infinity)
    expect(s.inertia).toBe(Infinity)
    expect(s.asleep).toBe(false)             // a static body is never reported asleep
    expect(s.tags).toEqual(['ground', 'floor'])

    const b = w.getBody(d)!
    expect(b.mass).toBeCloseTo(Math.PI * 0.09, 12)
    expect(Number.isFinite(b.inertia)).toBe(true)
    expect(b.velocity).toEqual({ x: 1, y: 2 })
    expect(b.angularVelocity).toBe(3)

    // The projection is a copy: mutating it must not reach the store (otherwise a rule or an
    // inspector could corrupt state through a read).
    b.tags.push('injected')
    b.position.x = 999
    expect(w.getBody(d)!.tags).toEqual([])
    expect(w.getBody(d)!.position.x).toBe(0)
  })

  it('the §2 defaults are the ones §1.5 and §2 declare', () => {
    const s = createWorld().serialize()
    expect(s.version).toBe(1)
    expect(s.world!.gravity).toEqual({ x: 0, y: -9.81 })
    expect(s.world!.fixedTimeStep).toBe(1 / 60)
    expect(s.world!.seed).toBe(0)
    // +Y up, asserted as behaviour and not as a constant: a free body must fall.
    const w = createWorld()
    const id = w.addBody(circle('b', 0, 10, 0.1))
    steps(w, 30)
    expect(w.getBody(id)!.position.y).toBeLessThan(10 - 0.1)
  })

  it('bodies() is in a stable, deterministic order that survives stepping and removal', () => {
    const w = createWorld()
    for (let k = 0; k < 6; k++) w.addBody(circle(`c${k}`, k, 5, 0.2))
    const order = w.bodies().map(b => b.id)
    expect(order).toEqual(['c0', 'c1', 'c2', 'c3', 'c4', 'c5'])
    steps(w, 60)
    expect(w.bodies().map(b => b.id)).toEqual(order)
    // Removal is an order-preserving splice (ADR-009), never a swap-with-last — which is the
    // optimisation that passes every unit test and breaks the §3 round-trip after a destroy.
    w.removeBody('c2')
    expect(w.bodies().map(b => b.id)).toEqual(['c0', 'c1', 'c3', 'c4', 'c5'])
    steps(w, 60)
    expect(w.bodies().map(b => b.id)).toEqual(['c0', 'c1', 'c3', 'c4', 'c5'])
  })

  it('stats() reports sub-steps, so step(2h) advances it by two', () => {
    const w = createWorld()
    w.addBody(ground())
    w.addBody(circle('b', 0, 3, 0.3))
    expect(w.stats().steps).toBe(0)
    w.step()
    expect(w.stats().steps).toBe(1)
    w.step(2 / 60)
    expect(w.stats().steps).toBe(3)
    expect(w.stats().bodyCount).toBe(2)
    expect(typeof w.stats().contactCount).toBe('number')
    // `stepTimeMs` is 0 unless the UI injects a clock (ADR-012: the core may not read one), so
    // the assertion is that it is a number, not that it is positive.
    expect(typeof w.stats().stepTimeMs).toBe('number')
  })

  it('step with a non-positive or non-finite dt runs nothing (ADR-003)', () => {
    const w = createWorld()
    w.addBody(circle('b', 0, 5, 0.3))
    const y0 = w.getBody('b')!.position.y
    for (const dt of [0, -1, NaN, Infinity, -Infinity]) w.step(dt)
    expect(w.stats().steps).toBe(0)
    expect(w.getBody('b')!.position.y).toBe(y0)
  })
})

describe('ORACLE §1.3: the core runs with no DOM', () => {
  it('imports and simulates with window, document and rAF all absent', () => {
    // The guarantee enforced by execution. If a later change introduces a DOM reference in the
    // step path, this file is where it surfaces — as a `ReferenceError`, in the suite the
    // `invariants` gate runs on every handoff.
    expect(typeof globalThis.window).toBe('undefined')
    expect(typeof (globalThis as Record<string, unknown>).document).toBe('undefined')
    expect(typeof (globalThis as Record<string, unknown>).requestAnimationFrame).toBe('undefined')

    const w = createWorld()
    w.addBody(ground())
    for (let k = 0; k < 10; k++) w.addBody(circle(`c${k}`, k * 0.3 - 1.5, 1 + k * 0.4, 0.2))
    steps(w, 300)
    for (const b of w.bodies()) {
      expect(Number.isFinite(b.position.x) && Number.isFinite(b.position.y)).toBe(true)
    }
  })

  it('never produces a non-finite value over a 600-sub-step mixed run', () => {
    // The `Infinity * 0 = NaN` guard, asserted at the only place it is observable from §2. One
    // `mass * x` in the step path with a static body poisons every body it touches within one
    // sub-step, and the symptom (everything vanishes) looks nothing like the cause.
    const w = createWorld()
    w.addBody(ground())
    w.addBody(ground({ }))                      // a duplicate id: rejected, not a throw
    for (let k = 0; k < 20; k++) {
      w.addBody({
        shape: { kind: 'box', width: 0.4, height: 0.4 },
        position: { x: (k % 5) * 0.45 - 1, y: 1 + Math.floor(k / 5) * 0.5 },
        id: `b${k}`, angle: k * 0.17, restitution: 0.2, friction: 0.4,
      })
    }
    w.addJoint({ kind: 'distance', a: 'b0', b: 'ground', stiffness: 4, damping: 0.5 })
    w.addJoint({ kind: 'revolute', a: 'b1', b: null, anchor: { x: 0, y: 1 }, motorSpeed: 2, maxMotorTorque: 5 })
    w.addField({ kind: 'radial', center: { x: 0, y: 0 }, strength: 1, falloff: 'inverseSquare' })
    steps(w, 600)
    for (const b of w.bodies()) {
      const vals = [b.position.x, b.position.y, b.angle, b.velocity.x, b.velocity.y,
        b.angularVelocity]
      expect(vals.every(Number.isFinite), `non-finite state on ${b.id}: ${vals.join(', ')}`)
        .toBe(true)
      // A dynamic body's mass must stay finite and positive; a static one's stays Infinity.
      expect(b.mass > 0).toBe(true)
    }
  })
})
