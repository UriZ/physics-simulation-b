/**
 * D002 and §7.3: untrusted input is rejected or sanitised at this boundary, never stored, never
 * thrown out of a §2 method and never written to the console.
 *
 * The defect this file exists for: `{ position: { x: NaN }, angle: NaN }` used to create a body
 * whose `cx` is `NaN`, which `JSON.stringify` writes as `null` and which therefore **reloads as a
 * different scene**. Every test here goes through `withSilentConsole`, because "did not throw" is
 * only half of the requirement — the `browser` gate records every `console.error`.
 */
import { describe, expect, it } from 'vitest'
import type { BodyDesc, FieldDesc, JointDesc, RuleDesc } from '../../../src/core/types'
import type { Scene } from '../../../src/core/index'
import { box, circle, fromScene, steps, viaJson, withSilentConsole, world } from './harness'

/** Anything a hand-edited file might contain, typed away so the test can actually pass it. */
const junk = <T>(v: unknown): T => v as T

describe('addBody pose validation (D002)', () => {
  it('rejects a non-finite position, reports it, and creates nothing', () => {
    withSilentConsole(() => {
      const w = world()
      const id = w.addBody(junk<BodyDesc>({ shape: { kind: 'circle', radius: 1 }, position: { x: NaN, y: 0 } }))
      expect(id).toBe('')
      expect(w.bodies()).toEqual([])
      expect(w.diagnostics()).toEqual(['body (unnamed) has a non-finite position; skipped'])
    })
  })

  it('sanitises a non-finite angle, velocity and angularVelocity to the §2 defaults', () => {
    withSilentConsole(() => {
      const w = world()
      const id = w.addBody(junk<BodyDesc>({
        shape: { kind: 'circle', radius: 1 },
        position: { x: 1, y: 2 },
        id: 'ball',
        angle: NaN,
        velocity: { x: Infinity, y: 0 },
        angularVelocity: NaN,
      }))
      expect(id).toBe('ball')
      const b = w.getBody('ball')!
      expect(b.angle).toBe(0)
      expect(b.velocity).toEqual({ x: 0, y: 0 })
      expect(b.angularVelocity).toBe(0)
      expect(b.position).toEqual({ x: 1, y: 2 })
      expect(w.diagnostics().length).toBe(3)
    })
  })

  it('never emits a JSON null: a sanitised world serialises to finite numbers only', () => {
    withSilentConsole(() => {
      const w = world()
      w.addBody(junk<BodyDesc>({ shape: { kind: 'circle', radius: 1 }, position: { x: NaN, y: NaN } }))
      w.addBody(junk<BodyDesc>({ shape: { kind: 'box', width: 1, height: 1 }, position: { x: 0, y: 0 }, angle: NaN }))
      steps(w, 5)
      const text = JSON.stringify(w.serialize())
      expect(text).not.toContain('null')
      for (const b of w.serialize().state!.bodies) {
        for (const v of [b.cx, b.cy, b.angle, b.vx, b.vy, b.w, b.sleepTimer, b.density]) {
          expect(Number.isFinite(v)).toBe(true)
        }
      }
    })
  })

  it('rejects an unusable shape without corrupting the store', () => {
    withSilentConsole(() => {
      const w = world()
      const bad: unknown[] = [
        { shape: { kind: 'circle', radius: 0 }, position: { x: 0, y: 0 } },
        { shape: { kind: 'circle', radius: -1 }, position: { x: 0, y: 0 } },
        { shape: { kind: 'circle', radius: NaN }, position: { x: 0, y: 0 } },
        { shape: { kind: 'box', width: 0, height: 1 }, position: { x: 0, y: 0 } },
        { shape: { kind: 'polygon', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }] }, position: { x: 0, y: 0 } },
        { shape: { kind: 'polygon', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: NaN, y: 1 }] }, position: { x: 0, y: 0 } },
        { shape: { kind: 'triangle' }, position: { x: 0, y: 0 } },
        { position: { x: 0, y: 0 } },
        null,
        'nonsense',
      ]
      for (const d of bad) expect(w.addBody(junk<BodyDesc>(d))).toBe('')
      expect(w.bodies()).toEqual([])
      expect(w.diagnostics().length).toBe(bad.length)

      // The store is still usable afterwards, which is what D001's pre-flight buys.
      expect(w.addBody(circle('good', 0, 0))).toBe('good')
      steps(w, 5)
      expect(Number.isFinite(w.getBody('good')!.position.y)).toBe(true)
    })
  })

  it('keeps a duplicate id addressable instead of leaving count and byId disagreeing', () => {
    withSilentConsole(() => {
      const w = world({ gravity: { x: 0, y: 0 } })
      w.addBody(box('dup', 0, 0))
      w.addBody(box('dup', 10, 0))
      expect(w.stats().bodyCount).toBe(2)
      expect(w.getBody('dup')!.position.x).toBe(0)
      expect(w.getBody('dup#2')!.position.x).toBe(10)
      // And the round-trip keeps both, because the *assigned* ids are what gets written.
      const reloaded = fromScene(viaJson(w.serialize()))
      expect(reloaded.bodies().map(b => b.id)).toEqual(['dup', 'dup#2'])
    })
  })
})

describe('addField / addJoint / addRule validation', () => {
  it('rejects unusable field descs and never throws from inside step()', () => {
    withSilentConsole(() => {
      const w = world()
      w.addBody(circle('ball', 0, 0, 0.5))
      const bad: unknown[] = [
        { kind: 'uniform', force: { x: NaN, y: 0 } },
        { kind: 'radial', center: { x: 0, y: 0 }, strength: Infinity },
        { kind: 'drag', linear: NaN },
        { kind: 'vortex', strength: 1 },
        null,
      ]
      for (const d of bad) expect(w.addField(junk<FieldDesc>(d))).toBe('')
      // A malformed region does not take its field with it — the field applies everywhere.
      const id = w.addField(junk<FieldDesc>({ kind: 'uniform', force: { x: 0, y: 1 }, region: { kind: 'aabb' } }))
      expect(id).toBe('f0')
      expect(() => steps(w, 10)).not.toThrow()
      expect(Number.isFinite(w.getBody('ball')!.velocity.y)).toBe(true)
      expect(w.diagnostics().length).toBe(bad.length + 1)
    })
  })

  it('rejects a joint naming a body that is not in the world', () => {
    withSilentConsole(() => {
      const w = world()
      w.addBody(circle('a', 0, 0, 0.5))
      expect(w.addJoint(junk<JointDesc>({ kind: 'distance', a: 'a', b: 'ghost' }))).toBe('')
      expect(w.addJoint(junk<JointDesc>({ kind: 'distance' }))).toBe('')
      expect(w.addJoint(junk<JointDesc>({ kind: 'weld', a: 'a', b: null }))).toBe('')
      expect(w.diagnostics().length).toBe(3)
      // A revolute whose anchor did not survive validation falls back to A's origin. The handle
      // is `j1`, not `j0`: a rejected joint still consumed a counter value, which keeps the
      // counters a pure function of the call sequence rather than of which calls succeeded.
      expect(w.addJoint(junk<JointDesc>({ kind: 'revolute', a: 'a', b: null, anchor: { x: NaN, y: 0 } }))).toBe('j1')
      expect(() => steps(w, 10)).not.toThrow()
    })
  })

  it('rejects a rule with no then array and tolerates malformed actions', () => {
    withSilentConsole(() => {
      const w = world()
      expect(w.addRule(junk<RuleDesc>({ when: { event: 'interval', everySeconds: 1 } }))).toBe('')
      expect(w.addRule(junk<RuleDesc>(null))).toBe('')
      // Nonsense inside `then` is ignored action by action, not fatal to the rule.
      const id = w.addRule(junk<RuleDesc>({
        when: { event: 'interval', everySeconds: 0.01 },
        then: [null, { do: 'teleport' }, { do: 'score', amount: 'lots' }, { do: 'score', amount: 2 }],
      }))
      expect(id).toBe('r0')
      steps(w, 2)
      expect(w.score()).toBe(4)
    })
  })
})

describe('loadScene of hostile input', () => {
  const hostile = (): Scene => junk<Scene>({
    version: 2,
    name: 7,
    world: { gravity: { x: 'down', y: NaN }, fixedTimeStep: -1, seed: 'zero' },
    materials: { rubber: 'bouncy', ice: { friction: 0.02 } },
    bodies: [
      null,
      { shape: { kind: 'circle', radius: 1 }, position: { x: NaN, y: 0 } },
      { shape: { kind: 'box', width: 1, height: 1 }, position: { x: 0, y: 3 }, id: 'keeper', material: 'ice' },
      { shape: { kind: 'box', width: 1, height: 1 }, position: { x: 0, y: 3 }, id: 'keeper' },
      { shape: { kind: 'box', width: 40, height: 1 }, position: { x: 0, y: -0.5 }, static: true, id: 'floor' },
    ],
    fields: 'none',
    joints: [{ kind: 'distance', a: 'keeper', b: 'ghost' }],
    rules: [{ when: { event: 'contact', a: null, b: 'x' }, then: [] }],
    state: {
      steps: NaN, score: 'high', accumulator: -5, rng: NaN,
      nextUid: -3, nextBody: 'x',
      bodies: [{ uid: 1.5, cx: NaN, cy: 0, density: 0 }],
      joints: 'none', ruleTimers: [NaN],
      touching: [0, 99999999], sensing: 'none',
      warmStart: [{ ua: -1, ub: 0, fid: 0, jn: 1, jt: 0 }, { ua: 0, ub: 1, fid: 1, jn: NaN, jt: 0 }],
    },
  })

  it('loads what it can, reports the rest, throws nothing and logs nothing', () => {
    withSilentConsole(() => {
      const w = fromScene(hostile())
      // The three usable bodies survived, with the duplicate id de-duplicated.
      expect(w.bodies().map(b => b.id)).toEqual(['keeper', 'keeper#2', 'floor'])
      // The unusable world block fell back to the §2 defaults.
      expect(w.serialize().world).toEqual({ gravity: { x: 0, y: -9.81 }, fixedTimeStep: 1 / 60, seed: 0 })
      // A material whose entry is not an object is ignored; a valid one still resolves.
      expect(w.getBody('keeper')).toBeDefined()
      expect(w.diagnostics().length).toBeGreaterThan(5)

      expect(() => steps(w, 120)).not.toThrow()
      for (const b of w.bodies()) {
        for (const v of [b.position.x, b.position.y, b.angle, b.velocity.x, b.velocity.y, b.angularVelocity]) {
          expect(Number.isFinite(v)).toBe(true)
        }
      }
    })
  })

  it('survives a scene that is not an object at all', () => {
    withSilentConsole(() => {
      for (const s of [null, undefined, 42, 'scene', []]) {
        const w = fromScene(junk<Scene>(s))
        expect(w.bodies()).toEqual([])
        expect(() => steps(w, 10)).not.toThrow()
      }
    })
  })

  it('keeps unusable numbers from the file out of the engine', () => {
    withSilentConsole(() => {
      const w = fromScene(hostile())
      const state = w.serialize().state!
      expect(Number.isFinite(state.steps)).toBe(true)
      expect(Number.isFinite(state.score)).toBe(true)
      expect(state.accumulator).toBeGreaterThanOrEqual(0)
      expect(Number.isInteger(state.rng)).toBe(true)
      // The out-of-range warm-start entries were dropped rather than passed to the solver, where
      // `warmStartKey` throws on them by design.
      expect(state.warmStart).toEqual([])
    })
  })
})
