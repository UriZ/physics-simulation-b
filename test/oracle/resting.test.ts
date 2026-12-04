/**
 * ORACLE: §4 MUST, "penetration correction that produces neither visible sinking nor jitter".
 *
 * Both halves are asserted as numbers, never as "looks stable":
 *
 *  - **sinking** is the deepest penetration a resting body reaches, bounded against the engine's
 *    own declared `SOLVER.linearSlop`. Measured on a single 1x1 box on ground: **1.07e-11 m** of
 *    peak penetration, which is 2e-9 of a slop — the box lands, the position pass removes the
 *    overlap and nothing re-introduces it. The bound is **0.25 * linearSlop**, because that is
 *    the number that means something physically (a quarter of the tolerance the engine declares
 *    it will leave uncorrected) rather than a restatement of the measurement. A seven-decade gap
 *    between measurement and bound would normally be the D015 mistake; here it is not, because
 *    the quantity is bounded *by construction* at `linearSlop` and anything above a quarter of it
 *    is already visible sinking. The pile tests below are what pin the slop-scale behaviour.
 *  - **jitter** is the per-sub-step position delta once the body has landed. Measured: **0 m**
 *    exactly after sub-step 60, and a peak of 2.65e-11 m during the settle. Bounded at 1e-9 m,
 *    which is 100x the settle peak and 5e-7 of a slop, and is unreachable for anything that
 *    buzzes.
 *
 * A single box is the weakest case, so the file also covers a body whose contact is *not*
 * axis-aligned (a box resting on a slope, where the normal is oblique and the friction cone is
 * what holds it) and a four-high pile (where each interface inherits the one below it).
 *
 * **The first block is the one that earns its keep**, and it exists because mutation testing
 * showed the rest of the file cannot see either `positionIterations: 0` or a 10x `linearSlop`.
 * A resting or stacked body never penetrates far enough for the position pass to act, and bounds
 * expressed as fractions of `linearSlop` move with the constant. Deeply-overlapped bodies plus
 * absolute metre bounds fix both. The reasoning is on that test.
 */
import { describe, expect, it } from 'vitest'
import { box, createWorld, ground, stackOverlap, steps } from './harness'
import type { World } from './harness'
import { SOLVER } from '../../src/core/solver/tuning'
import { SLEEP } from '../../src/core/islands/tuning'

/** Penetration, per-sub-step delta and jitter for one body, over `n` sub-steps. */
function watch(w: World, id: string, n: number, topOf: () => number, settleBy = 60) {
  let peakPen = 0, restPen = 0, peakDelta = 0, restDelta = 0, sleptAt = -1
  let prev = w.getBody(id)!
  for (let k = 1; k <= n; k++) {
    w.step()
    const b = w.getBody(id)!
    const pen = topOf() - (b.position.y - 0.5)
    const delta = Math.hypot(b.position.x - prev.position.x, b.position.y - prev.position.y)
    peakPen = Math.max(peakPen, pen)
    peakDelta = Math.max(peakDelta, delta)
    if (k >= settleBy) { restPen = Math.max(restPen, pen); restDelta = Math.max(restDelta, delta) }
    if (sleptAt < 0 && b.asleep) sleptAt = k
    prev = b
  }
  return { peakPen, restPen, peakDelta, restDelta, sleptAt }
}

describe('ORACLE §4: penetration correction actually corrects penetration', () => {
  it('recovers a 0.3 m overlap to one slop within 20 sub-steps and holds there', () => {
    // **Found by mutation, and it is the most useful test in this file.** Every other assertion
    // here is expressed as a fraction of `SOLVER.linearSlop`, and that makes two mutants
    // invisible:
    //
    //   - `positionIterations: 0` produces **bit-identical** overlap in every resting and stacked
    //     configuration below. The biased velocity solve plus the speculative limit already keep
    //     `sep >= -slop`, so `solveContactPositions` finds nothing to correct and never applies
    //     an impulse. `factory/state/TRAPS.md` says `positionIterations` "does nothing for stack
    //     *settling*"; measured here it does nothing to the *overlap* either, to the last bit.
    //   - `linearSlop: 0.05` (10x) is invisible for the opposite reason: the bounds scale with
    //     the constant, so a slop retune moves the measurement and the bound together. A bound
    //     written in terms of a number `solver-surgeon` owns cannot detect a change to that
    //     number, which is worth remembering before writing another one.
    //
    // A pair spawned **deeply overlapped** is where the position pass is the only mechanism that
    // can act, and an **absolute** bound is what makes the slop change visible. Measured:
    //
    //   | tree | overlap after 1 / 5 / 20 / 240 sub-steps |
    //   |---|---|
    //   | shipped | 0.17985, 0.02658, 0.00501, 0.00500 |
    //   | positionIterations: 0 | 0.30000 at every sample — no recovery at all |
    //   | linearSlop x10 | 0.19818, 0.06829, 0.05001, 0.05000 |
    //
    // Gravity is off so that the correction is the only thing acting; the lower box is static so
    // the whole correction lands on one body and cannot be split away.
    const w = createWorld({ gravity: { x: 0, y: 0 } })
    w.addBody(box('floor', 0, 0, 1, 1, { static: true, restitution: 0, friction: 0.5 }))
    w.addBody(box('sunk', 0, 0.7, 1, 1, { restitution: 0, friction: 0.5 }))
    const overlap = (): number => 1 - (w.getBody('sunk')!.position.y - 0)
    expect(overlap()).toBeCloseTo(0.3, 12)

    // It recovers monotonically rather than popping out in one frame — a correction without
    // `maxLinearCorrection` would eject the box, which is the other failure mode.
    let previous = overlap()
    for (let k = 0; k < 20; k++) {
      w.step()
      const now = overlap()
      expect(now, `overlap grew at sub-step ${k + 1}`).toBeLessThanOrEqual(previous + 1e-12)
      previous = now
    }
    // Absolute, in metres, derived from the shipped slop rather than from the live constant:
    // 0.006 m is 1.2x the 0.005 m the engine currently declares it will leave uncorrected, and a
    // box sunk 6 mm into the floor is the threshold of visible at any sane zoom.
    expect(overlap()).toBeLessThan(0.006)
    steps(w, 220)
    expect(overlap()).toBeLessThan(0.006)
    // And it does not keep correcting past the slop: the box must not drift upwards out of
    // contact, which is what an uncapped correction with no slop would do.
    expect(overlap()).toBeGreaterThan(0.004)
  })

  it('recovers a ten-box stack spawned 0.1 m overlapped at every interface', () => {
    // The same property under load, and the configuration a hand-authored or UI-built scene
    // actually produces. Measured steady-state deepest overlap from sub-step 120 on:
    // **0.05565 m** shipped, 0.10070 m with the position pass off, 0.07241 m at 10x slop — and
    // the top box ends at 9.140 m shipped against 8.596 and 8.861. Note the shipped figure is
    // *well above* one slop: ten interfaces each starting 0.1 m overlapped is a badly
    // initialised scene, and `maxLinearCorrection` deliberately limits how fast it unpacks.
    const ids = Array.from({ length: 10 }, (_, k) => `s${k}`)
    const w = createWorld()
    w.addBody(ground())
    for (const [k, id] of ids.entries()) {
      w.addBody(box(id, 0, 0.5 + k * 0.9, 1, 1, { restitution: 0, friction: 0.5 }))
    }
    let steady = 0
    for (let k = 1; k <= 600; k++) {
      w.step()
      if (k >= 120) steady = Math.max(steady, stackOverlap(w, ids))
    }
    // Absolute bound 0.07 m: 1.26x the shipped measurement, below the 0.0724 m a 10x slop gives
    // and well below the 0.1007 m an absent position pass gives.
    expect(steady).toBeLessThan(0.07)
    // And the pile has unpacked upwards rather than staying compressed: measured top box 9.140 m
    // from a spawned 8.6.
    expect(w.getBody('s9')!.position.y).toBeGreaterThan(9.0)
  })
})

describe('ORACLE §4: a resting box neither sinks nor jitters', () => {
  it('holds under a quarter slop of penetration and 1e-9 m of motion per sub-step', () => {
    const w = createWorld()
    w.addBody(ground())
    w.addBody(box('crate', 0, 0.5, 1, 1, { restitution: 0, friction: 0.5 }))

    const m = watch(w, 'crate', 600, () => 0)

    // Sinking. Measured peak 1.07e-11 m, and the same figure after sub-step 60: the box never
    // sinks at all, it lands within one sub-step and the position pass clears the overlap.
    expect(m.peakPen).toBeLessThan(0.25 * SOLVER.linearSlop)
    expect(m.restPen).toBeLessThan(0.25 * SOLVER.linearSlop)
    // Jitter. Measured peak 2.65e-11 m during the settle and exactly 0 from sub-step 60 on.
    expect(m.peakDelta).toBeLessThan(1e-9)
    expect(m.restDelta).toBeLessThan(1e-9)
    // It is asleep, which is the §4 "resting bodies come to rest and stay at rest" mechanism.
    // Sub-step 31, not 30: thirty additions of 1/60 come to 0.49999999999999994, which fails
    // `>= timeToSleep` (`factory/state/TRAPS.md`).
    expect(m.sleptAt).toBe(31)
    const b = w.getBody('crate')!
    expect(b.position.y).toBeGreaterThan(0.5 - SOLVER.linearSlop)
    expect(b.position.y).toBeLessThanOrEqual(0.5)
  })

  it('holds on an oblique contact, where friction and not the normal is what stops it', () => {
    // A 20-degree slope with mu = 0.9: the friction angle is 42 degrees, so static friction holds
    // the block and the contact normal is nowhere near axis-aligned. This is the case where a
    // position pass that corrects along `y` rather than along the normal creeps downhill, and the
    // axis-aligned test above cannot see it.
    const deg = 20, mu = 0.9
    const a = (deg / 180) * Math.PI
    const hh = 0.25
    const w = createWorld()
    w.addBody({
      shape: { kind: 'box', width: 60, height: 1 }, position: { x: 0, y: -0.5 },
      id: 'slope', static: true, angle: a, friction: mu, restitution: 0,
    })
    w.addBody(box('block', -Math.sin(a) * hh, Math.cos(a) * hh, 1, 0.5,
      { angle: a, friction: mu, restitution: 0 }))

    const p0 = w.getBody('block')!.position
    let afterSettle = { x: 0, y: 0 }
    let creep = 0
    for (let k = 1; k <= 600; k++) {
      w.step()
      const p = w.getBody('block')!.position
      if (k === 120) afterSettle = { x: p.x, y: p.y }
      if (k > 120) creep = Math.max(creep, Math.hypot(p.x - afterSettle.x, p.y - afterSettle.y))
    }
    const b = w.getBody('block')!
    // Total movement is the initial settle onto the surface. Measured 0.025 m at this angle; the
    // bound is 0.05, and `slides above the friction angle` in `rolling.test.ts` moves 8.7 m, so
    // the two cannot be confused.
    expect(Math.hypot(b.position.x - p0.x, b.position.y - p0.y)).toBeLessThan(0.05)
    // Zero creep after it has settled: measured exactly 0 (it is asleep, and sleeping zeroes
    // velocity outright), bound 1e-9 m over 480 sub-steps.
    expect(creep).toBeLessThan(1e-9)
    expect(b.asleep).toBe(true)
    expect(Math.hypot(b.velocity.x, b.velocity.y)).toBeLessThan(1e-12)
    // And it is still lying along the slope rather than having rotated out of its contact.
    expect(Math.abs(b.angle - a)).toBeLessThan(0.01)
  })

  it('a four-box pile stays inside 0.2 slop with no interface creeping', () => {
    // Each interface inherits the overlap of the one below it, so a pile multiplies a per-contact
    // error that a single box hides. Four rather than ten because `stack-settle.test.ts` owns the
    // ten-box case; what this adds is the *per-sub-step* jitter bound, which that file does not
    // measure.
    const ids = ['s0', 's1', 's2', 's3']
    const w = createWorld()
    w.addBody(ground())
    // Placed with a 0.05 m gap rather than exactly touching, so the pile actually *lands*.
    // Perfectly stacked boxes start in equilibrium, sleep on sub-step 31 having barely moved, and
    // report a peak overlap 1.8x smaller than the same pile after a drop — a test that never
    // loads its contacts is measuring the integrator, not the solver.
    for (const [k, id] of ids.entries()) {
      w.addBody(box(id, 0, 0.5 + k * 1.05, 1, 1, { restitution: 0, friction: 0.5 }))
    }

    let peak = 0, rest = 0, jitter = 0
    let prev = ids.map(id => w.getBody(id)!.position)
    for (let k = 1; k <= 600; k++) {
      w.step()
      const ov = stackOverlap(w, ids)
      peak = Math.max(peak, ov)
      if (k >= 120) rest = Math.max(rest, ov)
      const now = ids.map(id => w.getBody(id)!.position)
      if (k >= 120) {
        for (let j = 0; j < ids.length; j++) {
          jitter = Math.max(jitter, Math.hypot(now[j].x - prev[j].x, now[j].y - prev[j].y))
        }
      }
      prev = now
    }

    // Measured: peak 0.000211 m during the landing and 0.000193 m steady — 4.2% of a slop.
    // Bound 0.2 slop, about 5x the measurement: tight enough that a cold-started solve (which
    // leaves 0.0149 m on a five-box pile, `warmstart.test.ts`) fails it by 15x, loose enough to
    // survive an iteration retune. `test/core/solver/stack.test.ts` uses 0.4 slop for ten boxes,
    // which has five more interfaces to accumulate through.
    expect(peak).toBeLessThan(0.2 * SOLVER.linearSlop)
    expect(rest).toBeLessThan(0.2 * SOLVER.linearSlop)
    // No interface creeps: measured exactly 0 after sub-step 120.
    expect(jitter).toBeLessThan(1e-9)
    for (const id of ids) {
      const b = w.getBody(id)!
      expect(b.asleep, `${id} did not come to rest`).toBe(true)
      expect(Math.hypot(b.velocity.x, b.velocity.y)).toBeLessThan(SLEEP.linearTolerance)
    }
  })
})
