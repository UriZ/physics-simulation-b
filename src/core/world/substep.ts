/**
 * How many **micro-steps** one fixed sub-step runs — §4's third sanctioned anti-tunnelling
 * mechanism ("continuous collision, speculative contacts, or sub-stepping"), added for D032
 * because the other two could not reach the speeds ADR-010 is about.
 *
 * ## Why the speculative contact alone cannot do it
 *
 * `collidePair` emits a manifold up to `COLLIDE.speculativeMargin` (0.04 m) of separation and the
 * solver turns that into a `-sep / h` limit, so the mechanism catches a body whose per-sub-step
 * travel is under the margin — **2.4 m/s** at `h = 1/60`. Above that, the body is stopped only
 * when a position sample happens to land inside the obstacle, which is plain discrete detection.
 * Measured: a 0.1 m circle tunnels a 0.1 m wall from **9 m/s**, on 4 of 60 start phases.
 *
 * Traced, at 9 m/s, the two failures compound exactly as the arithmetic predicts. The sample
 * before entry sits at `sep = 0.045 m` — 5 mm *beyond* the margin, so no manifold exists — and
 * the next sample is already past the wall's mid-plane, where `polygonCircle`'s argmax picks the
 * **far** face: the normal points the way the body is going, the contact has nothing to resist,
 * and the body leaves through the other side. Raising the margin is not available (every resting
 * contact would become speculative) and the narrowphase is not this role's file, so the lever
 * left is `h`.
 *
 * ## The rule, and why it is this rule
 *
 * Two independent sufficient conditions, per **pair**:
 *
 *  1. `travel <= COLLIDE.speculativeMargin`. Separation falls by at most `travel` per micro-step,
 *     so some sample must land in `[0, margin)` — the speculative manifold exists, with the near
 *     face as the reference, and the solver stops the body *at* the surface. Rigorous.
 *  2. `travel <= 0.5 * crossingWidth`, where `crossingWidth` is the distance the pair's relative
 *     position must cover for one to be clear of the other. The half of that span nearer the
 *     approach side is where a penetrating sample still gets the **correct** normal; a contiguous
 *     region of width `0.5 * crossingWidth` cannot be stepped over by a stride no longer than
 *     itself, so some sample lands in it and discrete detection succeeds. This is the mechanism
 *     behind D032's measured envelope: failures begin at `0.65 * crossingWidth` and the
 *     all-phases-clean band is under `0.45`.
 *
 * `crossingWidth` along any direction is at least the sum of the two shapes' *minimum widths*, so
 * `WORLD.tunnelSafeFraction * (minWidth(a) + minWidth(b))` with the fraction at 0.25 is condition
 * 2 with 2x of margin. The allowance is the **larger** of the two, since either condition alone
 * suffices.
 *
 * ## Why the pair list and not the body store
 *
 * An earlier version took the fastest awake body against the thinnest shape in the world. It
 * fixed the tunnelling and broke three other things: a body only tunnels through something it is
 * on course to reach, and sub-stepping a free-falling body in open space changes its trajectory
 * away from the semi-implicit Euler closed form that `test/oracle/conservation.test.ts` and
 * `test/scenes/01-projectile.test.ts` pin to 1e-11, and moved `07-domino-rules`'s score by one.
 * Deciding from the swept pair list is both cheaper and inert: all eight shipped scenes and both
 * 300-body stress piles are **bit-identical** to the pre-change tree, because none of them ever
 * asks for more than one micro-step.
 *
 * Sound because the pairs are swept at the full `h`: the pair list at `h` is a superset of the
 * pair list at `h / n`, so nothing that could touch during the sub-step is missed by deciding
 * here.
 */
import type { Shape } from '../shapes/shape'
import { BodyFlag } from '../bodies/flags'
import { COLLIDE } from '../collide/tuning'
import type { WorldState } from './state'
import { WORLD } from './tuning'

/**
 * The minimum width of a convex shape — the smallest distance between two parallel supporting
 * lines. For a convex polygon that minimum is always attained in a direction normal to one of its
 * edges, so the edge normals are the whole search; for a circle it is the diameter.
 *
 * Rotation-invariant, which is what makes it cacheable: it is a property of the `Shape`, not of
 * the body's transform, so a spinning body never needs it recomputed.
 */
export function shapeMinWidth(sh: Shape): number {
  if (sh.kind === 'circle') return 2 * sh.radius
  let best = Infinity
  for (let i = 0; i < sh.count; i++) {
    const nx = sh.nx[i], ny = sh.ny[i]
    let lo = Infinity, hi = -Infinity
    for (let k = 0; k < sh.count; k++) {
      const d = nx * sh.vx[k] + ny * sh.vy[k]
      if (d < lo) lo = d
      if (d > hi) hi = d
    }
    const w = hi - lo
    if (w < best) best = w
  }
  return best
}

/**
 * Memoised per `Shape` object. A body's shape is built once in `pushBody` and `editBody` cannot
 * replace it, so an entry is never stale; the key is the shape rather than the body index because
 * indices shift on removal. `WeakMap` so a removed body's shape is collectable.
 */
const minWidths = new WeakMap<Shape, number>()

function minWidthOf(sh: Shape): number {
  let w = minWidths.get(sh)
  if (w === undefined) {
    w = shapeMinWidth(sh)
    minWidths.set(sh, w)
  }
  return w
}

/**
 * Micro-steps for this sub-step: 1 unless some swept pair closes faster than its geometry
 * tolerates. A pure function of `(st.s, st.pairs, st.h)` — no clock, no counter, no dependence on
 * iteration order (`n` is a maximum over the pair list, and `Math.max` over floats is
 * order-independent), which is what keeps §1.4 and the §3 round-trip bit-exact: nothing derived
 * here is state, so nothing derived here has to be serialised.
 *
 * `st.aabbs` / `st.pairs` must already hold this sub-step's swept bounds at the full `st.h`.
 */
export function microStepCount(st: WorldState): number {
  const s = st.s
  const pairs = st.pairs
  const frozen = BodyFlag.Static | BodyFlag.Asleep
  let n = 1
  for (let k = 0; k < pairs.count; k++) {
    const a = pairs.a[k], b = pairs.b[k]
    // Two frozen sides cannot close on each other. The broadphase already drops two statics and
    // two sleepers, but not a static against a sleeping dynamic body — a settled stack's pairs.
    if ((s.flags[a] & frozen) !== 0 && (s.flags[b] & frozen) !== 0) continue
    // The *relative* speed, not the faster body's: two bodies at 15 m/s converging head-on
    // tunnel through each other exactly as a 30 m/s body tunnels a wall.
    const dvx = s.vx[b] - s.vx[a], dvy = s.vy[b] - s.vy[a]
    const travel = Math.sqrt(dvx * dvx + dvy * dvy) * st.h
    const geom = WORLD.tunnelSafeFraction * (minWidthOf(s.shape[a]) + minWidthOf(s.shape[b]))
    const allow = geom > COLLIDE.speculativeMargin ? geom : COLLIDE.speculativeMargin
    // `!(travel > allow)` rather than `travel <= allow` so a NaN velocity asks for one
    // micro-step instead of `Math.ceil(NaN)`; a body with a NaN velocity is already broken and
    // must not also make the step count non-finite.
    if (!(travel > allow)) continue
    const want = Math.ceil(travel / allow)
    if (want > n) n = want
  }
  return n > WORLD.maxMicroSteps ? WORLD.maxMicroSteps : n
}
