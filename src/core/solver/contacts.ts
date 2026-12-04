/**
 * Contact constraints: sequential impulses with warm starting, a Coulomb friction cone and a
 * pseudo-position pass (ADR-002).
 *
 * The five ways this module is usually got wrong, and what is done about each:
 *
 *  - **Restitution applied to the penetration-correction velocity.** It is not: overlap
 *    (`sep < 0`) produces `bias = 0` and is removed by `solveContactPositions`, which moves
 *    positions and never writes `vx/vy/w`. Restitution is a separate branch and can only fire
 *    on an approach faster than `SOLVER.restitutionThreshold`.
 *  - **Restitution recomputed from the already-resolved velocity**, which turns one bounce into
 *    a compounding one. The approach speed is sampled once, in `prepareContacts`, before any
 *    impulse of this sub-step exists, and baked into `bias`; the velocity sweeps never re-read it.
 *    `applyRestitution` does read a *new* approach for a point that had no target at all and was
 *    driven into one by an upstream bounce (D028), and realises any one point's target at most
 *    once per sub-step, which is what keeps that from compounding. See there.
 *  - **Friction solved against the post-restitution normal impulse.** The cone is
 *    `|jt| <= friction * jn` against the *accumulated* `jn`, so static and dynamic friction are
 *    one mechanism and the cone cannot be widened by a single large iteration. The normal pass
 *    runs *before* friction in each sweep (ADR-013 §2), which is what makes the bound exact
 *    rather than approximate, and restitution is applied after the sweeps finish.
 *  - **Positional correction without removing the corresponding velocity**, the classic jitter
 *    source. The position pass is a displacement, not an impulse, so there is no velocity to
 *    remove — it adds no momentum by construction.
 *  - **Accumulators reset every step** because contact points were not persisted. They are keyed
 *    by `(uid, uid, fid)` in the warm-start cache (`warmstart.ts`), never by body index.
 *
 * Nothing here allocates on the hot path: the constraint objects and their two points are
 * created once by `createContactArray` and refilled in place, impulses are applied through
 * scalar locals, and the position pass's reference transforms live in module-level scratch.
 */
import type { BodyStore } from '../bodies/store'
import type { Manifold } from '../collide/manifold'
import { SOLVER } from './tuning'
import type { WarmStartCache } from './warmstart'
import { warmStartKey } from './warmstart'

export interface ContactPoint {
  px: number; py: number        // world contact point
  rax: number; ray: number      // point - A.com, captured at prepare time
  rbx: number; rby: number
  sep: number                   // signed separation from the manifold, negative when overlapping
  normalMass: number            // 1 / (effective mass along n)
  tangentMass: number
  bias: number                  // restitution target velocity; see `prepareContacts`
  target: number                // `applyRestitution` scratch; see there. Not a prepare-time field.
  jn: number                    // accumulated normal impulse (warm-started)
  jt: number                    // accumulated tangent impulse (warm-started)
  fid: number
}

export interface ContactConstraint {
  a: number; b: number          // body indices
  nx: number; ny: number        // from A to B
  friction: number; restitution: number
  /** Whether each side's contact point is a *material* point of that body; see
   *  `solveContactPositions`. False for a circle, whose contact point is not. */
  spinA: boolean; spinB: boolean
  count: number
  points: [ContactPoint, ContactPoint]
}

export interface ContactArray { count: number; items: ContactConstraint[] }

function createPoint(): ContactPoint {
  return {
    px: 0, py: 0,
    rax: 0, ray: 0, rbx: 0, rby: 0,
    sep: 0,
    normalMass: 0, tangentMass: 0,
    bias: 0,
    target: 0,
    jn: 0, jt: 0,
    fid: 0,
  }
}

function createConstraint(): ContactConstraint {
  return {
    a: -1, b: -1,
    nx: 0, ny: 0,
    friction: 0, restitution: 0,
    spinA: false, spinB: false,
    count: 0,
    points: [createPoint(), createPoint()],
  }
}

export function createContactArray(capacity = 128): ContactArray {
  const cap = Math.max(1, Math.floor(capacity))
  const items: ContactConstraint[] = new Array(cap)
  for (let i = 0; i < cap; i++) items[i] = createConstraint()
  return { count: 0, items }
}

/** Grows the pool by doubling. Existing constraint objects are kept, so no handle goes stale. */
function ensureConstraints(out: ContactArray, need: number): void {
  if (need <= out.items.length) return
  let cap = Math.max(1, out.items.length)
  while (cap < need) cap *= 2
  for (let i = out.items.length; i < cap; i++) out.items[i] = createConstraint()
}

/**
 * Body transforms as they were when `prepareContacts` ran, so `solveContactPositions` can work
 * out the *current* separation of a contact point without storing a local frame per point.
 * Written once per sub-step and read only between that write and the end of the same sub-step,
 * which is why indexing by body index is safe here: no body is added or removed inside a
 * sub-step (`factory/contracts/world.md` applies the destroy/spawn queue at step 16).
 */
let refCx = new Float64Array(0)
let refCy = new Float64Array(0)
let refAngle = new Float64Array(0)

function ensureRefTransforms(need: number): void {
  if (need <= refCx.length) return
  let cap = Math.max(16, refCx.length)
  while (cap < need) cap *= 2
  refCx = new Float64Array(cap)
  refCy = new Float64Array(cap)
  refAngle = new Float64Array(cap)
}

/**
 * Converts manifolds to constraints, pulling warm-start impulses from the cache by
 * `(uidA, uidB, fid)`. Non-contact pairs (sensor, both-static, both-asleep) must already be
 * filtered out by the caller; a manifold with no points contributes no constraint, so
 * `out` indices are not manifold indices and the caller must build its island contact
 * endpoints from `out`, not from the manifold list.
 *
 * **The velocity bias.** The normal solve drives `vn` up to a *minimum admissible normal
 * velocity* and no further. That target has two sources and they are stored differently on
 * purpose:
 *
 *   - **Restitution** depends on the approach speed, which is only readable here, before any
 *     impulse of this sub-step exists. Approaching faster than `SOLVER.restitutionThreshold`
 *     stores `bias = -e * vn` (positive: the point must end the sub-step separating at `e` times
 *     the speed it arrived with); anything slower stores `0`, which is what stops a resting box
 *     with a non-zero restitution from micro-bouncing forever.
 *   - **Speculation** (`sep > 0`, ADR-010) depends on geometry alone, so it is re-derived every
 *     iteration inside `solveContactVelocities` as `-sep / h` (negative: approach is permitted
 *     at exactly the rate that closes the gap within this sub-step and no faster, so a fast body
 *     stops *at* the surface instead of passing through it). Keeping it out of the stored field
 *     is what lets `solveContactVelocities` stay a pure function of its arguments.
 *
 * Overlap (`sep < 0`) contributes **nothing** to either: it is removed by the position pass. A
 * bias term for overlap is the classic way a Baumgarte solver injects the energy that launches a
 * stack, and restitution multiplying such a term is the classic way a box gains height.
 *
 * `factory/contracts/solver.md` writes the speculative case as `+sep / h`. The magnitude is the
 * contract's; the sign is negated here because the contract's two cases are stated against
 * opposite conventions — a target to exceed vs. a limit to stay under — and one expression can
 * only solve against one of them. See the T009 handoff.
 */
export function prepareContacts(s: BodyStore, manifolds: Manifold[], n: number,
                                cache: WarmStartCache, out: ContactArray): void {
  ensureRefTransforms(s.count)
  for (let i = 0; i < s.count; i++) {
    refCx[i] = s.cx[i]
    refCy[i] = s.cy[i]
    refAngle[i] = s.angle[i]
  }

  let c = 0
  for (let mi = 0; mi < n; mi++) {
    const m = manifolds[mi]
    if (m.count === 0) continue
    ensureConstraints(out, c + 1)
    const k = out.items[c++]

    const a = m.a, b = m.b
    k.a = a
    k.b = b
    k.nx = m.nx
    k.ny = m.ny
    // Fixed combination rules, so no caller re-derives them differently.
    k.friction = Math.sqrt(s.friction[a] * s.friction[b])
    k.restitution = Math.max(s.restitution[a], s.restitution[b])
    // A circle's contact point is not a material point of the circle (D029); the position pass
    // needs to know, and the shape kind is only reachable from here. `makeShape` returns
    // `'polygon'` for a §2 box, so there are two kinds, never three (TRAPS, T002).
    k.spinA = s.shape[a].kind !== 'circle'
    k.spinB = s.shape[b].kind !== 'circle'
    k.count = m.count

    const imA = s.invMass[a], imB = s.invMass[b]
    const iIA = s.invInertia[a], iIB = s.invInertia[b]
    const nx = m.nx, ny = m.ny
    // Tangent is the normal rotated a quarter turn CCW; its sign is arbitrary but fixed, which
    // is all the friction cone needs.
    const tx = -ny, ty = nx

    for (let p = 0; p < m.count; p++) {
      const cp = k.points[p]
      const px = m.px[p], py = m.py[p]
      cp.px = px
      cp.py = py
      // Lever arms from the **centre of mass**, which is what `s.cx/cy` holds — not the body
      // origin. An arm measured from the origin gives the wrong torque for an off-centre
      // polygon, and the symptom is a disc that slides when it should roll.
      const rax = px - s.cx[a], ray = py - s.cy[a]
      const rbx = px - s.cx[b], rby = py - s.cy[b]
      cp.rax = rax
      cp.ray = ray
      cp.rbx = rbx
      cp.rby = rby
      cp.sep = m.sep[p]
      cp.fid = m.fid[p]

      const crnA = rax * ny - ray * nx
      const crnB = rbx * ny - rby * nx
      const kn = imA + imB + iIA * crnA * crnA + iIB * crnB * crnB
      cp.normalMass = kn > 0 ? 1 / kn : 0

      const crtA = rax * ty - ray * tx
      const crtB = rbx * ty - rby * tx
      const kt = imA + imB + iIA * crtA * crtA + iIB * crtB * crtB
      cp.tangentMass = kt > 0 ? 1 / kt : 0

      // Restitution, sampled from the approach speed as it is *now* — before any impulse of
      // this sub-step exists. This is the only place the pre-solve relative velocity is
      // readable, and recomputing it later from the resolved velocity is what makes a
      // restitution-1 ball gain energy every bounce.
      const vn = relativeNormalVelocity(s, a, b, cp, nx, ny)
      cp.bias = vn < -SOLVER.restitutionThreshold ? -k.restitution * vn : 0

      const e = cache.map.get(warmStartKey(s.uid[a], s.uid[b], cp.fid))
      cp.jn = e === undefined ? 0 : e.jn
      cp.jt = e === undefined ? 0 : e.jt
    }
  }
  out.count = c
}

/** `n . ((vB + wB x rB) - (vA + wA x rA))`: negative while the two points approach. */
function relativeNormalVelocity(s: BodyStore, a: number, b: number, cp: ContactPoint,
                                nx: number, ny: number): number {
  const vax = s.vx[a] - s.w[a] * cp.ray
  const vay = s.vy[a] + s.w[a] * cp.rax
  const vbx = s.vx[b] - s.w[b] * cp.rby
  const vby = s.vy[b] + s.w[b] * cp.rbx
  return nx * (vbx - vax) + ny * (vby - vay)
}

/** Applies `+(px,py)` at B's contact point and `-(px,py)` at A's. */
function applyPointImpulse(s: BodyStore, a: number, b: number, px: number, py: number,
                           cp: ContactPoint): void {
  s.vx[a] -= px * s.invMass[a]
  s.vy[a] -= py * s.invMass[a]
  s.w[a] -= s.invInertia[a] * (cp.rax * py - cp.ray * px)
  s.vx[b] += px * s.invMass[b]
  s.vy[b] += py * s.invMass[b]
  s.w[b] += s.invInertia[b] * (cp.rbx * py - cp.rby * px)
}

/**
 * Re-applies the accumulated impulses pulled from the cache. This is the whole of warm starting:
 * the first iteration then starts from last sub-step's answer rather than from zero, which is
 * what lets eight iterations hold a stack that a cold start cannot.
 */
export function warmStartContacts(s: BodyStore, c: ContactArray): void {
  for (let i = 0; i < c.count; i++) {
    const k = c.items[i]
    const nx = k.nx, ny = k.ny
    const tx = -ny, ty = nx
    for (let p = 0; p < k.count; p++) {
      const cp = k.points[p]
      applyPointImpulse(s, k.a, k.b, cp.jn * nx + cp.jt * tx, cp.jn * ny + cp.jt * ty, cp)
    }
  }
}

/**
 * One Gauss-Seidel sweep over every constraint, in `ContactArray` index order, points `0..count`.
 * The **normal** impulse runs first, then friction clamped against it. Each point is solved on
 * its own — there is no 2x2 block solve (ADR-002 leaves that as a later optimisation).
 *
 * The order is normal-then-friction per ADR-013 §2, and it is the order that makes the §4 MUST
 * cone invariant *exact* rather than approximate: `jn` is final for this sweep when `jt` is
 * clamped against it, so the stored pair cannot sit outside the final cone. Under the contract's
 * original friction-first order it could, because the normal pass lowered `jn` after `jt` had
 * been clamped — measured worst case 2.7e-2 relative / 4.2e-4 N·s absolute over sliding,
 * bouncing, spinning, stacked and slope scenarios, against exactly **0** after the swap.
 * Box2D 2.4 and 3.x both solve in this order.
 *
 * `useBias` false drops the restitution target and is the relax pass (`SOLVER.relaxIterations`,
 * ADR-013 §4): it runs after the biased sweeps and before `applyRestitution`, so the bounce
 * impulse is applied once at the end rather than re-converged every sweep. The speculative
 * limit is **not** gated by `useBias` — it is a statement about geometry, and dropping it would
 * stop a fast body short of the surface it has not reached yet (the same reasoning as Box2D 3.x,
 * where only the soft positional bias is gated).
 *
 * `h` is read only for the speculative limit; the restitution target was fixed at prepare time.
 */
export function solveContactVelocities(s: BodyStore, c: ContactArray, h: number,
                                       useBias: boolean): void {
  const invH = h > 0 ? 1 / h : 0
  for (let i = 0; i < c.count; i++) {
    const k = c.items[i]
    const a = k.a, b = k.b
    const nx = k.nx, ny = k.ny
    const tx = -ny, ty = nx
    const friction = k.friction

    // --- normal, clamped to a push ---------------------------------------------------------
    for (let p = 0; p < k.count; p++) {
      const cp = k.points[p]
      if (cp.normalMass === 0) continue
      const vn = relativeNormalVelocity(s, a, b, cp, nx, ny)
      // `cp.bias` is the restitution target, fixed at prepare time, and dropped by the relax
      // pass. The speculative limit is a function of geometry alone, so it is re-derived here
      // every iteration rather than cached — that keeps this function a pure function of its
      // arguments, which the restitution target could not be — and it survives the relax pass.
      let target = useBias ? cp.bias : 0
      if (target === 0 && cp.sep > 0) target = -cp.sep * invH
      const old = cp.jn
      const next = Math.max(old - cp.normalMass * (vn - target), 0)
      cp.jn = next === 0 ? 0 : next
      const d = cp.jn - old
      applyPointImpulse(s, a, b, d * nx, d * ny, cp)
    }

    // --- friction, inside the cone around the normal impulse this sweep just finished ------
    for (let p = 0; p < k.count; p++) {
      const cp = k.points[p]
      if (cp.tangentMass === 0) continue
      const vax = s.vx[a] - s.w[a] * cp.ray
      const vay = s.vy[a] + s.w[a] * cp.rax
      const vbx = s.vx[b] - s.w[b] * cp.rby
      const vby = s.vy[b] + s.w[b] * cp.rbx
      const vt = tx * (vbx - vax) + ty * (vby - vay)

      const max = friction * cp.jn
      const old = cp.jt
      const next = Math.min(Math.max(old - cp.tangentMass * vt, -max), max)
      // `-0` does not survive a JSON round-trip and `Object.is` distinguishes it, so a clamp
      // landing on zero must store `+0` (`factory/state/TRAPS.md`, from the joint limits).
      cp.jt = next === 0 ? 0 : next
      const d = cp.jt - old
      applyPointImpulse(s, a, b, d * tx, d * ty, cp)
    }
  }
}

/**
 * The third stage of ADR-013 §4's solve → relax → restitution scheme: realises each contact
 * point's restitution target once, after the relax sweeps have driven the approach speed out of
 * the contact, so the bounce is built from an approach speed and from nothing else.
 *
 * `jn` is only ever raised here. Restitution adds a push; it never removes one the non-penetration
 * solve established, and keeping the correction one-sided is also what preserves the cone
 * invariant — `|jt| <= friction * jn` was clamped against a `jn` this stage can only increase.
 *
 * Measured against applying restitution inside every velocity sweep (a 1x1 box dropped 0.1 m,
 * 60 s): the restitution above which the box never comes to rest moves from 0.70 to **0.76** (0.78
 * until T021; see `tuning.ts` for the re-measurement and why the figure needs its configuration
 * attached), and
 * the `e = 1` apex after 60 s from 1.566 m to 0.344 m. It does not reach `e = 1`; the residual
 * there is the integrator's (`integrateVelocities` runs before the approach speed is sampled, so
 * an `e = 1` bounce returns `v + g*h`) and is bounded in closed form by
 * `test/core/solver/restitution.test.ts`.
 *
 * ## Simultaneous elastic chains (D028)
 *
 * `prepareContacts` can only sample an approach speed that exists at sub-step start, and in a
 * chain of *touching* bodies only the first pair is approaching then. The rest were still, so
 * they carry `bias === 0` — perfectly inelastic — and the bounce dies in the second body.
 * Measured on §6's `05-newtons-cradle`: the far ball left with 49.4% of the incident speed and
 * the middle three peaked at 1.346 m/s. The collision wave only existed because a pair that
 * *has* a target pushes the next body into the one after it, which is a new approach that nothing
 * was ever going to give a target to.
 *
 * So this stage gives it one. A point whose prepare-time target is zero but which is now
 * approaching faster than `SOLVER.restitutionThreshold` **because an upstream bounce just drove
 * it there** latches its own target from that approach, and the wave propagates contact by
 * contact. Three properties make this safe rather than the compounding restitution the module
 * header warns about:
 *
 *  - **Each point's target is realised at most once per sub-step** (`target` goes to `-1`). Without
 *    that, the upstream pair is re-boosted every time the wave reflects back into it and the
 *    cradle gains energy without bound — measured far/incident 1.55 and ball 0 recoiling at
 *    2.6 m/s, against an incident 2.1.
 *  - **A latched target is derived from a real approach**, not from a stale one: it is `-e * vn`
 *    with `vn` read at the moment the point is reached, so it is the restitution of the collision
 *    that is actually happening.
 *  - **`restitutionThreshold` still gates it**, so a resting pile cannot latch anything: nothing
 *    in a settled stack approaches at 0.5 m/s.
 *
 * `SOLVER.restitutionIterations` passes, because a single Gauss-Seidel pass propagates a wave only
 * when it runs *with* the wave. The `ContactArray` is in ascending body-index order, so the cradle
 * (striker at index 0) resolves in one pass; the same five discs struck from the other end need
 * one pass per contact crossed. Measured far/incident for that reversed chain: 0.545 at one pass,
 * 0.599 at two, 0.627 at four and 0.627 at eight. A pass that changes nothing ends the loop, so a
 * scene with no restitution pays for exactly one.
 */
export function applyRestitution(s: BodyStore, c: ContactArray): void {
  for (let i = 0; i < c.count; i++) {
    const k = c.items[i]
    // `bias` stays the prepare-time field it is documented to be; `target` is this stage's own
    // copy, and the only thing that is consumed.
    for (let p = 0; p < k.count; p++) k.points[p].target = k.points[p].bias
  }

  for (let pass = 0; pass < SOLVER.restitutionIterations; pass++) {
    let moved = false
    for (let i = 0; i < c.count; i++) {
      const k = c.items[i]
      const a = k.a, b = k.b
      const nx = k.nx, ny = k.ny
      for (let p = 0; p < k.count; p++) {
        const cp = k.points[p]
        // A negative `target` is one already realised this sub-step. Nothing may realise it
        // again: a reflecting wave drives an upstream point back into approach, and re-boosting
        // it there is energy from nowhere.
        if (cp.target < 0) continue
        // `jn === 0` is a contact that never pushed: a bounce off a contact that carried no load
        // is the micro-bounce the threshold exists to remove.
        if (cp.normalMass === 0 || cp.jn === 0) continue
        const vn = relativeNormalVelocity(s, a, b, cp, nx, ny)
        if (cp.target === 0) {
          // No prepare-time target. Either the threshold dropped it, or this point was not
          // approaching when the sub-step began and an upstream bounce has since made it so.
          if (k.restitution === 0 || vn >= -SOLVER.restitutionThreshold) continue
          cp.target = -k.restitution * vn
        }
        const next = cp.jn - cp.normalMass * (vn - cp.target)
        if (next <= cp.jn) continue
        const d = next - cp.jn
        cp.jn = next
        cp.target = -1
        applyPointImpulse(s, a, b, d * nx, d * ny, cp)
        moved = true
      }
    }
    if (!moved) break
  }
}

/**
 * One iteration of the position pass. Moves `cx/cy/angle` directly and writes no velocity, so it
 * removes overlap without leaving momentum behind — the ADR-002 pseudo-velocity pass, with the
 * pseudo-velocity folded into the displacement it would have produced over the iteration. That
 * is what keeps a stack from being launched by its own penetration correction.
 *
 * The separation is re-derived from the *current* transforms rather than from the manifold's
 * stored `sep`, which is already stale by the time this runs: `integratePositions` and the joint
 * position pass have both moved the bodies since `prepareContacts`. Each contact point is
 * carried forward as a material point of its body, using the body's rotation since prepare time.
 *
 * **Except for a circle, whose contact point is not a material point of it** (D029). A disc's
 * contact point stays at `centre + r*n` however fast the disc spins, so rotating the stored lever
 * arm by `w*h` lifts it off the surface by `r * (1 - cos(w*h))` and this pass reads that as
 * separation it has already recovered. Measured on `01-projectile`: a circle rolling at 4.58 m/s
 * (`w = -18.98`, `r = 0.25`) sat at **0.016982 m** of real overlap forever, because
 * `cp.sep + rise = -0.016982 + 0.011982` is exactly `-linearSlop`, so `cErr` was 0 and the pass
 * did nothing — 3.4x the slop it is supposed to leave, and the equilibrium was at
 * `linearSlop + r*(1 - cos(w*h))` to within 1e-6. `spinA`/`spinB` suppress the rotation for a
 * circle endpoint and the same ball now rests at **0.005000 m — exactly one slop**. Polygon
 * endpoints are untouched and the ten-box stack is bit-identical: carrying a polygon's point with
 * its rotation is correct and load-bearing (four mutants die on it).
 *
 * Returns the largest overlap in metres present *at the start of this iteration* (0 when
 * nothing overlaps), so a caller running `SOLVER.positionIterations` of them learns the overlap
 * that the previous iterations left behind.
 */
export function solveContactPositions(s: BodyStore, c: ContactArray): number {
  let worst = 0
  for (let i = 0; i < c.count; i++) {
    const k = c.items[i]
    const a = k.a, b = k.b
    const imA = s.invMass[a], imB = s.invMass[b]
    const iIA = s.invInertia[a], iIB = s.invInertia[b]
    const nx = k.nx, ny = k.ny

    // Rotation of each body since prepare time, applied to the stored lever arms.
    const da = k.spinA ? s.angle[a] - refAngle[a] : 0
    const cosA = Math.cos(da), sinA = Math.sin(da)
    const db = k.spinB ? s.angle[b] - refAngle[b] : 0
    const cosB = Math.cos(db), sinB = Math.sin(db)
    const dcxA = s.cx[a] - refCx[a], dcyA = s.cy[a] - refCy[a]
    const dcxB = s.cx[b] - refCx[b], dcyB = s.cy[b] - refCy[b]

    for (let p = 0; p < k.count; p++) {
      const cp = k.points[p]
      const rax = cosA * cp.rax - sinA * cp.ray
      const ray = sinA * cp.rax + cosA * cp.ray
      const rbx = cosB * cp.rbx - sinB * cp.rby
      const rby = sinB * cp.rbx + cosB * cp.rby

      // Displacement of each body's material contact point since prepare time.
      const dax = dcxA + rax - cp.rax, day = dcyA + ray - cp.ray
      const dbx = dcxB + rbx - cp.rbx, dby = dcyB + rby - cp.rby
      const sep = cp.sep + nx * (dbx - dax) + ny * (dby - day)
      if (-sep > worst) worst = -sep

      const crA = rax * ny - ray * nx
      const crB = rbx * ny - rby * nx
      const kn = imA + imB + iIA * crA * crA + iIB * crB * crB
      if (kn <= 0) continue

      // `sep + linearSlop` leaves the slop uncorrected, which is what stops the pass from
      // chasing the last few microns forever; the clamp to `<= 0` makes the correction one-sided
      // (a separated or speculative contact is never pulled together) and the lower clamp caps
      // the recovery from a deep overlap.
      const cErr = Math.min(Math.max(SOLVER.baumgarte * (sep + SOLVER.linearSlop),
                                     -SOLVER.maxLinearCorrection), 0)
      if (cErr === 0) continue
      const j = -cErr / kn
      const px = j * nx, py = j * ny
      s.cx[a] -= px * imA
      s.cy[a] -= py * imA
      s.angle[a] -= iIA * (rax * py - ray * px)
      s.cx[b] += px * imB
      s.cy[b] += py * imB
      s.angle[b] += iIB * (rbx * py - rby * px)
    }
  }
  return worst
}

/**
 * Writes the accumulated impulses back into the cache under `(uidA, uidB, fid)`. Existing
 * entries are mutated in place, so a steady-state scene allocates nothing here either. The
 * caller prunes: this function only ever adds or refreshes.
 */
export function storeImpulses(s: BodyStore, c: ContactArray, cache: WarmStartCache): void {
  for (let i = 0; i < c.count; i++) {
    const k = c.items[i]
    const ua = s.uid[k.a], ub = s.uid[k.b]
    for (let p = 0; p < k.count; p++) {
      const cp = k.points[p]
      const key = warmStartKey(ua, ub, cp.fid)
      const e = cache.map.get(key)
      if (e === undefined) {
        cache.map.set(key, { ua, ub, fid: cp.fid, jn: cp.jn, jt: cp.jt })
      } else {
        e.jn = cp.jn
        e.jt = cp.jt
      }
    }
  }
}
