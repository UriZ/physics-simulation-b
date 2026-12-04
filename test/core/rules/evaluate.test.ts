/**
 * One test per §2 `RuleAction`, each asserting an effect visible from outside the rules module —
 * `bodies()`, the event log, `score()`, `diagnostics()` — plus the matching, ordering and
 * interval-timing invariants from `factory/contracts/rules.md`.
 *
 * The world side is `harness.ts`: a real body store with the real material and sleep functions,
 * so a rule that writes an impossible density fails here rather than in the world task.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  evaluateContactRules, evaluateIntervalRules, matchesTags,
} from '../../../src/core/rules/evaluate'
import { BodyFlag } from '../../../src/core/bodies/store'
import { H, boxDesc, miniWorld, pair, sleep } from './harness'

afterEach(() => { vi.restoreAllMocks() })

describe('matchesTags', () => {
  it('is exact string equality, with no wildcards and no case folding', () => {
    expect(matchesTags(['ball', 'red'], 'ball')).toBe(true)
    expect(matchesTags(['ball'], 'Ball')).toBe(false)
    expect(matchesTags(['ball'], '*')).toBe(false)
    expect(matchesTags([], 'ball')).toBe(false)
  })

  it('tolerates a malformed desc rather than throwing inside step()', () => {
    expect(matchesTags(['ball'], undefined as unknown as string)).toBe(false)
    expect(matchesTags(undefined as unknown as string[], 'ball')).toBe(false)
  })
})

describe('destroy', () => {
  it('removes the target from bodies() and fires bodyRemoved — after the queue is applied', () => {
    const w = miniWorld()
    const ball = w.addBody(boxDesc('ball', { x: 0, y: 2 }, ['ball']))
    const spike = w.addBody(boxDesc('spike', { x: 0, y: 0 }, ['spike']))
    w.addRule({ when: { event: 'contact', a: 'ball', b: 'spike' }, then: [{ do: 'destroy', target: 'b' }] })

    evaluateContactRules(w.rs, w.ctx, [pair(ball, spike)], 1)
    // Queued, not immediate: every index the caller is holding is still valid.
    expect(w.bodies().map((b) => b.id)).toEqual(['ball', 'spike'])
    expect(w.events.some((e) => e.type === 'bodyRemoved')).toBe(false)

    w.flush()
    expect(w.bodies().map((b) => b.id)).toEqual(['ball'])
    expect(w.events.filter((e) => e.type === 'bodyRemoved')).toEqual([{ type: 'bodyRemoved', a: 'spike' }])
  })

  it('is idempotent when two rules destroy the same body in one sub-step', () => {
    const w = miniWorld()
    const ball = w.addBody(boxDesc('ball', { x: 0, y: 2 }, ['ball']))
    const spike = w.addBody(boxDesc('spike', { x: 0, y: 0 }, ['spike']))
    w.addRule({ when: { event: 'contact', a: 'ball', b: 'spike' }, then: [{ do: 'destroy', target: 'a' }] })
    w.addRule({ when: { event: 'contact', a: 'spike', b: 'ball' }, then: [{ do: 'destroy', target: 'b' }] })

    evaluateContactRules(w.rs, w.ctx, [pair(ball, spike)], 1)
    w.flush()
    expect(w.events.filter((e) => e.type === 'bodyRemoved')).toHaveLength(1)
    expect(w.bodies().map((b) => b.id)).toEqual(['spike'])
  })

  it('still runs the later actions of a rule that destroyed their target', () => {
    const w = miniWorld()
    const ball = w.addBody(boxDesc('ball', { x: 0, y: 2 }, ['ball']))
    const spike = w.addBody(boxDesc('spike', { x: 0, y: 0 }, ['spike']))
    w.addRule({
      when: { event: 'contact', a: 'ball', b: 'spike' },
      then: [
        { do: 'destroy', target: 'a' },
        { do: 'applyImpulse', target: 'a', impulse: { x: 1, y: 0 } },
        { do: 'score', amount: 3 },
      ],
    })

    expect(() => evaluateContactRules(w.rs, w.ctx, [pair(ball, spike)], 1)).not.toThrow()
    expect(w.s.vx[ball]).toBeCloseTo(1, 12)       // the body was still valid when the impulse ran
    expect(w.score()).toBe(3)
    w.flush()
    expect(w.byId('ball')).toBeUndefined()
  })
})

describe('spawn', () => {
  it('adds a body with the given desc, fires bodyAdded, and places it at the contact point', () => {
    const w = miniWorld()
    const ball = w.addBody(boxDesc('ball', { x: 0, y: 2 }, ['ball']))
    const pad = w.addBody(boxDesc('pad', { x: 0, y: 0 }, ['pad'], { static: true }))
    w.addRule({
      when: { event: 'contact', a: 'ball', b: 'pad' },
      then: [{
        do: 'spawn',
        at: 'contact',
        body: { shape: { kind: 'circle', radius: 0.25 }, position: { x: 99, y: 99 }, id: 'coin' },
      }],
    })

    evaluateContactRules(w.rs, w.ctx, [pair(ball, pad, 1.5, -0.5)], 1)
    expect(w.byId('coin')).toBeUndefined()        // queued, not immediate
    w.flush()

    const coin = w.byId('coin')
    expect(coin).toBeDefined()
    expect(coin?.position).toEqual({ x: 1.5, y: -0.5 })
    expect(coin?.mass).toBeCloseTo(Math.PI * 0.25 * 0.25, 12)
    expect(w.s.shape[w.s.count - 1].kind).toBe('circle')
    expect(w.events.at(-1)).toEqual({ type: 'bodyAdded', a: 'coin' })
  })

  it("places at: 'a' / 'b' at that role's body origin, and an omitted at at the desc position", () => {
    const w = miniWorld()
    const ball = w.addBody(boxDesc('ball', { x: -3, y: 4 }, ['ball']))
    const pad = w.addBody(boxDesc('pad', { x: 7, y: 1 }, ['pad']))
    const spawn = (at: 'a' | 'b' | undefined, id: string) => ({
      do: 'spawn' as const,
      at,
      body: { shape: { kind: 'circle' as const, radius: 0.1 }, position: { x: 0, y: 0 }, id },
    })
    w.addRule({
      when: { event: 'contact', a: 'ball', b: 'pad' },
      then: [spawn('a', 'atA'), spawn('b', 'atB'), spawn(undefined, 'atDesc')],
    })

    evaluateContactRules(w.rs, w.ctx, [pair(ball, pad, 1, 1)], 1)
    w.flush()
    expect(w.byId('atA')?.position).toEqual({ x: -3, y: 4 })
    expect(w.byId('atB')?.position).toEqual({ x: 7, y: 1 })
    expect(w.byId('atDesc')?.position).toEqual({ x: 0, y: 0 })
  })

  it("resolves at: 'contact' to the desc position for an interval rule, which has no contact", () => {
    const w = miniWorld()
    w.addRule({
      when: { event: 'interval', everySeconds: 0 },
      then: [{
        do: 'spawn',
        at: 'contact',
        body: { shape: { kind: 'circle', radius: 0.1 }, position: { x: 5, y: 6 }, id: 'drop' },
      }],
    })

    evaluateIntervalRules(w.rs, w.ctx, H)
    w.flush()
    expect(w.byId('drop')?.position).toEqual({ x: 5, y: 6 })
  })
})

describe('applyImpulse', () => {
  it('changes velocity by impulse * invMass and wakes a sleeping target', () => {
    const w = miniWorld()
    const ball = w.addBody(boxDesc('ball', { x: 0, y: 2 }, ['ball'], { density: 2 }))
    const pad = w.addBody(boxDesc('pad', { x: 0, y: 0 }, ['pad']))
    sleep(w.s, ball)
    expect(w.byId('ball')?.asleep).toBe(true)

    w.addRule({
      when: { event: 'contact', a: 'ball', b: 'pad' },
      then: [{ do: 'applyImpulse', target: 'a', impulse: { x: 5, y: -1 } }],
    })
    evaluateContactRules(w.rs, w.ctx, [pair(ball, pad)], 1)

    const after = w.byId('ball')
    expect(after?.mass).toBe(2)                   // 1x1 box at density 2
    expect(after?.velocity).toEqual({ x: 2.5, y: -0.5 })
    expect(after?.asleep).toBe(false)
    expect(w.s.sleepTimer[ball]).toBe(0)
    expect(w.s.w[ball]).toBe(0)                   // at the centre of mass: no spin
  })

  it('ignores a malformed impulse instead of writing NaN into the store', () => {
    const w = miniWorld()
    const ball = w.addBody(boxDesc('ball', { x: 0, y: 2 }, ['ball']))
    const pad = w.addBody(boxDesc('pad', { x: 0, y: 0 }, ['pad']))
    w.addRule({
      when: { event: 'contact', a: 'ball', b: 'pad' },
      then: [
        { do: 'applyImpulse', target: 'a', impulse: undefined as unknown as { x: number; y: number } },
        { do: 'applyImpulse', target: 'a', impulse: { x: Number.NaN, y: 3 } },
      ],
    })

    evaluateContactRules(w.rs, w.ctx, [pair(ball, pad)], 1)
    expect(w.s.vx[ball]).toBe(0)
    expect(w.s.vy[ball]).toBe(3)                  // the readable component still applies
  })
})

describe('setMaterial', () => {
  it('re-resolves density, restitution and friction and recomputes mass', () => {
    const w = miniWorld({ rubber: { density: 4, restitution: 0.85, friction: 0.7 } })
    const ball = w.addBody(boxDesc('ball', { x: 0, y: 2 }, ['ball']))
    const pad = w.addBody(boxDesc('pad', { x: 0, y: 0 }, ['pad']))
    expect(w.byId('ball')?.mass).toBe(1)          // 1x1 box at the default density

    w.addRule({
      when: { event: 'contact', a: 'ball', b: 'pad' },
      then: [{ do: 'setMaterial', target: 'a', material: 'rubber' }],
    })
    sleep(w.s, ball)
    evaluateContactRules(w.rs, w.ctx, [pair(ball, pad)], 1)

    expect(w.s.density[ball]).toBe(4)
    expect(w.s.restitution[ball]).toBe(0.85)
    expect(w.s.friction[ball]).toBe(0.7)
    expect(w.byId('ball')?.mass).toBe(4)          // density x area
    expect(w.s.invMass[ball]).toBe(0.25)
    expect(w.s.inertia[ball]).toBeCloseTo(4 * (1 + 1) / 12, 12)
    expect(w.byId('ball')?.asleep).toBe(false)    // a §2 mutation aimed at a body wakes it
  })

  it('falls back on an unknown material name without throwing, logging, or changing the body', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warns = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const logs = vi.spyOn(console, 'log').mockImplementation(() => {})

    const w = miniWorld({ rubber: { density: 4, restitution: 0.85, friction: 0.7 } })
    const ball = w.addBody(boxDesc('ball', { x: 0, y: 2 }, ['ball']))
    const pad = w.addBody(boxDesc('pad', { x: 0, y: 0 }, ['pad']))
    w.addRule({
      when: { event: 'contact', a: 'ball', b: 'pad' },
      then: [{ do: 'setMaterial', target: 'a', material: 'unobtainium' }],
    })

    expect(() => evaluateContactRules(w.rs, w.ctx, [pair(ball, pad)], 1)).not.toThrow()
    expect(w.s.density[ball]).toBe(1)
    expect(w.byId('ball')?.mass).toBe(1)
    expect(w.diagnostics).toContain('unknown material "unobtainium"')
    expect(errors).not.toHaveBeenCalled()
    expect(warns).not.toHaveBeenCalled()
    expect(logs).not.toHaveBeenCalled()
  })

  it('ignores a non-string material name', () => {
    const w = miniWorld({ rubber: { density: 4, restitution: 0.85, friction: 0.7 } })
    const ball = w.addBody(boxDesc('ball', { x: 0, y: 2 }, ['ball']))
    const pad = w.addBody(boxDesc('pad', { x: 0, y: 0 }, ['pad']))
    w.addRule({
      when: { event: 'contact', a: 'ball', b: 'pad' },
      then: [{ do: 'setMaterial', target: 'a', material: 7 as unknown as string }],
    })

    evaluateContactRules(w.rs, w.ctx, [pair(ball, pad)], 1)
    expect(w.s.density[ball]).toBe(1)
    expect(w.diagnostics).toEqual([])
  })
})

describe('score and emit', () => {
  it('moves score() by amount, cumulatively and signed', () => {
    const w = miniWorld()
    const ball = w.addBody(boxDesc('ball', { x: 0, y: 2 }, ['ball']))
    const pad = w.addBody(boxDesc('pad', { x: 0, y: 0 }, ['pad']))
    const other = w.addBody(boxDesc('pad2', { x: 2, y: 0 }, ['pad']))
    w.addRule({ when: { event: 'contact', a: 'ball', b: 'pad' }, then: [{ do: 'score', amount: 10 }] })
    w.addRule({ when: { event: 'contact', a: 'ball', b: 'pad' }, then: [{ do: 'score', amount: -4 }] })

    evaluateContactRules(w.rs, w.ctx, [pair(ball, pad), pair(ball, other)], 2)
    expect(w.score()).toBe(12)                    // (10 - 4) once per matching contact
  })

  it('emits an event with the rule-supplied name', () => {
    const w = miniWorld()
    const ball = w.addBody(boxDesc('ball', { x: 0, y: 2 }, ['ball']))
    const bell = w.addBody(boxDesc('bell', { x: 0, y: 0 }, ['bell']))
    w.addRule({ when: { event: 'contact', a: 'ball', b: 'bell' }, then: [{ do: 'emit', name: 'ding' }] })

    evaluateContactRules(w.rs, w.ctx, [pair(ball, bell)], 1)
    expect(w.events.filter((e) => e.type === 'emit')).toEqual([{ type: 'emit', name: 'ding' }])
  })
})

describe('matching', () => {
  it('does nothing for a tag pair that does not match', () => {
    const w = miniWorld()
    const ball = w.addBody(boxDesc('ball', { x: 0, y: 2 }, ['ball']))
    const pad = w.addBody(boxDesc('pad', { x: 0, y: 0 }, ['pad']))
    w.addRule({
      when: { event: 'contact', a: 'ball', b: 'spike' },
      then: [{ do: 'score', amount: 10 }, { do: 'destroy', target: 'a' }],
    })

    evaluateContactRules(w.rs, w.ctx, [pair(ball, pad)], 1)
    w.flush()
    expect(w.score()).toBe(0)
    expect(w.events.filter((e) => e.type === 'ruleFired')).toEqual([])
    expect(w.bodies()).toHaveLength(2)
  })

  it('fires once with swapped roles when the manifold orientation is reversed', () => {
    const w = miniWorld()
    const ball = w.addBody(boxDesc('ball', { x: 0, y: 2 }, ['ball']))
    const spike = w.addBody(boxDesc('spike', { x: 0, y: 0 }, ['spike']))
    w.addRule({
      id: 'pop',
      when: { event: 'contact', a: 'ball', b: 'spike' },
      then: [{ do: 'destroy', target: 'b' }],
    })

    // The manifold's A is the spike, so `target: 'b'` must still be the spike.
    evaluateContactRules(w.rs, w.ctx, [pair(spike, ball)], 1)
    w.flush()
    expect(w.events.filter((e) => e.type === 'ruleFired'))
      .toEqual([{ type: 'ruleFired', ruleId: 'pop', a: 'ball', b: 'spike' }])
    expect(w.bodies().map((b) => b.id)).toEqual(['ball'])
  })

  it('fires exactly once when both bodies carry both tags', () => {
    const w = miniWorld()
    const x = w.addBody(boxDesc('x', { x: 0, y: 2 }, ['ball', 'spike']))
    const y = w.addBody(boxDesc('y', { x: 0, y: 0 }, ['ball', 'spike']))
    w.addRule({ when: { event: 'contact', a: 'ball', b: 'spike' }, then: [{ do: 'score', amount: 1 }] })

    evaluateContactRules(w.rs, w.ctx, [pair(x, y)], 1)
    expect(w.score()).toBe(1)
  })

  it('does not fire on self-contact', () => {
    const w = miniWorld()
    const x = w.addBody(boxDesc('x', { x: 0, y: 2 }, ['ball', 'spike']))
    w.addRule({ when: { event: 'contact', a: 'ball', b: 'spike' }, then: [{ do: 'score', amount: 1 }] })

    evaluateContactRules(w.rs, w.ctx, [pair(x, x)], 1)
    expect(w.score()).toBe(0)
  })

  it('keeps contact and sensor rules apart, and binds a sensor rule a to the sensor body', () => {
    const w = miniWorld()
    const zone = w.addBody(boxDesc('zone', { x: 0, y: 0 }, ['zone'], { sensor: true }))
    const ball = w.addBody(boxDesc('ball', { x: 0, y: 2 }, ['ball']))
    w.addRule({ id: 'c', when: { event: 'contact', a: 'zone', b: 'ball' }, then: [{ do: 'score', amount: 1 }] })
    w.addRule({ id: 's', when: { event: 'sensor', a: 'zone', b: 'ball' }, then: [{ do: 'score', amount: 100 }] })

    // A sensor pair: only the sensor rule may see it.
    evaluateContactRules(w.rs, w.ctx, [pair(ball, zone, 0, 0, true)], 1)
    expect(w.score()).toBe(100)
    expect(w.events.filter((e) => e.type === 'ruleFired'))
      .toEqual([{ type: 'ruleFired', ruleId: 's', a: 'zone', b: 'ball' }])

    // A solid pair: only the contact rule may see it.
    evaluateContactRules(w.rs, w.ctx, [pair(ball, zone, 0, 0, false)], 1)
    expect(w.score()).toBe(101)
  })

  it('reads only the first n events of a longer buffer', () => {
    const w = miniWorld()
    const ball = w.addBody(boxDesc('ball', { x: 0, y: 2 }, ['ball']))
    const pad = w.addBody(boxDesc('pad', { x: 0, y: 0 }, ['pad']))
    w.addRule({ when: { event: 'contact', a: 'ball', b: 'pad' }, then: [{ do: 'score', amount: 1 }] })

    evaluateContactRules(w.rs, w.ctx, [pair(ball, pad), pair(ball, pad), pair(ball, pad)], 1)
    expect(w.score()).toBe(1)
  })
})

describe('ordering', () => {
  it('applies two rules firing in the same sub-step in rule creation order', () => {
    const w = miniWorld()
    const ball = w.addBody(boxDesc('ball', { x: 0, y: 2 }, ['ball']))
    const pad = w.addBody(boxDesc('pad', { x: 0, y: 0 }, ['pad']))
    w.addRule({ id: 'first', when: { event: 'contact', a: 'ball', b: 'pad' }, then: [{ do: 'emit', name: 'one' }] })
    w.addRule({ id: 'second', when: { event: 'contact', a: 'ball', b: 'pad' }, then: [{ do: 'emit', name: 'two' }] })

    evaluateContactRules(w.rs, w.ctx, [pair(ball, pad)], 1)
    expect(w.events.filter((e) => e.type !== 'bodyAdded').map((e) => e.ruleId ?? e.name))
      .toEqual(['first', 'one', 'second', 'two'])
  })

  it('iterates events in contact-array order within one rule', () => {
    const w = miniWorld()
    const ball = w.addBody(boxDesc('ball', { x: 0, y: 2 }, ['ball']))
    const p1 = w.addBody(boxDesc('p1', { x: 0, y: 0 }, ['pad']))
    const p2 = w.addBody(boxDesc('p2', { x: 2, y: 0 }, ['pad']))
    w.addRule({ when: { event: 'contact', a: 'ball', b: 'pad' }, then: [{ do: 'emit', name: 'hit' }] })

    evaluateContactRules(w.rs, w.ctx, [pair(ball, p2), pair(ball, p1)], 2)
    expect(w.events.filter((e) => e.type === 'ruleFired').map((e) => e.b)).toEqual(['p2', 'p1'])
  })

  /**
   * The third of ADR-004's three ordering levels, and the one that was unpinned (D017). Rule
   * order and event order were already asserted above; reversing the *within-rule* action loop
   * passed all 41 tests.
   */
  it('applies the actions of one rule in `then` array order', () => {
    const w = miniWorld()
    const ball = w.addBody(boxDesc('ball', { x: 0, y: 2 }, ['ball']))
    const pad = w.addBody(boxDesc('pad', { x: 0, y: 0 }, ['pad']))
    w.addRule({
      when: { event: 'contact', a: 'ball', b: 'pad' },
      then: [{ do: 'emit', name: 'one' }, { do: 'emit', name: 'two' }],
    })

    evaluateContactRules(w.rs, w.ctx, [pair(ball, pad)], 1)
    expect(w.events.filter((e) => e.type === 'emit').map((e) => e.name)).toEqual(['one', 'two'])
  })

  /**
   * And the same ordering as *physics*, which is why it is not a cosmetic property: `setMaterial`
   * changes the body's mass before `applyImpulse` divides by it. The unit box has density 1 and
   * area 1, so `invMass` is 1 and an impulse of 4 would give `vx = 4`; the `heavy` material's
   * density of 4 makes the mass 4 first, so `vx = 1`. Reversed, this rule gives 4.
   */
  it('lets an earlier action change what a later one computes: setMaterial then applyImpulse', () => {
    const w = miniWorld({ heavy: { density: 4, restitution: 0.1, friction: 0.5 } })
    const ball = w.addBody(boxDesc('ball', { x: 0, y: 2 }, ['ball']))
    const pad = w.addBody(boxDesc('pad', { x: 0, y: 0 }, ['pad']))
    w.addRule({
      when: { event: 'contact', a: 'ball', b: 'pad' },
      then: [
        { do: 'setMaterial', target: 'a', material: 'heavy' },
        { do: 'applyImpulse', target: 'a', impulse: { x: 4, y: 0 } },
      ],
    })

    evaluateContactRules(w.rs, w.ctx, [pair(ball, pad)], 1)
    expect(w.s.mass[ball]).toBeCloseTo(4, 12)
    expect(w.s.vx[ball]).toBeCloseTo(1, 12)
  })

  it('fires ruleFired with the assigned id when RuleDesc.id was omitted', () => {
    const w = miniWorld()
    const ball = w.addBody(boxDesc('ball', { x: 0, y: 2 }, ['ball']))
    const pad = w.addBody(boxDesc('pad', { x: 0, y: 0 }, ['pad']))
    const given = w.addRule({ id: 'named', when: { event: 'contact', a: 'ball', b: 'pad' }, then: [] })
    const assigned = w.addRule({ when: { event: 'contact', a: 'ball', b: 'pad' }, then: [] })
    expect(given).toBe('named')
    expect(assigned).toBe('r1')

    evaluateContactRules(w.rs, w.ctx, [pair(ball, pad)], 1)
    expect(w.events.filter((e) => e.type === 'ruleFired').map((e) => e.ruleId)).toEqual(['named', 'r1'])
  })
})

describe('interval rules', () => {
  /** The implementation's accumulator, restated: repeated addition of `h`, never `t / h`. */
  function reference(every: number, h: number, steps: number): { count: number; first: number } {
    let timer = 0
    let count = 0
    let first = -1
    for (let n = 1; n <= steps; n++) {
      const t = timer + h
      if (t < every) { timer = t; continue }
      const rest = t - every
      timer = rest >= every ? 0 : rest
      count++
      if (first < 0) first = n
    }
    return { count, first }
  }

  it('fires on the sub-step repeated addition reaches everySeconds, not on ceil(t / h)', () => {
    const w = miniWorld()
    w.addRule({ id: 'tick', when: { event: 'interval', everySeconds: 0.5 }, then: [{ do: 'score', amount: 1 }] })

    const firedAt: number[] = []
    for (let n = 1; n <= 600; n++) {
      const before = w.score()
      evaluateIntervalRules(w.rs, w.ctx, H)
      if (w.score() !== before) firedAt.push(n)
    }

    const ref = reference(0.5, H, 600)
    expect(firedAt).toHaveLength(ref.count)
    expect(firedAt[0]).toBe(ref.first)
    // The h = 1/60 trap: thirty additions of 1/60 are 0.49999999999999994, so the first firing
    // is sub-step 31, and Math.ceil(0.5 / H) = 30 is wrong.
    expect(firedAt[0]).toBe(31)
    // And the drift compounds: the firings land on 31, 61, 91 ... 571, so 600 sub-steps of a
    // 0.5 s rule give **19** firings, not the 20 that 600 / 30 suggests.
    expect(firedAt).toEqual([31, 61, 91, 121, 151, 181, 211, 241, 271, 301, 331, 361, 391, 421,
                             451, 481, 511, 541, 571])
    expect(ref.count).toBe(19)
    expect(w.score()).toBe(19)
  })

  it('treats everySeconds <= 0 as the sub-step length and fires once per sub-step', () => {
    const w = miniWorld()
    w.addRule({ when: { event: 'interval', everySeconds: 0 }, then: [{ do: 'score', amount: 1 }] })
    w.addRule({ when: { event: 'interval', everySeconds: -3 }, then: [{ do: 'score', amount: 1 }] })
    w.addRule({
      when: { event: 'interval', everySeconds: undefined as unknown as number },
      then: [{ do: 'score', amount: 1 }],
    })

    for (let n = 0; n < 10; n++) evaluateIntervalRules(w.rs, w.ctx, H)
    expect(w.score()).toBe(30)
  })

  it('caps at one firing per sub-step and discards the backlog rather than growing the timer', () => {
    const w = miniWorld()
    w.addRule({ when: { event: 'interval', everySeconds: H / 10 }, then: [{ do: 'score', amount: 1 }] })

    for (let n = 0; n < 100; n++) evaluateIntervalRules(w.rs, w.ctx, H)
    expect(w.score()).toBe(100)
    expect(w.rs.timer[0]).toBe(0)
  })

  it('reports ruleFired with no bodies, and skips actions that need a target', () => {
    const w = miniWorld()
    const ball = w.addBody(boxDesc('ball', { x: 0, y: 2 }, ['ball']))
    w.addRule({
      id: 'tick',
      when: { event: 'interval', everySeconds: 0 },
      then: [
        { do: 'destroy', target: 'a' },
        { do: 'applyImpulse', target: 'b', impulse: { x: 9, y: 9 } },
        { do: 'setMaterial', target: 'a', material: 'rubber' },
        { do: 'emit', name: 'tock' },
      ],
    })

    evaluateIntervalRules(w.rs, w.ctx, H)
    w.flush()
    expect(w.events.filter((e) => e.type === 'ruleFired'))
      .toEqual([{ type: 'ruleFired', ruleId: 'tick', a: undefined, b: undefined }])
    expect(w.bodies()).toHaveLength(1)
    expect(w.s.vx[ball]).toBe(0)
    expect(w.diagnostics).toEqual([])
  })

  it('ignores contact rules, and evaluateContactRules ignores interval rules', () => {
    const w = miniWorld()
    const ball = w.addBody(boxDesc('ball', { x: 0, y: 2 }, ['ball']))
    const pad = w.addBody(boxDesc('pad', { x: 0, y: 0 }, ['pad']))
    w.addRule({ when: { event: 'contact', a: 'ball', b: 'pad' }, then: [{ do: 'score', amount: 1 }] })
    w.addRule({ when: { event: 'interval', everySeconds: 0 }, then: [{ do: 'score', amount: 1000 }] })

    evaluateIntervalRules(w.rs, w.ctx, H)
    expect(w.score()).toBe(1000)
    evaluateContactRules(w.rs, w.ctx, [pair(ball, pad)], 1)
    expect(w.score()).toBe(1001)
  })

  it('does not advance the timer for a non-positive h', () => {
    const w = miniWorld()
    w.addRule({ when: { event: 'interval', everySeconds: 0.5 }, then: [{ do: 'score', amount: 1 }] })
    evaluateIntervalRules(w.rs, w.ctx, 0)
    evaluateIntervalRules(w.rs, w.ctx, Number.NaN)
    expect(w.rs.timer[0]).toBe(0)
    expect(w.score()).toBe(0)
  })

  /**
   * The test above cannot see the `step <= 0` guard at all (D018): its `everySeconds` is 0.5, so
   * `t = 0 < 0.5` keeps it inert whether the guard is `<= 0` or `< 0`. An `everySeconds <= 0`
   * rule means "every sub-step", which makes `every` equal to `step`, so at `h = 0` the test
   * `t >= every` is `0 >= 0` and the rule fires once per call — a rule firing on a sub-step
   * that did not advance time. The guard is the only thing stopping it.
   */
  it('does not fire an every-sub-step rule when h is zero or non-finite', () => {
    const w = miniWorld()
    w.addRule({ when: { event: 'interval', everySeconds: 0 }, then: [{ do: 'score', amount: 1 }] })
    evaluateIntervalRules(w.rs, w.ctx, 0)
    evaluateIntervalRules(w.rs, w.ctx, Number.NaN)
    evaluateIntervalRules(w.rs, w.ctx, -H)
    expect(w.score()).toBe(0)
    expect(w.events.filter((e) => e.type === 'ruleFired')).toEqual([])
  })
})

describe('malformed descs', () => {
  it('ignores what it cannot read instead of throwing inside step()', () => {
    const w = miniWorld()
    const ball = w.addBody(boxDesc('ball', { x: 0, y: 2 }, ['ball']))
    const pad = w.addBody(boxDesc('pad', { x: 0, y: 0 }, ['pad']))
    w.addRule({ when: undefined as never, then: [{ do: 'score', amount: 1 }] })
    w.addRule({ when: { event: 'contact', a: 'ball', b: undefined as never }, then: [{ do: 'score', amount: 1 }] })
    w.addRule({ when: { event: 'contact', a: 'ball', b: 'pad' }, then: undefined as never })
    w.addRule({
      when: { event: 'contact', a: 'ball', b: 'pad' },
      then: [
        null as never,
        { do: 'teleport' } as never,
        { do: 'spawn', body: null as never },
        { do: 'score', amount: Number.NaN },
        { do: 'emit', name: 42 as never },
        { do: 'score', amount: 5 },
      ],
    })

    expect(() => {
      evaluateContactRules(w.rs, w.ctx, [pair(ball, pad)], 1)
      evaluateIntervalRules(w.rs, w.ctx, H)
      w.flush()
    }).not.toThrow()
    expect(w.score()).toBe(5)
    expect(w.bodies()).toHaveLength(2)
    expect(w.events.filter((e) => e.type === 'emit')).toEqual([])
  })
})

describe('determinism', () => {
  /** Everything the two runs must agree on, bit for bit. */
  function run(): { events: string; raw: number[] } {
    const w = miniWorld({ rubber: { density: 4, restitution: 0.85, friction: 0.7 } })
    const ball = w.addBody(boxDesc('ball', { x: 0.25, y: 2.5 }, ['ball'], { density: 1.7 }))
    const pad = w.addBody(boxDesc('pad', { x: 0, y: 0 }, ['pad']))
    const spike = w.addBody(boxDesc('spike', { x: 3, y: 0 }, ['spike']))
    w.addRule({
      when: { event: 'contact', a: 'ball', b: 'pad' },
      then: [
        { do: 'score', amount: 7 },
        { do: 'applyImpulse', target: 'a', impulse: { x: 0.3, y: 1.1 } },
        { do: 'setMaterial', target: 'a', material: 'rubber' },
        { do: 'spawn', at: 'contact', body: { shape: { kind: 'circle', radius: 0.3 }, position: { x: 0, y: 0 }, id: 'coin' } },
      ],
    })
    w.addRule({ when: { event: 'contact', a: 'ball', b: 'spike' }, then: [{ do: 'destroy', target: 'b' }] })
    w.addRule({ when: { event: 'interval', everySeconds: 0.5 }, then: [{ do: 'emit', name: 'tick' }, { do: 'score', amount: -1 }] })

    for (let n = 0; n < 120; n++) {
      evaluateIntervalRules(w.rs, w.ctx, H)
      if (n === 10) evaluateContactRules(w.rs, w.ctx, [pair(ball, pad, 0.125, -0.5), pair(ball, spike)], 2)
      w.flush()
    }

    const raw: number[] = [w.score(), w.s.count]
    for (let i = 0; i < w.s.count; i++) {
      raw.push(w.s.cx[i], w.s.cy[i], w.s.vx[i], w.s.vy[i], w.s.density[i], w.s.mass[i], w.s.inertia[i])
    }
    for (let k = 0; k < w.rs.count; k++) raw.push(w.rs.timer[k])
    return { events: JSON.stringify(w.events), raw }
  }

  it('is bit-identical across two independent runs', () => {
    const a = run()
    const b = run()
    expect(a.events).toBe(b.events)
    expect(a.raw).toHaveLength(b.raw.length)
    for (let i = 0; i < a.raw.length; i++) expect(Object.is(a.raw[i], b.raw[i])).toBe(true)
  })
})

describe('sleep interaction', () => {
  it('leaves the Asleep bit alone for a rule that touches no body', () => {
    const w = miniWorld()
    const ball = w.addBody(boxDesc('ball', { x: 0, y: 2 }, ['ball']))
    sleep(w.s, ball)
    w.addRule({ when: { event: 'interval', everySeconds: 0 }, then: [{ do: 'score', amount: 1 }] })

    evaluateIntervalRules(w.rs, w.ctx, H)
    expect(w.s.flags[ball] & BodyFlag.Asleep).toBe(BodyFlag.Asleep)
  })
})
