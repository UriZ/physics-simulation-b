/**
 * ORACLE: §1.4 determinism. "The same scene plus the same number of `step()` calls must produce
 * bit-identical state, across runs and across machines."
 *
 * **Tolerance: none.** This is the one property in the suite with no tolerance at all, because
 * §1.4 asks for bit-identity and a tolerance here would make the requirement unfalsifiable: a
 * `toBeCloseTo(_, 10)` passes for an engine that reads `Math.random()` once per thousand steps,
 * which is exactly the defect the requirement exists to forbid. Every comparison goes through
 * `exactDiff`, which is `Object.is` on the raw doubles — see its doc comment for why `Object.is`
 * and not `===`.
 *
 * `factory/gates/fixtures/runtime-probe.ts` already checks two identical worlds over 200 steps
 * with 13 bodies, so this file does not repeat that. What it adds is the three ways two runs can
 * differ while *that* check still passes: a different `step()` call shape, a different
 * construction call order, and a pile that has reached sleep (where a single stray velocity write
 * to a sleeper diverges only after the run that woke it).
 */
import { describe, expect, it } from 'vitest'
import {
  box, busyWorld, circle, createWorld, exactDiff, expectExact, expectSameProgress, ground, H,
  steps,
} from './harness'
import type { World } from './harness'

/** A world with one of everything the §2 surface can add, built in a fixed call sequence. */
const everything = (seed = 3): World => {
  const w = createWorld({ seed })
  w.addBody(ground())
  w.addBody(circle('ball', 0, 3, 0.3, { restitution: 0.4, friction: 0.4, tags: ['ball'] }))
  w.addBody(box('crate', 1.4, 2, 0.8, 0.8, { angle: 0.2, restitution: 0.1, tags: ['crate'] }))
  w.addBody(box('sensor', 0, 1.2, 2, 2, { static: true, sensor: true, tags: ['trigger'] }))
  w.addField({ kind: 'drag', linear: 0.05 })
  w.addField({ kind: 'radial', center: { x: 4, y: 4 }, strength: 2, falloff: 'linear' })
  w.addJoint({ kind: 'distance', a: 'crate', b: null, length: 2.2, stiffness: 3, damping: 0.4 })
  w.addRule({ when: { event: 'contact', a: 'ball', b: 'crate' }, then: [{ do: 'score', amount: 2 }] })
  w.addRule({ when: { event: 'interval', everySeconds: 0.3 }, then: [{ do: 'emit', name: 'tick' }] })
  return w
}

describe('ORACLE determinism (§1.4): bit-identical, with no tolerance', () => {
  it('two worlds built by the same call sequence stay bit-identical for 900 sub-steps', () => {
    const a = busyWorld(), b = busyWorld()
    // 900 sub-steps (15 s) rather than 200: the pile does not finish settling until the 600s,
    // and the sleep transition is where a divergence that integrates away a stray write to a
    // sleeping body would first show (`factory/state/TRAPS.md`: sleeping zeroes velocity
    // exactly, so a sleeper is bit-stable *if* nothing writes to it).
    for (let n = 1; n <= 900; n++) {
      a.step(); b.step()
      if (n % 100 === 0) expectExact(a, b, `after ${n} sub-steps`)
    }
    expectExact(a, b, 'after 900 sub-steps')
    expectSameProgress(a, b, 'after 900 sub-steps')
    // Not vacuous: the pile really did reach rest, so the run covered the sleep transition.
    const asleep = a.bodies().filter(x => x.asleep).length
    expect(asleep).toBeGreaterThan(10)
  })

  it('two worlds with every §2 construct stay bit-identical, score and all', () => {
    const a = everything(), b = everything()
    steps(a, 600); steps(b, 600)
    expectExact(a, b, 'fields + joint + rules, 600 sub-steps')
    expectSameProgress(a, b, 'fields + joint + rules, 600 sub-steps')
    expect(a.score()).toBeGreaterThan(0)          // the contact rule did fire
  })

  it('N calls to step() equal one step(N*h), and three of each equal 24', () => {
    // ADR-003: `step()` runs exactly one sub-step and leaves the accumulator alone, while
    // `step(dt)` accumulates and runs whole sub-steps capped at 8. The two paths must reach the
    // same doubles, or the UI's rAF loop and every test in this suite are simulating different
    // engines.
    const a = busyWorld(7), b = busyWorld(7)
    steps(a, 8)
    b.step(8 * H)
    expectExact(a, b, '8 x step() vs step(8h)')
    expect(a.stats().steps).toBe(8)
    expect(b.stats().steps).toBe(8)

    const c = busyWorld(7), d = busyWorld(7)
    steps(c, 24)
    for (let k = 0; k < 3; k++) d.step(8 * H)
    expectExact(c, d, '24 x step() vs 3 x step(8h)')
  })

  it('interleaving the construction calls differently changes nothing', () => {
    // The §2 id counters are per kind (ADR-008) and `bodies()` is in body-creation order, so the
    // *declared* order of the bodies is all that may matter. A world that built its field and
    // rule before its bodies must be bit-identical to one that built them after — otherwise some
    // piece of state is keyed by a global allocation counter and the app's construction order
    // leaks into the physics.
    const bodies = [
      ground(),
      circle('ball', 0, 2, 0.3, { restitution: 0.3, friction: 0.4, tags: ['ball'] }),
      box('crate', 0.5, 4, 0.8, 0.8, { restitution: 0.1, tags: ['crate'] }),
    ]
    const field = { kind: 'drag' as const, linear: 0.1 }
    const rule = {
      when: { event: 'interval' as const, everySeconds: 0.5 },
      then: [{ do: 'score' as const, amount: 1 }],
    }

    const a = createWorld({ seed: 2 })
    for (const d of bodies) a.addBody(d)
    a.addField(field); a.addRule(rule)

    const b = createWorld({ seed: 2 })
    b.addField(field); b.addRule(rule)
    for (const d of bodies) b.addBody(d)

    steps(a, 400); steps(b, 400)
    expectExact(a, b, 'field/rule before vs after the bodies')
    expectSameProgress(a, b, 'field/rule before vs after the bodies')
    expect(a.score()).toBe(13)
    // The serialised form must agree too, not merely the live state: `serialize()` is what the
    // §3 round-trip and the app's save button read.
    expect(JSON.stringify(a.serialize())).toBe(JSON.stringify(b.serialize()))
  })

  it('exactDiff can see a -0 and a NaN, which === and toEqual cannot', () => {
    // A self-test of the comparator, because every assertion above is only as strong as this.
    // `-0` is not hypothetical here: axis-aligned normals and clamped-at-zero joint impulses both
    // produce it (`factory/state/TRAPS.md`), it is arithmetically identical to `0`, and it does
    // not survive `JSON.stringify` — so a `-0` reaching §2 state is a §3 round-trip defect that
    // only `Object.is` reports.
    const w = createWorld()
    w.addBody(circle('b', 0, 0, 0.3))
    const poisoned = {
      ...w,
      bodies: () => w.bodies().map(b => ({ ...b, velocity: { x: -0, y: b.velocity.y } })),
    } as World
    expect(exactDiff(w, poisoned)).toEqual(['body[0] velocity.x: 0 !== -0'])
    expect(-0 === 0).toBe(true)                   // what the naive comparison would have said

    const nanned = {
      ...w,
      bodies: () => w.bodies().map(b => ({ ...b, angle: NaN })),
    } as World
    expect(exactDiff(nanned, nanned)).toEqual([])     // NaN is Object.is-equal to itself
    expect(exactDiff(w, nanned)).toEqual(['body[0] angle: 0 !== NaN'])
  })

  it('no §2-visible field is ever -0 in a resting stack over 200 sub-steps', () => {
    // The consequence of the above, asserted on the engine rather than on the comparator: §2
    // state must be JSON-safe, because `serialize()` is JSON and the §3 round-trip is exact.
    // Measured: zero sightings. A `-0` here is not a physics error, it is a serialisation one.
    const w = createWorld()
    w.addBody(ground())
    for (let k = 0; k < 3; k++) w.addBody(box(`s${k}`, 0, 0.5 + k, 1, 1, { restitution: 0 }))
    const sightings: string[] = []
    for (let n = 0; n < 200; n++) {
      w.step()
      for (const b of w.bodies()) {
        const vals: [string, number][] = [
          ['position.x', b.position.x], ['position.y', b.position.y], ['angle', b.angle],
          ['velocity.x', b.velocity.x], ['velocity.y', b.velocity.y],
          ['angularVelocity', b.angularVelocity],
        ]
        for (const [k, v] of vals) if (Object.is(v, -0)) sightings.push(`${b.id}.${k}@${n}`)
      }
    }
    expect(sightings.slice(0, 5)).toEqual([])
  })
})
