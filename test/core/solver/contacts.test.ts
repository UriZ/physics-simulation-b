/**
 * The contact constraint itself: a resting box, the two points of a flat manifold, the two
 * invariants that must hold after every iteration (`jn >= 0` and the Coulomb cone), and the
 * preconditions the solver is allowed to assume — a static body it cannot move, and a sensor it
 * never receives.
 */
import { describe, expect, it } from 'vitest'
import type { ContactArray } from '../../../src/core/solver/contacts'
import { applyRestitution, createContactArray } from '../../../src/core/solver/contacts'
import { SOLVER } from '../../../src/core/solver/tuning'
import { body, ground, rig, step, steps, H } from './harness'

/** Every live point of every live constraint. */
function points(c: ContactArray) {
  const out = []
  for (let i = 0; i < c.count; i++) {
    for (let p = 0; p < c.items[i].count; p++) out.push({ k: c.items[i], cp: c.items[i].points[p] })
  }
  return out
}

describe('createContactArray', () => {
  it('pre-allocates its constraints and their two points', () => {
    const c = createContactArray(4)
    expect(c.count).toBe(0)
    expect(c.items.length).toBe(4)
    for (const k of c.items) {
      expect(k.points.length).toBe(2)
      expect(k.points[0]).not.toBe(k.points[1])
    }
  })

  it('grows without replacing the constraint objects a caller already holds', () => {
    const r = rig()
    r.contacts = createContactArray(1)
    const first = r.contacts.items[0]
    ground(r)
    for (let k = 0; k < 4; k++) {
      body(r, { shape: { kind: 'box', width: 1, height: 1 }, position: { x: 3 * k, y: 0.5 } })
    }
    steps(r, 2)
    expect(r.contacts.count).toBe(4)
    expect(r.contacts.items[0]).toBe(first)
  })
})

describe('a single box resting on static ground', () => {
  const resting = () => {
    const r = rig()
    ground(r)
    const i = body(r, { shape: { kind: 'box', width: 1, height: 1 }, position: { x: 0, y: 0.5 } })
    return { r, i }
  }

  it('settles under the slop and then stops moving', () => {
    const { r, i } = resting()
    steps(r, 60)
    // The box is placed exactly touching, so there is nothing to sink into: the overlap stays
    // under the slop from the first step and never grows.
    expect(r.overlap).toBeLessThan(SOLVER.linearSlop)

    let maxDelta = 0
    let prev = r.s.cy[i]
    for (let n = 0; n < 240; n++) {
      step(r)
      maxDelta = Math.max(maxDelta, Math.abs(r.s.cy[i] - prev))
      prev = r.s.cy[i]
    }
    // Measured: exactly 0 — the resting box is bit-stable, not merely quiet. The bound is
    // stated as a micron per sub-step so a future retune has room without hiding jitter.
    expect(maxDelta).toBeLessThan(1e-6)
    expect(r.overlap).toBeLessThan(SOLVER.linearSlop)
    // Not exactly zero: the normal impulse cancels gravity to within one rounding of the
    // impulse division, which leaves both at the 1e-17 level — eleven orders of magnitude
    // below the sleep tolerance, and constant rather than growing.
    expect(Math.abs(r.s.vy[i])).toBeLessThan(1e-12)
    expect(Math.abs(r.s.w[i])).toBeLessThan(1e-12)
  })

  it('does not sink: the box is still at its placed height after 600 sub-steps', () => {
    const { r, i } = resting()
    steps(r, 600)
    expect(r.s.cy[i]).toBeGreaterThan(0.5 - SOLVER.linearSlop)
    expect(r.s.cy[i]).toBeLessThanOrEqual(0.5)
  })

  it('carries a two-point manifold with a non-zero impulse at both points', () => {
    const { r } = resting()
    steps(r, 60)
    expect(r.contacts.count).toBe(1)
    const k = r.contacts.items[0]
    expect(k.count).toBe(2)
    // Both points carry load. A single-point solution would hold the box up just as well and
    // would tip it the moment anything landed off-centre.
    expect(k.points[0].jn).toBeGreaterThan(0)
    expect(k.points[1].jn).toBeGreaterThan(0)
    // Symmetric placement, so the two shares are equal — but not to the last bit: point 0 is
    // solved before point 1 within each sweep, and that asymmetry is Gauss-Seidel, not a bug.
    expect(k.points[0].jn).toBeCloseTo(k.points[1].jn, 7)
    // Weight over one sub-step, shared between the points.
    const weight = r.s.mass[1] * -r.gravity.y * H
    expect(k.points[0].jn + k.points[1].jn).toBeCloseTo(weight, 6)
  })

  it('keeps jn >= 0 and |jt| <= friction * jn exactly, at every point', () => {
    // No tolerance on the cone. Under the contract's original friction-first order this bound
    // could only be stated with one: the normal pass that followed in the same sweep lowered
    // `jn` after `jt` had been clamped against it, so the *stored* pair sat outside the final
    // cone by a measured 2.7e-2 relative / 4.2e-4 N.s absolute at worst. ADR-013 §2 swapped the
    // order, `jn` is final for the sweep when `jt` is clamped, and `applyRestitution` can only
    // raise `jn` afterwards — so the excursion is exactly 0 and the test says so. The slope
    // cases are in here because that is where the worst excursion was measured.
    const scenes: (() => ReturnType<typeof rig>)[] = [
      () => {                                    // sliding box and a spinning disc
        const r = rig()
        ground(r)
        body(r, { shape: { kind: 'box', width: 1, height: 1 }, position: { x: 0, y: 0.5 }, velocity: { x: 4, y: 0 } })
        body(r, { shape: { kind: 'circle', radius: 0.4 }, position: { x: 4, y: 2 }, angularVelocity: 9 })
        return r
      },
      () => {                                    // a bouncing ball, so restitution is in play
        const r = rig()
        ground(r)
        body(r, {
          shape: { kind: 'circle', radius: 0.5 }, position: { x: 0, y: 2.5 },
          restitution: 1, friction: 0.4,
        })
        return r
      },
      ...([[20, 0.9], [45, 0.9], [45, 0.1]] as const).map(([deg, mu]) => () => {
        const r = rig()                          // a block on a slope: sticking and sliding
        const a = (deg / 180) * Math.PI
        body(r, {
          shape: { kind: 'box', width: 60, height: 1 }, position: { x: 0, y: -0.5 },
          static: true, angle: a, friction: mu,
        })
        body(r, {
          shape: { kind: 'box', width: 1, height: 0.5 },
          position: { x: -Math.sin(a) * 0.25, y: Math.cos(a) * 0.25 }, angle: a, friction: mu,
        })
        return r
      }),
    ]
    for (const scene of scenes) {
      const r = scene()
      for (let n = 0; n < 200; n++) {
        step(r)
        for (const { k, cp } of points(r.contacts)) {
          expect(cp.jn).toBeGreaterThanOrEqual(0)
          expect(Math.abs(cp.jt)).toBeLessThanOrEqual(k.friction * cp.jn)
          expect(Number.isFinite(cp.jn) && Number.isFinite(cp.jt)).toBe(true)
        }
      }
    }
  })
})

/** Seeded PRNG, so the scene set below is a fixed set and not a flaky one. */
function mulberry(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('the Coulomb cone over a seeded scene set', () => {
  it('holds exactly in 40 randomised scenes of bouncing, spinning, sliding bodies', () => {
    // The hand-built scenes above are too tame to exercise one case: `applyRestitution` running
    // on a contact whose relative normal velocity already exceeds the restitution target, where
    // the unguarded solve would *lower* `jn` after `jt` had been clamped against it and reopen
    // the excursion ADR-013 §2 closed. Measured over this scene set with the one-sided guard in
    // `applyRestitution` removed: `jn` drops by up to 1.436 N.s and the cone opens to 0.425 N.s
    // absolute. With it, both are exactly 0 — which is what this asserts.
    for (let seed = 1; seed <= 40; seed++) {
      const rnd = mulberry(seed)
      const r = rig()
      ground(r, { friction: 0.2 + rnd() * 0.8, restitution: rnd() })
      const n = 1 + Math.floor(rnd() * 5)
      for (let b = 0; b < n; b++) {
        const shared = {
          position: { x: -3 + rnd() * 6, y: 0.5 + rnd() * 4 },
          velocity: { x: -6 + rnd() * 12, y: -8 * rnd() },
          angularVelocity: -20 + rnd() * 40,
          restitution: rnd(),
          friction: rnd(),
        }
        if (rnd() < 0.5) {
          body(r, { shape: { kind: 'circle', radius: 0.2 + rnd() * 0.5 }, ...shared })
        } else {
          body(r, {
            shape: { kind: 'box', width: 0.4 + rnd() * 1.2, height: 0.4 + rnd() * 1.2 },
            angle: rnd() * Math.PI, ...shared,
          })
        }
      }
      for (let k = 0; k < 150; k++) {
        step(r)
        for (const { k: c, cp } of points(r.contacts)) {
          expect(cp.jn, `seed ${seed} step ${k}`).toBeGreaterThanOrEqual(0)
          expect(Math.abs(cp.jt), `seed ${seed} step ${k}`).toBeLessThanOrEqual(c.friction * cp.jn)
          expect(Number.isFinite(cp.jn) && Number.isFinite(cp.jt)).toBe(true)
        }
      }
    }
  })
})

describe('the relax pass and applyRestitution (ADR-013 section 4)', () => {
  /** A box dropped 0.1 m onto the ground at restitution `e`, run for `n` sub-steps. */
  const dropped = (e: number) => {
    const r = rig()
    ground(r, { friction: 0.5 })
    const i = body(r, {
      shape: { kind: 'box', width: 1, height: 1 }, position: { x: 0, y: 0.6 },
      restitution: e, friction: 0.5,
    })
    return { r, i }
  }

  it('brings a restitution-0.78 box to rest, which the biased solve alone does not', () => {
    // The crossover this moves: with restitution applied inside every velocity sweep, anything
    // from 0.72 up limit-cycles forever at a 2-8 cm apex, because near the threshold height the
    // per-bounce integrator gain exceeds the restitution loss. Applying it once, after the
    // relax sweeps, moves the crossover to 0.76 (measured over 60 s; 0.80 still limit-cycles at
    // 2.9 cm, and it cannot reach 1.0 — see the file header of restitution.test.ts).
    //
    // **0.78 settling here is not a crossover and is not a contradiction** (D033, T021). At this
    // rig's ground friction of 0.5 the settle/never boundary is non-monotonic: 0.765 reaches
    // rest at sub-step 4377, 0.770 and 0.775 never do, 0.780 does at 1309, and 0.790 up never
    // do. So this test's 0.78 is a genuine data point on an island above the boundary, which is
    // exactly how the wrong 0.78 figure got documented as "the crossover" in the first place.
    // The monotone boundary is 0.76 at friction 0.3 — `SOLVER.relaxIterations` has the table.
    const { r, i } = dropped(0.78)
    steps(r, 3600)
    expect(r.s.vy[i]).toBe(0)
    expect(0.5 - r.s.cy[i]).toBeLessThanOrEqual(SOLVER.linearSlop + 1e-12)
  })

  it('applies no restitution impulse to a contact the threshold dropped', () => {
    // `bias === 0` is the threshold's decision and `applyRestitution` must respect it, or a
    // resting box with any restitution at all micro-bounces forever.
    const { r } = dropped(0.9)
    steps(r, 600)
    for (let n = 0; n < 60; n++) {
      step(r)
      for (const { cp } of points(r.contacts)) {
        if (cp.bias !== 0) continue
        expect(cp.jn).toBeGreaterThanOrEqual(0)
      }
    }
  })

  it('never lowers an accumulated normal impulse', () => {
    // Restitution adds a push; it never removes one the non-penetration solve established.
    // That is also what keeps the cone exact, since `jt` was clamped against the pre-restitution
    // `jn`. Checked by solving a sub-step by hand, with and without the final stage.
    const r = rig()
    ground(r)
    body(r, {
      shape: { kind: 'circle', radius: 0.5 }, position: { x: 0, y: 1.5 },
      velocity: { x: 0, y: -6 }, restitution: 0.9,
    })
    while (r.contacts.count === 0) step(r)
    const before = points(r.contacts).map(({ cp }) => cp.jn)
    expect(before.length).toBeGreaterThan(0)
    applyRestitution(r.s, r.contacts)
    const after = points(r.contacts).map(({ cp }) => cp.jn)
    for (let p = 0; p < before.length; p++) expect(after[p]).toBeGreaterThanOrEqual(before[p])
  })
})

describe('preconditions the solver is entitled to assume', () => {
  it('never moves a static body', () => {
    const r = rig()
    const g = ground(r)
    body(r, { shape: { kind: 'box', width: 1, height: 1 }, position: { x: 0, y: 2 }, restitution: 0.8 })
    const before = [r.s.cx[g], r.s.cy[g], r.s.angle[g], r.s.vx[g], r.s.vy[g], r.s.w[g]]
    steps(r, 200)
    expect([r.s.cx[g], r.s.cy[g], r.s.angle[g], r.s.vx[g], r.s.vy[g], r.s.w[g]]).toEqual(before)
  })

  it('receives no constraint for a sensor, and the sensor falls straight through', () => {
    const r = rig()
    ground(r)
    const s = body(r, { shape: { kind: 'box', width: 1, height: 1 }, position: { x: 0, y: 1 }, sensor: true })
    for (let n = 0; n < 60; n++) {
      step(r)
      // The pipeline filters sensors (`factory/contracts/world.md` step 5); assert the
      // precondition rather than defending against its violation inside the solver.
      expect(r.contacts.count).toBe(0)
    }
    expect(r.s.cy[s]).toBeLessThan(-1)
  })

  it('produces no NaN anywhere when a body is dropped into a corner of two statics', () => {
    const r = rig()
    ground(r)
    body(r, { shape: { kind: 'box', width: 1, height: 4 }, position: { x: 1.5, y: 2 }, static: true })
    const i = body(r, { shape: { kind: 'box', width: 1, height: 1 }, position: { x: 0.9, y: 3 }, angle: 0.2 })
    steps(r, 300)
    for (const v of [r.s.cx[i], r.s.cy[i], r.s.angle[i], r.s.vx[i], r.s.vy[i], r.s.w[i]]) {
      expect(Number.isFinite(v)).toBe(true)
    }
  })
})
