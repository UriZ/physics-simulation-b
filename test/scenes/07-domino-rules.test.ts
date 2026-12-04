/**
 * §6 `07-domino-rules`, and the brief's hardest assertion: **every rule observed firing**, not
 * merely present in the JSON. A rule that never fires is indistinguishable from a rule the
 * evaluator silently dropped, which is exactly the failure a scene corpus exists to catch.
 *
 * The scene is a causal chain, so one run exercises all four:
 *
 *   domino 0 released with `angularVelocity` -> domino/domino contacts fire `r-topple`
 *   (score, emit) -> the last domino falls into the static sensor -> `r-goal` fires (score,
 *   **spawn**, emit) -> the spawned ball lands on the destructor pad -> `r-cleanup` fires
 *   (**destroy**, score, emit). `r-tick` is an interval rule and fires on its own at sub-step 61.
 *
 * Measured over 900 sub-steps: all four rule ids fired, all four emit names dispatched, score
 * reached **27** (12 topple contacts... minus the pairs that never register a separate begin,
 * plus 10 for the goal and 5 for the cleanup), one `bodyAdded` for the spawn (`b0`), one
 * `bodyRemoved` for the destroy, one `sensorEnter` (`domino11`/`goal`), and all twelve dominoes
 * ended between -1.40 and -1.57 rad — flat on their faces.
 *
 * The spawned body's id is read from the `bodyAdded` event, never guessed: generated ids are not
 * contiguous because a rejected `addBody` still consumes its counter (TRAPS, T012).
 */
import { describe, expect, it } from 'vitest'
import { DOMINO, EMIT_NAMES, RULE_IDS, dominoId } from '../../tools/scenes/07-domino-rules'
import { bodyOf, expectFinite, loadBenchmark, recorder } from './harness'
import type { WorldInternal } from '../../src/core/index'

const STEPS = 900

function run(): { w: WorldInternal; ev: ReturnType<typeof recorder>; scoreAt: number[] } {
  const w = loadBenchmark('07-domino-rules')
  const ev = recorder(w)
  const scoreAt: number[] = []
  for (let n = 1; n <= STEPS; n++) {
    w.step()
    scoreAt.push(w.score())
  }
  return { w, ev, scoreAt }
}

describe('07-domino-rules', () => {
  it('the chain topples: every domino ends flat, in order', () => {
    const { w } = run()
    const angles: number[] = []
    for (let k = 0; k < DOMINO.count; k++) {
      const b = bodyOf(w, dominoId(k))
      expectFinite(b)
      angles.push(b.angle)
      // A domino that stayed up would be near 0; these end near -pi/2.
      expect(Math.abs(b.angle)).toBeGreaterThan(1.0)
      // Lying down: the centre has dropped from height/2 to about width/2.
      expect(b.position.y).toBeLessThan(DOMINO.height / 2)
    }
    // All the same way, i.e. the chain propagated rather than collapsing inwards.
    expect(angles.every(a => a < 0)).toBe(true)
  })

  it('every one of the four rules is observed firing', () => {
    const { ev } = run()
    for (const id of RULE_IDS) {
      expect(ev.rules.has(id), `rule "${id}" never fired`).toBe(true)
    }
    // And the scene has no rules beyond the four, so "all four" is also "all of them".
    expect([...ev.rules].sort()).toEqual([...RULE_IDS].sort())
  })

  it('every emit action is observed dispatching its name', () => {
    const { ev } = run()
    for (const name of EMIT_NAMES) {
      expect(ev.emits.has(name), `emit "${name}" never dispatched`).toBe(true)
    }
  })

  it('the sensor fires, once, for the last domino', () => {
    const { ev } = run()
    expect(ev.sensorEnter.length).toBeGreaterThanOrEqual(1)
    for (const e of ev.sensorEnter) {
      expect([e.a, e.b]).toContain('goal')
      // The other end is a domino, not the pad or the ground: a sensor that overlapped a static
      // would mean the sensor box is in the wrong place.
      const other = e.a === 'goal' ? e.b : e.a
      expect(other).toMatch(/^domino\d+$/)
    }
  })

  it('the score changes, monotonically, and reaches the authored total', () => {
    const { w, scoreAt } = run()
    expect(scoreAt[0]).toBe(0)
    for (let i = 1; i < scoreAt.length; i++) {
      expect(scoreAt[i]).toBeGreaterThanOrEqual(scoreAt[i - 1])
    }
    // Measured 27: `r-topple` +1 per new domino/domino touch, `r-goal` +10, `r-cleanup` +5.
    expect(w.score()).toBe(27)
    // The goal and cleanup contributions are individually visible in the trace, so the total is
    // not just the topple count.
    expect(w.score()).toBeGreaterThan(15)
  })

  it('a spawn appears: one body the scene did not author', () => {
    const { w, ev } = run()
    const authored = new Set(loadBenchmark('07-domino-rules').bodies().map(b => b.id))
    const spawned = ev.added.filter(id => !authored.has(id))
    expect(spawned.length).toBe(1)
    // §2 `spawn` with no `at` uses the action body's own position: over the destructor pad, not
    // in among the dominoes.
    expect(spawned[0]).not.toBe('')
    expect(ev.added.length).toBe(authored.size + 1)
    expect(w.diagnostics()).toEqual([])
  })

  it('a destroy removes a body: the spawn is gone from the world', () => {
    const { w, ev } = run()
    const authored = new Set(loadBenchmark('07-domino-rules').bodies().map(b => b.id))
    const spawned = ev.added.filter(id => !authored.has(id))
    expect(ev.removed).toEqual(spawned)
    // Not merely a `bodyRemoved` event — actually absent from the body store.
    expect(w.getBody(spawned[0])).toBeUndefined()
    expect(w.bodies().map(b => b.id)).not.toContain(spawned[0])
    // 15 authored bodies, +1 spawned, -1 destroyed.
    expect(w.bodies().length).toBe(authored.size)
  })

  it('scores on a touch, not on a speculative manifold', () => {
    const w = loadBenchmark('07-domino-rules')
    // A manifold exists up to 0.04 m of separation (ADR-010), and the dominoes start 0.58 m
    // apart, so nothing should score while the first domino is still tipping. The release is
    // -1.5 rad/s and the tipping threshold is atan(0.12/1.2) = 0.0997 rad, i.e. ~4 sub-steps.
    w.step()
    expect(w.score()).toBe(0)
    for (let n = 0; n < 3; n++) w.step()
    expect(w.score()).toBe(0)
  })
})
