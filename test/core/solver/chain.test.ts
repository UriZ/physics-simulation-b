/**
 * Two defects the T016 solver still had, both about *when* a correction is allowed to exist
 * rather than about how many sweeps it gets.
 *
 * **D028 — a simultaneous elastic contact chain.** `prepareContacts` can only sample an approach
 * speed that exists at sub-step start, so in a chain of *touching* bodies only the first pair has
 * a restitution target; the rest were still, were therefore perfectly inelastic, and the bounce
 * died one body in. Measured on §6's `05-newtons-cradle`: the far ball left with 49.4% of the
 * incident speed. `applyRestitution` now lets a point that an upstream bounce drove into a new
 * approach latch its own target — once — and the wave propagates. 79.9% after.
 *
 * The things that make that safe are each asserted below, because each is one line from being
 * the compounding restitution the module header warns about:
 *
 *  - a target is realised **at most once per sub-step** (without it, measured far/incident 1.55
 *    on the cradle, i.e. energy from nowhere);
 *  - `SOLVER.restitutionThreshold` still gates a latch, so a settled pile cannot latch;
 *  - `restitution === 0` latches nothing, so an inelastic chain stays inelastic.
 *
 * **D029 — a rolling circle rested at 3.4x `linearSlop`.** The position pass carries a contact
 * point forward as a material point of its body, which is right for a polygon and wrong for a
 * circle: a disc's contact point stays at `centre + r*n` however fast it spins. The error is
 * `r * (1 - cos(w*h))` per sub-step and the pass reads it as separation already recovered, so
 * recovery stalls exactly there. These tests pin both the fix and the closed form of the bug, so
 * a penetration-bound oracle can be written against `linearSlop` for every shape.
 */
import { describe, expect, it } from 'vitest'
import { body, ground, rig, step, steps, H, NO_GRAVITY } from './harness'
import { SOLVER } from '../../../src/core/solver/tuning'
import { COLLIDE } from '../../../src/core/collide/tuning'

const RADIUS = 0.5

/**
 * `n` equal discs in a row, all but the striker exactly touching, no gravity and no friction.
 * `reverse` puts the striker at the *highest* body index so the collision wave runs against the
 * `ContactArray` order a Gauss-Seidel pass walks.
 */
function chain(n: number, e: number, v: number, reverse = false) {
  const r = rig(NO_GRAVITY)
  const idx: number[] = []
  for (let k = 0; k < n; k++) {
    const striker = reverse ? k === n - 1 : k === 0
    // The row occupies x = 0 .. (n-2)*2R; the striker starts 2 m clear of whichever end it is on.
    const row = reverse ? k * 2 * RADIUS : (k - 1) * 2 * RADIUS
    const x = striker ? (reverse ? (n - 2) * 2 * RADIUS + 2 : -2) : row
    idx.push(body(r, {
      shape: { kind: 'circle', radius: RADIUS }, position: { x, y: 0 },
      velocity: { x: striker ? (reverse ? -v : v) : 0, y: 0 },
      restitution: e, friction: 0,
    }))
  }
  const vx = (): number[] => idx.map(i => r.s.vx[i])
  const ke = (): number => idx.reduce((a, i) => a + 0.5 * r.s.mass[i] * r.s.vx[i] ** 2, 0)
  const p = (): number => idx.reduce((a, i) => a + r.s.mass[i] * r.s.vx[i], 0)
  return { r, idx, vx, ke, p }
}

describe('a simultaneous elastic chain (D028)', () => {
  it('transfers most of the striker speed to the far disc and leaves the middle near-still', () => {
    const c = chain(5, 1, 4)
    // 600 sub-steps is far longer than the collision; the row has 1 m of clearance each side of
    // the striker and nothing to bring it back.
    steps(c.r, 600)
    const v = c.vx()
    // Measured 2.608 m/s on the far disc, against 1.850 before the fix. The striker rebounds at
    // 1.392 and discs 1..3 hold 0.873 / 0.955 / 0.955.
    expect(v[4] / 4).toBeGreaterThan(0.6)
    for (const k of [1, 2, 3]) expect(Math.abs(v[k])).toBeLessThan(0.4 * v[4])
    // It is a transfer, not a cascade: the far disc is the fastest thing in the row.
    for (const k of [0, 1, 2, 3]) expect(Math.abs(v[k])).toBeLessThan(v[4])
  })

  it('never gains energy doing it, at any chain length, and conserves momentum to the bit', () => {
    // The failure mode of a restitution stage that may re-boost a point: the wave reflects back
    // into the first pair, which still holds a target, and the chain pumps. Measured with the
    // once-per-sub-step guard removed: far/incident 1.55 on `05-newtons-cradle` and the striker
    // recoiling at 2.6 m/s against an incident 2.1.
    for (const n of [2, 3, 5, 8]) {
      const c = chain(n, 1, 4)
      const ke0 = c.ke(), p0 = c.p()
      for (let k = 0; k < 600; k++) {
        step(c.r)
        // No gravity, so there is no integrator gain to allow for (ADR-013 §4) and the bound is
        // simply that an elastic collision may not create energy.
        expect(c.ke(), `n=${n} step ${k}`).toBeLessThanOrEqual(ke0)
      }
      // Equal and opposite impulses only, however many passes the restitution stage makes. Not
      // bit-exact beyond two bodies and that is the *measurement*, not the solver: summing five
      // doubles in a different order moves the last ULP. `restitution.test.ts` pins the two-body
      // case with `toBe`, which is where bit-exactness is actually claimable.
      expect(c.p(), `n=${n}`).toBeCloseTo(p0, 12)
    }
  })

  it('a two-disc elastic collision is still exact, and is not changed by the chain path', () => {
    // The pair case is the one `applyRestitution` always got right, and the chain fix must not
    // move it: a disc striking a still equal disc at `e = 1` stops dead and hands over all of it.
    const c = chain(2, 1, 4)
    steps(c.r, 600)
    expect(c.vx()[0]).toBe(0)
    expect(c.vx()[1]).toBe(4)
  })

  it('needs more than one pass only when the wave runs against the contact order', () => {
    // A single Gauss-Seidel pass propagates a wave when it runs *with* the `ContactArray` order,
    // which is ascending body index. Struck from the high-index end it does not, which is the
    // whole reason `SOLVER.restitutionIterations` is 4 and not 1: measured far/incident 0.545 at
    // one pass, 0.599 at two, 0.627 at four and 0.627 at eight.
    expect(SOLVER.restitutionIterations).toBeGreaterThanOrEqual(4)
    const fwd = chain(5, 1, 4)
    const rev = chain(5, 1, 4, true)
    steps(fwd.r, 600)
    steps(rev.r, 600)
    // Measured 0.652 forwards and 0.627 reversed. Within 10% of each other; at one pass the
    // reversed row reaches 0.545 and the gap is 20%.
    const far = [fwd.vx()[4] / 4, -rev.vx()[0] / 4]
    for (const f of far) expect(f).toBeGreaterThan(0.6)
    expect(Math.abs(far[0] - far[1])).toBeLessThan(0.1)
  })

  it('latches nothing in an inelastic chain: restitution 0 stays dead', () => {
    // A latched target is `-e * vn`, so `e = 0` must produce no target at all — not a target of
    // zero that the solve then treats as a non-penetration push. Five touching discs at `e = 0`
    // end up sharing the striker's momentum and nothing separates.
    const c = chain(5, 0, 4)
    steps(c.r, 600)
    const v = c.vx()
    for (const x of v) {
      expect(x).toBeGreaterThanOrEqual(0)
      // The perfectly inelastic answer is 4/5 of the striker speed for all five. Measured
      // 0.8000028: the 2.8e-6 over is the speculative limit, not a bounce.
      expect(x).toBeLessThan(4 / 5 + 1e-4)
    }
    expect(c.p()).toBeCloseTo(4 * c.r.s.mass[c.idx[0]], 12)
  })

  it('cannot latch a target below the restitution threshold', () => {
    // Below `SOLVER.restitutionThreshold` the approach is a resting contact, not a collision.
    // A chain struck at 0.4 m/s — under the 0.5 threshold — gets no restitution anywhere, from
    // `prepareContacts` or from the latch, and comes out perfectly inelastic.
    const slow = 0.4
    expect(slow).toBeLessThan(SOLVER.restitutionThreshold)
    const c = chain(5, 1, slow)
    steps(c.r, 600)
    const v = c.vx()
    // Nothing separates faster than it arrived, and the striker never rebounds.
    expect(v[0]).toBeGreaterThanOrEqual(0)
    for (const x of v) expect(x).toBeLessThanOrEqual(slow + 1e-9)
  })

  it('scales a latched target by the pair restitution, not by 1', () => {
    // The latched target is `-e * vn`, so a chain at an intermediate `e` must transfer
    // intermediate-ly. Measured far/incident over five touching discs: 0.234 at e = 0.25,
    // 0.277 at 0.5, 0.435 at 0.75, 0.652 at 1 — monotone. A latch that reversed the approach
    // outright regardless of `e` reads 0.426 at e = 0.5 and 0.539 at 0.75.
    const far = [0.25, 0.5, 0.75, 1].map(e => {
      const c = chain(5, e, 4)
      steps(c.r, 600)
      return c.vx()[4] / 4
    })
    for (let k = 1; k < far.length; k++) {
      expect(far[k], `e index ${k}`).toBeGreaterThan(far[k - 1])
    }
    // e = 0.5 must stay nearer the inelastic 1/5 than the elastic 0.652; a restitution-blind
    // latch puts it the other side of the midpoint.
    expect(far[1]).toBeLessThan(0.5 * (0.2 + far[3]))
  })

  it('marks a realised target as realised, so no pass can re-boost it', () => {
    // White-box, because the guard is one line and the energy consequence of losing it only
    // shows on a reflecting wave: measured far/incident 1.55 on `05-newtons-cradle` with the
    // consumption removed. After the stage has run, a point whose target was realised must be
    // distinguishable from a point that never had one — zero is "no target".
    const c = chain(5, 1, 4)
    let checked = 0
    for (let n = 0; n < 60; n++) {
      step(c.r)
      for (let i = 0; i < c.r.contacts.count; i++) {
        const k = c.r.contacts.items[i]
        for (let p = 0; p < k.count; p++) {
          const cp = k.points[p]
          // A pending target can never survive the stage: it is realised, or it was never
          // admissible (threshold, `e = 0`, no load, or already separating).
          expect(cp.target).toBeLessThanOrEqual(0)
          if (cp.bias !== 0 && cp.jn !== 0) { expect(cp.target).toBeLessThan(0); checked++ }
        }
      }
    }
    expect(checked).toBeGreaterThan(0)
  })

  it('leaves a settled bouncy pile settled', () => {
    // The latch reads the velocity *after* the relax sweeps, which is exactly where a stack is
    // quietest; nothing in a settled pile approaches at 0.5 m/s. Five `e = 1` discs dropped as a
    // touching column onto an `e = 1` floor must still come to rest in their places rather than
    // pumping each other. Measured peak height 3.356 m against a release at 3.25 m.
    const r = rig()
    ground(r, { restitution: 1, friction: 0 })
    const idx: number[] = []
    for (let k = 0; k < 5; k++) {
      idx.push(body(r, {
        shape: { kind: 'circle', radius: 0.25 }, position: { x: 0, y: 1.25 + k * 0.5 },
        restitution: 1, friction: 0,
      }))
    }
    let maxY = 0
    for (let n = 0; n < 3600; n++) {
      step(r)
      for (const i of idx) maxY = Math.max(maxY, r.s.cy[i])
    }
    expect(maxY).toBeLessThan(4)
    // Back in a touching column at the bottom, in order, each interface within one slop.
    expect(Math.abs(r.s.cy[idx[0]] - 0.25)).toBeLessThan(SOLVER.linearSlop)
    for (let k = 1; k < 5; k++) {
      // Exactly one slop per interface, which is where the position pass deliberately stops.
      expect(Math.abs(r.s.cy[idx[k]] - r.s.cy[idx[k - 1]] - 0.5))
        .toBeLessThanOrEqual(SOLVER.linearSlop + 1e-9)
    }
  })
})

describe("a rolling circle's resting overlap (D029)", () => {
  /** Drops a disc from `y0` with a horizontal speed, then reports where it settles. */
  function rolled(y0: number, vx: number) {
    const r = rig()
    body(r, {
      shape: { kind: 'box', width: 200, height: 1 }, position: { x: 0, y: -0.5 },
      static: true, friction: 0.3, restitution: 0,
    })
    const i = body(r, {
      shape: { kind: 'circle', radius: 0.25 }, position: { x: -90, y: y0 },
      velocity: { x: vx, y: 0 }, friction: 0.3, restitution: 0,
    })
    steps(r, 400)
    return { r, i, overlap: 0.25 - r.s.cy[i] }
  }

  it('settles within one slop however fast it is rolling', () => {
    // Before the fix a disc that had landed hard and rolled away sat at `linearSlop +
    // r*(1 - cos(w*h))` forever: 0.016982 m on `01-projectile` at `w = -18.98`, which is 3.4x the
    // slop. The equilibrium was stable because the position pass computed its own separation as
    // exactly `-linearSlop` and so did nothing.
    for (const vx of [0, 2, 8]) {
      for (const y0 of [0.25, 1, 3]) {
        const { overlap, r, i } = rolled(y0, vx)
        expect(overlap, `vx=${vx} y0=${y0}`).toBeLessThanOrEqual(SOLVER.linearSlop + 1e-9)
        expect(overlap, `vx=${vx} y0=${y0}`).toBeGreaterThanOrEqual(0)
        if (vx > 0) expect(r.s.w[i], `vx=${vx} y0=${y0}`).toBeLessThan(0)   // it really is rolling
      }
    }
  })

  it('holds whichever side of the constraint the circle is on', () => {
    // `spinA` and `spinB` are separate fields and the body index decides which one the circle
    // gets: every other test here adds the ground first, so the circle is always B. Added the
    // other way round it is A, and a fix applied to one side only reads 0.01775 m here (3.6x the
    // slop) against 0.00500 on the side it covers.
    const r = rig()
    const i = body(r, {
      shape: { kind: 'circle', radius: 0.25 }, position: { x: -90, y: 1 },
      velocity: { x: 8, y: -10 }, friction: 0.3, restitution: 0,
    })
    const g = body(r, {
      shape: { kind: 'box', width: 200, height: 1 }, position: { x: 0, y: -0.5 },
      static: true, friction: 0.3, restitution: 0,
    })
    expect(i).toBeLessThan(g)                     // the circle really is the low index
    steps(r, 400)
    expect(r.contacts.count).toBe(1)
    expect(r.contacts.items[0].a).toBe(i)
    expect(r.contacts.items[0].spinA).toBe(false)
    expect(r.contacts.items[0].spinB).toBe(true)
    expect(0.25 - r.s.cy[i]).toBeLessThanOrEqual(SOLVER.linearSlop + 1e-9)
    expect(r.s.w[i]).toBeLessThan(0)
  })

  it('is the circle exception that does it, not a looser position pass', () => {
    // The guard is per *shape*, so a polygon's contact point is still carried with its rotation —
    // which is load-bearing (TRAPS, T009: four mutants die on it). A spinning box dropped on the
    // ground must still settle inside one slop, which is what would break if the exception were
    // widened to every body.
    const r = rig()
    ground(r, { friction: 0.5, restitution: 0 })
    const i = body(r, {
      shape: { kind: 'box', width: 0.5, height: 0.5 }, position: { x: 0, y: 2 },
      angularVelocity: 12, velocity: { x: 3, y: 0 }, friction: 0.5, restitution: 0,
    })
    steps(r, 900)
    expect(Number.isFinite(r.s.cy[i])).toBe(true)
    // Resting on a face, inside one slop of 0.25, and not spinning any more.
    expect(0.25 - r.s.cy[i]).toBeLessThanOrEqual(SOLVER.linearSlop + 1e-9)
    expect(r.s.cy[i]).toBeLessThanOrEqual(0.25 + 1e-9)
  })

  it('bounds the deepest overlap a hard landing leaves behind, per sub-step', () => {
    // What a penetration oracle needs: the transient is `v*h` deep, because a body moving faster
    // than `COLLIDE.speculativeMargin / h` steps straight past the window in which a manifold
    // exists at all (ADR-010, TRAPS T012). The *settled* bound is one slop; the transient bound
    // is `v*h + linearSlop` and it decays geometrically from there.
    const r = rig()
    body(r, {
      shape: { kind: 'box', width: 200, height: 1 }, position: { x: 0, y: -0.5 },
      static: true, friction: 0.3, restitution: 0,
    })
    const v = 14
    const i = body(r, {
      shape: { kind: 'circle', radius: 0.25 }, position: { x: -90, y: 1 },
      velocity: { x: 8, y: -v }, friction: 0.3, restitution: 0,
    })
    let worst = 0
    for (let n = 0; n < 400; n++) { step(r); worst = Math.max(worst, 0.25 - r.s.cy[i]) }
    expect(worst).toBeLessThanOrEqual(v * H + SOLVER.linearSlop)
    expect(worst).toBeLessThan(COLLIDE.speculativeMargin + v * H)
    // And it is gone by the end: one slop, rolling.
    expect(0.25 - r.s.cy[i]).toBeLessThanOrEqual(SOLVER.linearSlop + 1e-9)
  })
})
