/**
 * §6 `05-newtons-cradle`. The scene is exactly as §6 specifies — five equal **touching** circles,
 * restitution 1.0, one raised — and was never reshaped to make a test pass: the shortfall below
 * was filed as core defect D028 and fixed in `src/core/solver/contacts.ts` by T018.
 *
 * What §6 asks for: the far ball leaves with (nearly) all of the incident speed and the middle
 * three stay still. Ball 0 arrives at the bottom at **2.123 m/s** (closed form
 * `sqrt(2gL(1-cos40)) = 2.142`, so the swing itself is right to 0.9%), and the far ball now
 * leaves with **1.697 m/s — 79.9%** of that, with the middle three peaking at **0.304 m/s**.
 *
 * **T013's measurement, kept because it is what the fix is measured against.** Before D028 the
 * far ball left with **1.049 m/s — 49.4%** while the middle three peaked at **1.346 m/s**: a
 * cascade, not a transfer. (T013's handoff and the D028 entry both say 1.703 m/s for that peak.
 * Re-measured against HEAD by T018 with this file's own `runTransfer`, it is 1.346 m/s; the
 * far-ball figure reproduces to the digit.)
 *
 * **Mechanism, established by experiment rather than inferred.** `prepareContacts` can only
 * sample an approach speed that exists at sub-step start, so in a chain of touching bodies only
 * the ball-0/ball-1 contact had a restitution target at all; the other three were still, were
 * therefore perfectly inelastic, and the bounce died in ball 1. T013 pinned it by widening the
 * initial gap between balls 1..4 so each pair collides in a *different* sub-step and gets its own
 * target, which recovered the phenomenon completely:
 *
 *     gap (m) | far / incident | middle-ball peak   (measured on HEAD before the fix)
 *     --------|----------------|------------------
 *       0.000 |         0.494  |  1.346 m/s
 *       0.005 |         0.519  |  1.615 m/s
 *       0.010 |         0.655  |  0.863 m/s
 *       0.019 |         0.994  |  0.111 m/s
 *
 * 0.019 m is the widest gap that still reaches the narrowphase for a stationary pair (TRAPS,
 * T012: `2 * BROAD.margin` is 0.02 m). So the deficiency was temporal, not a question of sweep
 * counts — and the fix is accordingly in *when* a restitution target may be established, not in
 * the iteration counts. `applyRestitution` now lets a contact that an upstream bounce drove into
 * a new approach latch its own target, once, and the wave propagates. The widened-gap rows are
 * left here because they are the experiment that located the defect, and because a cradle test
 * that passes at a gap proves nothing about the touching case §6 actually specifies.
 *
 * The tests below split in two: the first group pins the scene's premises and the behaviour the
 * solver already had right, and the last group is §6's requirement, with the thresholds exactly
 * as T013 wrote them.
 */
import { describe, expect, it } from 'vitest'
import { CRADLE, ballId, ballStart, idealIncidentSpeed } from '../../tools/scenes/05-newtons-cradle'
import { bodyOf, expectFinite, loadBenchmark } from './harness'
import type { WorldInternal } from '../../src/core/index'

interface Transfer {
  incident: number
  impactStep: number
  /** Peak |vx| of ball 4 in the 40 sub-steps after the impact. */
  far: number
  /** Peak |vx| over balls 1..3 in the same window. */
  middlePeak: number
  /** Horizontal velocities five sub-steps after the impact, once the contacts have let go. */
  after: number[]
}

function runTransfer(w: WorldInternal): Transfer {
  const vx = (i: number): number => bodyOf(w, ballId(i)).velocity.x
  let incident = 0
  let impactStep = -1
  let far = 0
  let middlePeak = 0
  let after: number[] = []
  for (let n = 1; n <= 200; n++) {
    w.step()
    if (impactStep < 0) {
      incident = Math.max(incident, vx(0))
      // The impact is when the far ball first moves: the contactBegin stream cannot be used as
      // the trigger, because balls 1..4 start exactly touching and so are already "in contact"
      // on sub-step 1 (with zero impulse).
      if (vx(4) > 0.01) impactStep = n
    } else if (n <= impactStep + 40) {
      far = Math.max(far, vx(4))
      middlePeak = Math.max(middlePeak, Math.abs(vx(1)), Math.abs(vx(2)), Math.abs(vx(3)))
      if (n === impactStep + 5) after = [0, 1, 2, 3, 4].map(vx)
    }
  }
  return { incident, impactStep, far, middlePeak, after }
}

describe('05-newtons-cradle — the scene', () => {
  it('is five equal circles, one raised, the other four exactly touching', () => {
    const w = loadBenchmark('05-newtons-cradle')
    const masses = [0, 1, 2, 3, 4].map(i => bodyOf(w, ballId(i)).mass)
    // Equal masses, to the bit: one shared material and one radius.
    for (const m of masses) expect(m).toBe(masses[0]);
    [1, 2, 3, 4].forEach(i => {
      const gap = bodyOf(w, ballId(i)).position.x - bodyOf(w, ballId(i - 1)).position.x
      if (i === 1) {
        // Ball 0 is the raised one, so this gap is the swing, not a spacing error.
        expect(gap).toBeGreaterThan(2 * CRADLE.radius)
      } else {
        // Exactly touching, to within the generator's 1 µm quantisation — four orders under
        // `COLLIDE.linearSlop`, and far clear of the 0.02 m band where a stationary pair stops
        // reaching the narrowphase at all (TRAPS, T012).
        expect(Math.abs(gap - 2 * CRADLE.radius)).toBeLessThan(1e-6)
      }
      expect(bodyOf(w, ballId(i)).position.y).toBeCloseTo(ballStart(i).y, 6)
    })
  })

  it('the raised ball reaches the bottom at sqrt(2gL(1-cos(raise)))', () => {
    const w = loadBenchmark('05-newtons-cradle')
    const { incident, impactStep } = runTransfer(w)
    expect(idealIncidentSpeed()).toBeCloseTo(2.142477, 6)
    // Measured 2.123 m/s at sub-step 31: the pendulum half of the scene is right to 0.9%.
    expect(impactStep).toBeGreaterThan(20)
    expect(Math.abs(incident - idealIncidentSpeed()) / idealIncidentSpeed()).toBeLessThan(0.02)
  })

  it('conserves horizontal momentum across the collision', () => {
    const w = loadBenchmark('05-newtons-cradle')
    const { incident, after } = runTransfer(w)
    // Equal masses, so the sum of horizontal velocities is the momentum up to one factor.
    const sum = after.reduce((a, b) => a + b, 0)
    // Measured 2.052 against an incident 2.123 — the 3.3% shortfall is the vertical component
    // the five rods take out, not a solver leak. Whatever the transfer *quality*, momentum is
    // not being invented or destroyed.
    expect(Math.abs(sum - incident) / incident).toBeLessThan(0.1)
  })

  it('the far ball does leave, forwards, with a real share of the incident speed', () => {
    const w = loadBenchmark('05-newtons-cradle')
    const { incident, far, after } = runTransfer(w)
    // A floor T013 wrote as the *measured baseline* at 1.049 m/s (49.4% of incident) rather than
    // as the requirement; §6's requirement is the last group below. Now 1.697 m/s (79.9%).
    expect(far).toBeGreaterThan(0.4 * incident)
    expect(after[4]).toBeGreaterThan(0)
    // The incident ball is stopped (and slightly rebounded), which the solver does get right.
    expect(after[0]).toBeLessThan(0.3 * incident)
  })

  it('runs 600 sub-steps without a non-finite state or an escaped ball', () => {
    const w = loadBenchmark('05-newtons-cradle')
    for (let n = 0; n < 600; n++) w.step()
    for (let i = 0; i < CRADLE.count; i++) {
      const b = bodyOf(w, ballId(i))
      expectFinite(b)
      // Every ball is still hanging from its rod: `length` is 1 m and rigid.
      const r = Math.hypot(b.position.x - ((i - 2) * 2 * CRADLE.radius),
                           b.position.y - CRADLE.anchorY)
      expect(Math.abs(r - CRADLE.length)).toBeLessThan(1e-3)
    }
  })
})

/**
 * §6's actual requirement. These two were `it.fails` from T013 until T018 fixed D028 in
 * `src/core/solver/contacts.ts`; the thresholds are untouched from the day they were written.
 * Measured after the fix, at the touching configuration §6 specifies and not at a widened gap:
 * far/incident **0.7993** against the required 0.7, and a middle peak of **0.3042 m/s** against
 * the required `0.2 * incident = 0.4246`.
 */
describe('05-newtons-cradle — §6 requirement', () => {
  it('the far ball leaves with most of the incident speed (measured: 79.9%)', () => {
    const w = loadBenchmark('05-newtons-cradle')
    const { incident, far } = runTransfer(w)
    expect(far / incident).toBeGreaterThan(0.7)
  })

  it('the middle three stay near-still (measured peak: 0.304 m/s)', () => {
    const w = loadBenchmark('05-newtons-cradle')
    const { incident, middlePeak } = runTransfer(w)
    expect(middlePeak).toBeLessThan(0.2 * incident)
  })
})
