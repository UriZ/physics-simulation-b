/**
 * §6 `05-newtons-cradle` — and the one scene in the corpus whose named phenomenon the core
 * **does not currently reproduce**. The scene is left exactly as §6 specifies and the shortfall
 * is recorded here and filed as a core defect (T013 handoff `## Requests`); it is not papered
 * over by moving the balls apart, which would make the test pass and the scene a lie.
 *
 * What §6 asks for: five equal touching circles, restitution 1.0, one raised. What a cradle does:
 * the far ball leaves with (nearly) all of the incident speed and the middle three stay still.
 *
 * What this engine does, measured: ball 0 arrives at the bottom at **2.123 m/s** (closed form
 * `sqrt(2gL(1-cos40)) = 2.142`, so the swing itself is right to 0.9%), and the far ball leaves
 * with **1.049 m/s — 49.4% of the incident speed** while balls 2 and 3 pick up 0.52 and 1.03 m/s.
 * That is a cascade, not a transfer.
 *
 * **Mechanism, established by experiment rather than inferred.** `prepareContacts` captures each
 * contact's restitution target from the approach velocity *at the start of the sub-step*, and
 * `applyRestitution` is a single Gauss-Seidel pass (`src/core/solver/contacts.ts`). In a chain of
 * touching bodies the whole collision happens inside one sub-step, so only the ball-0/ball-1
 * contact has a non-zero restitution target — the other three were not approaching when the
 * sub-step began and are therefore perfectly inelastic for it, and one restitution pass cannot
 * propagate the bounce through them.
 *
 * The experiment: widening the initial gap between balls 1..4, so that each pair collides in a
 * *different* sub-step and each gets its own restitution target, recovers the phenomenon exactly.
 *
 *     gap (m) | far / incident | middle-ball peak
 *     --------|----------------|------------------
 *       0.000 |         0.494  |  1.703 m/s
 *       0.001 |         0.496  |  1.790 m/s
 *       0.005 |         0.519  |  1.615 m/s
 *       0.010 |         0.655  |  0.863 m/s
 *       0.019 |         0.994  |  0.111 m/s
 *
 * 0.019 m is the widest gap that still reaches the narrowphase for a stationary pair (TRAPS,
 * T012: `2 * BROAD.margin` is 0.02 m). So the failure is temporal, not a question of sweep
 * counts: the solver resolves a simultaneous multi-contact elastic chain in one pass and cannot.
 *
 * The tests below therefore split in two: the ones that pass pin the scene's premises and the
 * measured behaviour so a regression is caught, and the final `it.fails` block carries §6's
 * actual requirement. When the core gains an iterated restitution pass (or re-derives the target
 * per sweep) that block goes **red**, and whoever fixes it must promote it to a plain `it`.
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
    // Measured 1.049 m/s, 49.4% of incident. This is the *measured baseline*, deliberately not
    // the requirement: see the `it.fails` block below.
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
 * §6's actual requirement. **This block is expected to fail** and `it.fails` is what records
 * that: vitest passes the test when the body throws, so the suite stays green while the defect
 * stays machine-visible, and the moment the core resolves simultaneous elastic chains these two
 * go red and must be promoted to plain `it`.
 */
describe('05-newtons-cradle — §6 requirement, NOT met by the current solver (core defect)', () => {
  it.fails('the far ball leaves with most of the incident speed (measured: 49.4%)', () => {
    const w = loadBenchmark('05-newtons-cradle')
    const { incident, far } = runTransfer(w)
    expect(far / incident).toBeGreaterThan(0.7)
  })

  it.fails('the middle three stay near-still (measured peak: 1.70 m/s)', () => {
    const w = loadBenchmark('05-newtons-cradle')
    const { incident, middlePeak } = runTransfer(w)
    expect(middlePeak).toBeLessThan(0.2 * incident)
  })
})
