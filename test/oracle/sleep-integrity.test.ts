/**
 * ORACLE: D007 — **no body is ever asleep with non-zero velocity.**
 *
 * This is the oracle the orchestrator chose instead of an in-module guard inside `updateSleep`.
 * The reasoning is in D007 and it is worth restating, because it explains the shape of this file:
 * a local guard would make the symptom go away wherever it originated, and the originating bug
 * belongs to the *pipeline* — anything that writes `vx` on a sleeping body without waking it
 * first leaves the island asleep holding motion it will never integrate. Asserted globally, over
 * a long multi-body run, the invariant catches that bug wherever it is, which is better than
 * hiding it at one site.
 *
 * **Tolerance: exactly zero.** Not a bound — `updateSleep` zeroes `vx`, `vy` and `w` outright
 * when it puts an island to sleep (`factory/state/TRAPS.md`), so a sleeping body's velocity is
 * written by an assignment and not reached by arithmetic. Any non-zero value at all is a write
 * that bypassed the wake, which is precisely the defect. This is one of two places in the suite
 * where an exact-float comparison is the right assertion rather than a hostage to the next
 * retune; `-0` counts as zero here, because `-0` is a legitimate product of negating a clamped
 * zero and is arithmetically indistinguishable.
 *
 * The run has to be *long* and *busy* for this to mean anything: the invariant is trivially true
 * for a world where nothing sleeps, and trivially true for one where nothing moves. Every case
 * below asserts that bodies really did sleep, so a regression that broke sleeping entirely cannot
 * pass by making the invariant vacuous.
 */
import { describe, expect, it } from 'vitest'
import { box, busyWorld, circle, createWorld, ground, loadScene, steps, viaJson } from './harness'
import type { World } from './harness'

/** Every violation of "asleep implies zero velocity" over `n` sub-steps, plus sleep coverage. */
function sweep(w: World, n: number) {
  const violations: string[] = []
  let everAsleep = 0
  let maxAsleep = 0
  const slept = new Set<string>()
  for (let k = 1; k <= n; k++) {
    w.step()
    let asleepNow = 0
    for (const b of w.bodies()) {
      if (!b.asleep) continue
      asleepNow++
      slept.add(b.id)
      // `!== 0` rather than a magnitude bound: a sleeping body's velocity is assigned, not
      // computed, so zero is exact. `-0` passes `=== 0`, which is correct.
      if (b.velocity.x !== 0 || b.velocity.y !== 0 || b.angularVelocity !== 0) {
        violations.push(
          `sub-step ${k}: ${b.id} asleep with v=(${b.velocity.x}, ${b.velocity.y}) ` +
          `w=${b.angularVelocity}`)
      }
    }
    maxAsleep = Math.max(maxAsleep, asleepNow)
    everAsleep += asleepNow
  }
  return { violations, everAsleep, maxAsleep, sleptIds: slept }
}

describe('ORACLE D007: no body is ever asleep with non-zero velocity', () => {
  it('holds over 900 sub-steps of a 20-body mixed pile', () => {
    const w = busyWorld()
    const r = sweep(w, 900)
    expect(r.violations.slice(0, 5)).toEqual([])
    // Not vacuous: 17 of the 20 bodies are dynamic and every one of them slept.
    expect(r.maxAsleep).toBe(17)
    expect(r.sleptIds.size).toBe(17)
  })

  it('holds across wake transitions, which is where the write-without-wake happens', () => {
    // The invariant is easy to satisfy in a world that settles once and stays settled. Every §2
    // mutation aimed at a sleeping body is a chance to write velocity without waking it, so this
    // case drives the pile through repeated sleep/wake cycles: a new body thrown in, an impulse
    // applied by a rule, a body destroyed from under a sleeper, a material changed.
    const w = createWorld({ seed: 8 })
    w.addBody(ground())
    for (let k = 0; k < 6; k++) {
      w.addBody(box(`s${k}`, 0, 0.5 + k, 1, 1, { restitution: 0, friction: 0.5, tags: ['crate'] }))
    }
    w.addRule({
      when: { event: 'contact', a: 'bomb', b: 'crate' },
      then: [
        { do: 'applyImpulse', target: 'b', impulse: { x: 0.8, y: 2.5 } },
        { do: 'score', amount: 1 },
        { do: 'destroy', target: 'a' },
      ],
    })

    const violations: string[] = []
    let wakes = 0
    let prevAsleep = new Set<string>()
    for (let k = 1; k <= 1200; k++) {
      // Every 150 sub-steps: throw a body into the settled pile, which must wake it.
      if (k % 150 === 0) {
        w.addBody(circle(`bomb${k}`, 0.2, 8, 0.25,
          { velocity: { x: 0, y: -12 }, restitution: 0.2, friction: 0.4, tags: ['bomb'] }))
      }
      // Every 200: delete a body out of the middle of the pile.
      if (k === 400 && w.getBody('s2') !== undefined) w.removeBody('s2')
      if (k === 800 && w.getBody('s4') !== undefined) w.removeBody('s4')
      w.step()

      const asleepNow = new Set<string>()
      for (const b of w.bodies()) {
        if (!b.asleep) continue
        asleepNow.add(b.id)
        if (b.velocity.x !== 0 || b.velocity.y !== 0 || b.angularVelocity !== 0) {
          violations.push(`sub-step ${k}: ${b.id} v=(${b.velocity.x}, ${b.velocity.y}) ` +
            `w=${b.angularVelocity}`)
        }
      }
      for (const id of prevAsleep) if (!asleepNow.has(id) && w.getBody(id) !== undefined) wakes++
      prevAsleep = asleepNow
    }

    expect(violations.slice(0, 5)).toEqual([])
    // Not vacuous in the way that matters: the pile really did wake up repeatedly, so the
    // invariant was tested across transitions and not only in steady state.
    expect(wakes).toBeGreaterThan(10)
    expect(w.score()).toBeGreaterThan(0)
  })

  it('holds for sleepers inside a field, which never wakes them (ADR-006)', () => {
    // A world-sized drag field writes a force into every body's accumulator every sub-step and
    // must not wake a sleeper — otherwise `08-stress-300` never sleeps and the frame budget is
    // gone. That makes this the most likely place for a velocity write to reach a sleeping body:
    // the force is applied, and only the wake is suppressed.
    const w = createWorld({ seed: 6 })
    w.addBody(ground())
    // Boxes rather than discs, deliberately: a *disc* under the uniform field below never sleeps
    // and the test would be vacuous. That is correct physics, not a defect — this engine has no
    // rolling resistance, so a tangential body force at a disc's centre rolls it forever, and
    // measured, 8 discs stay awake for the whole 900 sub-steps while 8 boxes all sleep.
    for (let k = 0; k < 8; k++) {
      w.addBody(box(`c${k}`, -2 + k * 0.6, 1 + k * 0.5, 0.5, 0.5, { restitution: 0.2, friction: 0.4 }))
    }
    w.addField({ kind: 'drag', linear: 0.4, angular: 0.3 })
    w.addField({ kind: 'uniform', force: { x: 1.5, y: 0 } })
    w.addField({ kind: 'radial', center: { x: 0, y: -4 }, strength: 3, falloff: 'linear' })

    const r = sweep(w, 900)
    expect(r.violations.slice(0, 5)).toEqual([])
    expect(r.maxAsleep).toBeGreaterThan(5)
    // And the sleepers really are frozen rather than merely reported as zero: their positions
    // must not move either, which is what a force applied to a sleeping body would betray.
    const frozen = w.bodies().filter(b => b.asleep).map(b => [b.id, b.position.x, b.position.y])
    steps(w, 300)
    const after = w.bodies().filter(b => b.asleep).map(b => [b.id, b.position.x, b.position.y])
    expect(JSON.stringify(after)).toBe(JSON.stringify(frozen))
  })

  it('holds across a serialise/load round-trip of a sleeping pile', () => {
    // A loaded world restores sleep flags and velocities from two different places in the scene
    // `state` block (ADR-011), so "asleep with a velocity" is reachable by a round-trip that gets
    // one of them right and the other wrong — and it would be invisible at t0 because a sleeping
    // body does not integrate.
    const w = busyWorld(13)
    steps(w, 700)
    expect(w.bodies().filter(b => b.asleep).length).toBeGreaterThan(10)
    const w2 = loadScene(viaJson(w.serialize()))
    for (const b of w2.bodies()) {
      if (!b.asleep) continue
      expect([b.velocity.x, b.velocity.y, b.angularVelocity], `${b.id} loaded asleep and moving`)
        .toEqual([0, 0, 0])
    }
    const r = sweep(w2, 300)
    expect(r.violations.slice(0, 5)).toEqual([])
  })
})
