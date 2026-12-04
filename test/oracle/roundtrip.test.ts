/**
 * ORACLE: §3 serialise/load round-trip. "`serialize()` followed by `loadScene()` must reproduce
 * the exact simulation state, including velocities, sleep state and score, such that both worlds
 * then step identically."
 *
 * **Tolerance: none**, same reasoning as `determinism.test.ts` — §3 says *exact*, and the whole
 * failure mode here is a state field that is nearly right. A round-trip that forgets the
 * warm-start cache matches to 15 digits at t0 and diverges 120 steps later
 * (`factory/state/TRAPS.md`); a tolerance at t0 would pass it.
 *
 * `runtime-probe.ts` round-trips a five-circle world after 90 steps and then steps both 120
 * more. This file goes past it in four directions, each one a state field the probe's scene
 * cannot reach:
 *
 *  - **300 further sub-steps**, not 120, and the round-trip is taken at four different moments —
 *    including one where the pile is **asleep**, which is the only time the sleep flag, the sleep
 *    timer and the touching sets are all non-trivial at once.
 *  - **Velocities, sleep state and score asserted by name**, because §3 names them, and because a
 *    world whose bodies have all settled to zero velocity cannot tell a preserved velocity from
 *    a dropped one.
 *  - **The no-`state` path** (ADR-011): a hand-authored scene with no `state` block, which is
 *    what the eight benchmark scenes and the §5 file loader use.
 *  - **D026**: `loadScene` must not alias the scene object it was handed.
 */
import { describe, expect, it } from 'vitest'
import {
  box, busyWorld, circle, createWorld, expectExact, expectSameProgress, ground, loadScene, steps,
  viaJson,
} from './harness'
import type { Scene, SimEvent, World } from './harness'

/** Serialise, JSON round-trip, reload. The JSON hop is what the app's save/load really does. */
const reload = (w: World): World => loadScene(viaJson(w.serialize()))

describe('ORACLE §3 round-trip: exact at t0 and after 300 further sub-steps', () => {
  // 240 is mid-settle (bodies in flight and in contact), 700 is after the pile has gone to
  // sleep. Both matter and they fail for different reasons: the first needs the warm-start cache
  // and the touching sets, the second needs the sleep flags and timers.
  for (const at of [1, 60, 240, 700]) {
    it(`round-trips a 20-body pile taken at sub-step ${at}`, () => {
      const w = busyWorld()
      steps(w, at)
      const w2 = reload(w)

      expectExact(w, w2, `t0 after a round-trip at sub-step ${at}`)
      expectSameProgress(w, w2, `t0 after a round-trip at sub-step ${at}`)

      for (let n = 1; n <= 300; n++) {
        w.step(); w2.step()
        if (n % 100 === 0) expectExact(w, w2, `${n} sub-steps past a round-trip at ${at}`)
      }
      expectExact(w, w2, `300 sub-steps past a round-trip at ${at}`)
      expectSameProgress(w, w2, `300 sub-steps past a round-trip at ${at}`)
    })
  }

  it('preserves velocity, sleep state and score by name, not only by consequence', () => {
    // A world where all three are non-trivial *at the moment of the save*: some bodies moving
    // fast, some asleep, and a score accumulated by a rule. A settled world cannot distinguish a
    // preserved velocity from a zeroed one, which is how this requirement gets lost.
    const w = createWorld({ seed: 4 })
    w.addBody(ground())
    w.addBody(box('resting', -4, 0.5, 1, 1, { restitution: 0, friction: 0.5, tags: ['pad'] }))
    w.addBody(circle('flung', 0, 4, 0.3,
      { velocity: { x: 5.5, y: 2.25 }, angularVelocity: -3.75, restitution: 0.3, tags: ['ball'] }))
    w.addRule({ when: { event: 'interval', everySeconds: 0.25 }, then: [{ do: 'score', amount: 7 }] })

    // Long enough for `resting` to be asleep and short enough that `flung` is still in the air.
    steps(w, 40)
    const sleeper = w.getBody('resting')!
    const mover = w.getBody('flung')!
    expect(sleeper.asleep).toBe(true)
    expect(mover.asleep).toBe(false)
    expect(Math.hypot(mover.velocity.x, mover.velocity.y)).toBeGreaterThan(1)
    expect(w.score()).toBeGreaterThan(0)

    const w2 = reload(w)
    const sleeper2 = w2.getBody('resting')!
    const mover2 = w2.getBody('flung')!

    expect(sleeper2.asleep).toBe(true)
    expect(mover2.asleep).toBe(false)
    expect(Object.is(mover2.velocity.x, mover.velocity.x)).toBe(true)
    expect(Object.is(mover2.velocity.y, mover.velocity.y)).toBe(true)
    expect(Object.is(mover2.angularVelocity, mover.angularVelocity)).toBe(true)
    expect(w2.score()).toBe(w.score())

    // And the sleep *timer*, which is invisible at t0 and worth up to 0.5 s of divergence: the
    // sleeper must not need another full `timeToSleep` to settle again (ADR-011). Asserted by
    // stepping both and demanding bit-identity rather than by reading a private field.
    steps(w, 200); steps(w2, 200)
    expectExact(w, w2, 'velocity/sleep/score world, 200 sub-steps past the round-trip')
    expect(w2.score()).toBe(w.score())
  })

  it('preserves a partially matured sleep timer, which is invisible at t0', () => {
    // Found by mutation: `serialize()` writing `sleepTimer: 0` for every body **survives** every
    // test above. The timer is not part of §2 state, so a world reloaded with it zeroed is
    // bit-identical at t0 and for as long as the body keeps moving — it only diverges at the
    // moment the original falls asleep and the copy does not, up to `timeToSleep` (0.5 s) later.
    //
    // The round-trip therefore has to be taken while a body's timer is *running and immature*: a
    // single box placed at rest sleeps on sub-step 31 (`factory/state/TRAPS.md`: 31, not 30), so
    // the save goes in at 20 with two thirds of a timer accumulated. Measured: the original
    // sleeps at 31 and a timer-less copy at 51, exactly 31 sub-steps after the load.
    const build = (): World => {
      const w = createWorld()
      w.addBody(ground())
      w.addBody(box('crate', 0, 0.5, 1, 1, { restitution: 0, friction: 0.5 }))
      return w
    }
    const w = build()
    steps(w, 20)
    expect(w.getBody('crate')!.asleep).toBe(false)

    const w2 = reload(w)
    expectExact(w, w2, 'mid-timer round-trip at t0')

    // The two must fall asleep on the *same* sub-step.
    let a = -1, b = -1
    for (let n = 21; n <= 120; n++) {
      w.step(); w2.step()
      if (a < 0 && w.getBody('crate')!.asleep) a = n
      if (b < 0 && w2.getBody('crate')!.asleep) b = n
    }
    expect(a).toBe(31)
    expect(b).toBe(a)
    expectExact(w, w2, 'mid-timer round-trip, 100 sub-steps on')
  })

  it('does not re-fire contactBegin or re-score for contacts that already existed', () => {
    // Also found by mutation: `serialize()` emitting an empty `touching` set survives every
    // position-and-velocity comparison in this file, because a re-fired `contactBegin` does not
    // move anything. What it does is re-trigger every contact *rule* — so `07-domino-rules`
    // re-scores every time a scene is saved and reloaded, and the two worlds diverge in **score**
    // rather than in state (ADR-011 says exactly this).
    //
    // The pile must still be **awake** when the save is taken, which took a second attempt to
    // get right: a sleeping pile produces no constraints at all, so with the touching set dropped
    // there are no manifolds to re-begin from and the mutant survives. Measured with the set
    // dropped and the save taken mid-settle: the loaded world fires 5 extra `contactBegin` events
    // and its score jumps from 5 to 10 while the original's stays at 5. With the save taken after
    // the pile has slept, both report 5 and nothing fires — a false green.
    const w = createWorld()
    w.addBody(ground({ tags: ['ground'] }))
    // Spaced, so the pile is still landing at sub-step 45 rather than asleep since 31.
    for (let k = 0; k < 5; k++) {
      w.addBody(box(`s${k}`, 0, 0.5 + k * 1.2, 1, 1, { restitution: 0, friction: 0.5, tags: ['crate'] }))
    }
    w.addRule({
      id: 'touchdown', when: { event: 'contact', a: 'crate', b: 'ground' },
      then: [{ do: 'score', amount: 1 }],
    })
    w.addRule({
      id: 'pileup', when: { event: 'contact', a: 'crate', b: 'crate' },
      then: [{ do: 'score', amount: 1 }],
    })
    steps(w, 45)
    const scored = w.score()
    expect(scored).toBeGreaterThan(0)       // the rules did fire while the pile landed
    expect(w.bodies().filter(b => b.asleep)).toHaveLength(0)   // and it is not asleep yet

    const w2 = reload(w)
    const fired: SimEvent[] = []
    w2.on('contactBegin', e => { fired.push(e) })
    w2.on('ruleFired', e => { fired.push(e) })
    expect(w2.score()).toBe(scored)

    steps(w, 120); steps(w2, 120)
    expect(fired).toEqual([])               // nothing re-began, so nothing re-fired
    expect(w2.score()).toBe(scored)
    expect(w.score()).toBe(scored)
    expectExact(w, w2, 'settled pile with contact rules, 120 sub-steps past a round-trip')
  })

  it('a serialised world re-serialises byte-identically', () => {
    // Stronger than state equality and much easier to debug when it breaks: if the two worlds
    // agree on every double but their scenes differ, the difference is a state field `serialize`
    // writes and `loadScene` ignores — which is exactly the shape ADR-011's tripwire describes.
    const w = busyWorld(9)
    steps(w, 300)
    const first = JSON.stringify(w.serialize())
    const w2 = loadScene(JSON.parse(first) as Scene)
    expect(JSON.stringify(w2.serialize())).toBe(first)
    steps(w, 120); steps(w2, 120)
    expect(JSON.stringify(w2.serialize())).toBe(JSON.stringify(w.serialize()))
  })

  it('a hand-authored scene with no state block loads and runs (ADR-011 second path)', () => {
    // What the eight §6 benchmark scenes and the §5 file loader exercise. The `state` block is
    // optional by design, so this path has nothing to be exact *against* — the property is that
    // two loads of the same authored scene are bit-identical to each other and to an `addBody`
    // sequence in the same declared order.
    const scene: Scene = {
      version: 1,
      name: 'authored',
      world: { gravity: { x: 0, y: -9.81 }, fixedTimeStep: 1 / 60, seed: 0 },
      materials: { rubber: { density: 1.2, restitution: 0.85, friction: 0.5 } },
      bodies: [
        { shape: { kind: 'box', width: 40, height: 1 }, position: { x: 0, y: -0.5 },
          id: 'ground', static: true, restitution: 0, friction: 0.5 },
        { shape: { kind: 'circle', radius: 0.3 }, position: { x: 0, y: 3 },
          id: 'ball', material: 'rubber', tags: ['ball'] },
        { shape: { kind: 'box', width: 0.5, height: 0.5 }, position: { x: 0.2, y: 5 },
          id: 'crate', angle: 0.3 },
      ],
      joints: [{ kind: 'distance', a: 'crate', b: null, length: 2, stiffness: 2, damping: 0.5 }],
      rules: [{ id: 'r', when: { event: 'contact', a: 'ball', b: 'ball' }, then: [{ do: 'score', amount: 1 }] }],
    }
    const a = loadScene(scene), b = loadScene(viaJson(scene))
    steps(a, 400); steps(b, 400)
    expectExact(a, b, 'two loads of one authored scene')

    // The material table resolved: `rubber`'s density is 1.2, so the ball's mass is 1.2x the
    // default-density disc of the same radius.
    const ball = a.getBody('ball')!
    expect(ball.mass).toBeCloseTo(1.2 * Math.PI * 0.3 * 0.3, 12)

    // And that authored world now round-trips exactly, which is the property the app needs after
    // a user loads a benchmark scene, runs it and saves it again.
    const c = reload(a)
    expectExact(a, c, 'authored scene, run, saved, reloaded')
    steps(a, 300); steps(c, 300)
    expectExact(a, c, 'authored scene, 300 sub-steps past a re-save')
  })

  it('D026: loadScene does not alias the scene object it was given', () => {
    // The mirror of `warmstart.test.ts`'s export-copy assertion, asserted where it matters.
    // D026: `importWarmStart` storing the caller's entries rather than copies survives the whole
    // unit suite, and at `loadScene` it means a world built from parsed scene JSON has the solver
    // mutating the scene's own objects every sub-step — so the app's "reset to the loaded scene"
    // would reset to whatever the simulation last wrote.
    const w = busyWorld(11)
    steps(w, 180)
    const scene = viaJson(w.serialize())
    const before = JSON.stringify(scene)
    expect((scene.state?.warmStart ?? []).length).toBeGreaterThan(0)   // not a vacuous test

    const loaded = loadScene(scene)
    steps(loaded, 120)
    expect(JSON.stringify(scene)).toBe(before)

    // And the scene is still reloadable to the same world it first produced, which is what the
    // §7.1 `reset()` hook does.
    const again = loadScene(scene)
    steps(again, 120)
    expectExact(loaded, again, 'two worlds loaded from one scene object, 120 sub-steps apart')
  })
})
