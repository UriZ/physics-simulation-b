/**
 * The fixed sub-step, in the exact order `factory/contracts/world.md` fixes it. Nothing numeric
 * lives here; what lives here is **order**, and with a Gauss-Seidel solver the order *is* the
 * result (ADR-004). Any reordering changes every scene's numbers, so the step numbers in the
 * comments below are the contract's and are not decoration.
 *
 * Four decisions in here were made by the orchestrator rather than by this file, and are recorded
 * at the point they take effect so nobody re-litigates them from the code:
 *
 *  - fields run **after** `integrateVelocities` (step 3, see the comment there);
 *  - `applyFields` is given no island set, because a field cannot wake anything by design;
 *  - `computeAabbs` runs **every** sub-step, because the broadphase's staleness guard cannot see
 *    a body that merely moved (D012);
 *  - sensors are excluded at step 5 and nowhere else.
 *
 * One decision is this file's own and is stated at `subStep`: a sub-step is `n` micro-steps, and
 * `n` comes from the swept pair list (`substep.ts`, D032).
 */
import { clearForces, integratePositions, integrateVelocities } from '../bodies/integrate'
import { BodyFlag } from '../bodies/flags'
import { isAsleep } from '../bodies/store'
import { computeAabbs } from '../broadphase/aabbs'
import { findPairs } from '../broadphase/sap'
import { createManifold } from '../collide/manifold'
import { collidePair } from '../collide/narrowphase'
import { applyFields } from '../fields/apply'
import { buildIslands } from '../islands/build'
import { updateSleep } from '../islands/sleep'
import { prepareJoints, solveJointPositions, solveJointVelocities, warmStartJoints } from '../joints/solve'
import type { RuleContext } from '../rules/evaluate'
import { evaluateContactRules, evaluateIntervalRules } from '../rules/evaluate'
import {
  applyRestitution, prepareContacts, solveContactPositions, solveContactVelocities,
  storeImpulses, warmStartContacts,
} from '../solver/contacts'
import { SOLVER } from '../solver/tuning'
import { pruneWarmStartCache, warmStartKey } from '../solver/warmstart'
import type { SimEvent } from '../types'
import type { WorldState } from './state'
import { indexOfUid, keyUidA, keyUidB, pairKey, wake } from './state'
import { addBody, removeBodyIndex } from './mutate'
import { microStepCount } from './substep'

/** Per-island "has at least one awake member", recomputed once per sub-step. */
let awakeIsland = new Uint8Array(0)

/**
 * One fixed sub-step, which is `n` **micro-steps** of `h / n` — §4's "sub-stepping"
 * anti-tunnelling mechanism, added for D032 after the speculative contact was measured to run out
 * at 2.4 m/s. `substep.ts` carries the derivation and the numbers; what matters here is the
 * shape of it:
 *
 *  - **`n` is 1 unless a swept pair is closing faster than its geometry tolerates**, so every
 *    shipped scene and both 300-body stress piles are bit-identical to the pre-change tree. The
 *    `n === 1` branch is the same single call this function used to be.
 *  - The decision needs this sub-step's swept bounds, so the broadphase runs here first, at the
 *    full `h`. Each micro-step then recomputes its own at `h / n`. The decision pass cannot be
 *    folded into the first micro-step's: step 4 runs *after* `integrateVelocities`, and sweeping
 *    pre-integration velocities instead is a different (and no longer bit-identical) world.
 *  - **`steps++` and `flush()` are per sub-step, not per micro-step.** `stats().steps` counts
 *    fixed sub-steps (`world.md`), the §3 `state.steps` round-trips against that count, and an
 *    event callback still sees one flush per `step()` — a micro-step is not a step anyone outside
 *    this file can observe. Everything inside a micro-step that is measured in *time* —
 *    `updateSleep`'s timers, `evaluateIntervalRules` — is handed `h / n` and so accumulates to
 *    the same `h`, which is why the ten-box stack still first sleeps on sub-step 134.
 */
export function subStep(st: WorldState, ctx: RuleContext): void {
  computeAabbs(st.s, st.h, st.aabbs)
  findPairs(st.s, st.aabbs, st.pairs)
  const n = microStepCount(st)
  if (n === 1) {
    microStep(st, ctx, st.h)
  } else {
    const hm = st.h / n
    for (let i = 0; i < n; i++) microStep(st, ctx, hm)
  }
  st.steps++
  st.bus.flush()
}

/**
 * One micro-step: the pipeline proper, in the exact order `world.md` fixes it. `h` is `st.h / n`
 * and is the only thing that varies between micro-steps — the world's `h` itself never does
 * (ADR-003). `ctx` is the world's `RuleContext`.
 */
function microStep(st: WorldState, ctx: RuleContext, h: number): void {
  const s = st.s

  // 1-2. Forces cleared, then gravity and the force accumulator integrated into velocity.
  clearForces(s)
  integrateVelocities(s, st.gravity, h)

  // 3. Fields, AFTER `integrateVelocities`. Orchestrator decision (T012 brief, from T007's
  //    handoff): drag then damps this sub-step's gravity increment, which is the more physical
  //    reading, and the choice moves every scene's numbers by a sub-step of damping — so it is
  //    pinned here rather than left to taste. `applyFields` gets no island set: a field cannot
  //    wake a sleeper by design (ADR-006), and passing one "for symmetry" would invite exactly
  //    that.
  applyFields(st.fs, s, h)

  // 4. Bounds then pairs. `computeAabbs` runs every sub-step, unconditionally: the broadphase's
  //    guard compares `aabbs.rows` against the body count, which catches an add or a remove but
  //    *cannot* catch a body that moved — `AabbArrays` records no transform (D012). Rebuilding is
  //    the whole defence, and it is also what the swept bounds need, since they depend on the
  //    current velocity.
  computeAabbs(s, h, st.aabbs)
  findPairs(s, st.aabbs, st.pairs)

  // 5. Narrowphase in pair-list order, partitioned into sensor and contact manifolds.
  narrowphase(st)

  // 6. A contact with exactly one sleeping side wakes that side.
  wakePass(st)

  // 7. Islands over the contact and joint endpoints.
  buildIslandsForStep(st)

  // 8. Constraint setup and warm starting.
  prepareContacts(s, st.manifolds, st.manifoldCount, st.cache, st.contacts)
  prepareJoints(st.js, s, h)
  warmStartContacts(s, st.contacts)
  warmStartJoints(st.js, s)
  freezeSleepers(st)
  st.liveContacts = st.contacts.count

  // 9. Velocity solve: joints then contacts, per island, then the relax sweeps, then restitution
  //    once (ADR-013 §4). `solveContactVelocities` takes no island range on purpose: islands
  //    share no dynamic body and a static body shared between two islands cannot carry coupling,
  //    because every write to it is multiplied by a zero inverse mass — so an ascending sweep of
  //    the whole `ContactArray` is bit-identical to a per-island loop.
  for (let it = 0; it < SOLVER.velocityIterations; it++) {
    solveJointVelocitiesByIsland(st, h)
    solveContactVelocities(s, st.contacts, h, true)
  }
  for (let it = 0; it < SOLVER.relaxIterations; it++) {
    // Joints take part in the relax sweeps too. There is nothing for them to relax — ADR-002
    // gives a rigid joint no velocity bias at all — so this is simply four more joint
    // iterations, and it keeps the two constraint families converging against each other rather
    // than letting the contacts move on their own for the last four sweeps.
    solveJointVelocitiesByIsland(st, h)
    solveContactVelocities(s, st.contacts, h, false)
  }
  applyRestitution(s, st.contacts)

  // 10-11. Positions, then the pseudo-position pass: joints then contacts, per island.
  integratePositions(s, h)
  for (let it = 0; it < SOLVER.positionIterations; it++) {
    solveJointPositionsByIsland(st)
    solveContactPositions(s, st.contacts)
  }

  // 12. Impulses stored by `(uidA, uidB, fid)` and the cache pruned to this sub-step's contacts.
  storeImpulses(s, st.contacts, st.cache)
  prune(st)

  // 13. Sleep, measured on post-solve velocity.
  updateSleep(s, st.islands, h)

  // 14. The touching and sensing diff, which is where every contact and sensor event comes from.
  diffTouchSets(st)

  // 15. Rules: contact- and sensor-triggered first, then interval.
  evaluateContactRules(st.rs, ctx, st.triggers, st.triggerCount)
  evaluateIntervalRules(st.rs, ctx, h)

  // 16. The destroy/spawn queue, at the one point in the sub-step where no index is held.
  applyQueues(st)

}

/**
 * Step 5. Pairs arrive in ascending `(a, b)` order and are narrowphased in that order, which is
 * the order the whole solve inherits (ADR-004).
 *
 * **Sensors are excluded here and nowhere else.** A sensor is broadphased and narrowphased, never
 * islanded and never solved, *including* when the other body is not a sensor — a sensor manifold
 * reaching the solver is a defect in this function, not in the solver.
 *
 * A contact pair in which neither body is awake-and-dynamic is dropped: two sleepers and two
 * statics are already excluded by the broadphase, but a static against a *sleeping* dynamic body
 * is not (a static body never carries the asleep bit, so the "both asleep" test cannot see it),
 * and that is the pair a settled stack is made of.
 */
function narrowphase(st: WorldState): void {
  const s = st.s
  const pairs = st.pairs
  let nc = 0
  let ns = 0
  for (let k = 0; k < pairs.count; k++) {
    const a = pairs.a[k], b = pairs.b[k]
    const fa = s.flags[a], fb = s.flags[b]

    if (((fa | fb) & BodyFlag.Sensor) !== 0) {
      while (st.sensors.length <= ns) st.sensors.push(createManifold())
      if (collidePair(s, a, b, st.sensors[ns])) ns++
      continue
    }

    const awakeDynamicA = (fa & (BodyFlag.Static | BodyFlag.Asleep)) === 0
    const awakeDynamicB = (fb & (BodyFlag.Static | BodyFlag.Asleep)) === 0
    if (!awakeDynamicA && !awakeDynamicB) continue

    while (st.manifolds.length <= nc) st.manifolds.push(createManifold())
    // `collidePair` returning true always leaves `count > 0`, so the surviving manifolds are
    // 1:1 with the constraints `prepareContacts` will emit — which is what lets step 7 build the
    // island endpoints from this list and get `ContactArray` indices (a zero-point manifold
    // would break that correspondence, and cannot occur here).
    if (collidePair(s, a, b, st.manifolds[nc])) nc++
  }
  st.manifoldCount = nc
  st.sensorCount = ns
}

/**
 * Step 6. The new-pair wake source the sleep module cannot see: a moving body that has just
 * reached a sleeper is in a manifold with it, and the sleeper must wake *before* the solve, or
 * the contact would push on a body that is not integrating.
 *
 * "Both ends in the same island, one awake" is already handled inside `updateSleep`; this is the
 * case where the awake side is what *created* the island edge this sub-step.
 */
function wakePass(st: WorldState): void {
  const s = st.s
  for (let i = 0; i < st.manifoldCount; i++) {
    const m = st.manifolds[i]
    const sleepA = isAsleep(s, m.a)
    const sleepB = isAsleep(s, m.b)
    if (sleepA === sleepB) continue
    wake(st, sleepA ? m.a : m.b)
  }
}

/** Step 7. Endpoints from the surviving manifolds (1:1 with the contacts) and the joint store. */
function buildIslandsForStep(st: WorldState): void {
  const n = st.manifoldCount
  if (st.contactA.length < n) {
    let cap = Math.max(16, st.contactA.length)
    while (cap < n) cap *= 2
    st.contactA = new Int32Array(cap)
    st.contactB = new Int32Array(cap)
  }
  for (let i = 0; i < n; i++) {
    st.contactA[i] = st.manifolds[i].a
    st.contactB[i] = st.manifolds[i].b
  }
  buildIslands(st.s, st.contactA, st.contactB, n, st.js.a, st.js.b, st.js.count, st.islands)

  const count = st.islands.count
  if (awakeIsland.length < count) awakeIsland = new Uint8Array(Math.max(16, count * 2))
  for (let isl = 0; isl < count; isl++) {
    const start = st.islands.bodyStart[isl], end = start + st.islands.bodyCount[isl]
    let anyAwake = 0
    for (let k = start; k < end; k++) {
      if (!isAsleep(st.s, st.islands.bodies[k])) { anyAwake = 1; break }
    }
    awakeIsland[isl] = anyAwake
  }
}

/**
 * Joints do not respect sleep: a joint whose bodies are asleep is still solved if it is passed,
 * and it *will* move a sleeping body (`factory/state/TRAPS.md`, from T005). Filtering is the
 * pipeline's job, and the island lists are the filter — a joint's two dynamic ends are unioned
 * into one island, so an island is asleep or awake as a whole.
 */
function solveJointVelocitiesByIsland(st: WorldState, h: number): void {
  const isl = st.islands
  for (let k = 0; k < isl.count; k++) {
    const n = isl.jointCount[k]
    if (n === 0 || awakeIsland[k] === 0) continue
    solveJointVelocities(st.js, st.s, h, isl.joints, isl.jointStart[k], n)
  }
}

function solveJointPositionsByIsland(st: WorldState): void {
  const isl = st.islands
  for (let k = 0; k < isl.count; k++) {
    const n = isl.jointCount[k]
    if (n === 0 || awakeIsland[k] === 0) continue
    solveJointPositions(st.js, st.s, isl.joints, isl.jointStart[k], n)
  }
}

/**
 * D007, and the one place this pipeline cannot express its intent through a parameter:
 * `warmStartJoints` takes no island list, so it re-applies every joint's accumulated impulse
 * including a sleeping island's, which would leave a body asleep holding velocity it will never
 * integrate — invisible to `updateSleep`, and a long-run determinism failure that reads as
 * solver drift.
 *
 * A sleeping body's velocity is exactly zero (`updateSleep` writes `0`, not a small number), so
 * restoring it here is *identical* to having skipped the impulse application for that body: the
 * impulse's effect on the joint's other end is applied independently and is untouched. A list
 * parameter on `warmStartJoints` would be the better shape; see this task's `## Requests`.
 */
function freezeSleepers(st: WorldState): void {
  const s = st.s
  for (let i = 0; i < s.count; i++) {
    if ((s.flags[i] & BodyFlag.Asleep) === 0) continue
    s.vx[i] = 0
    s.vy[i] = 0
    s.w[i] = 0
  }
}

/**
 * Step 12. The cache keeps only keys this sub-step's contacts actually used.
 *
 * The same loop snapshots each constraint's two body **uids** for `contacts()`, since it already
 * has them in hand. `ContactConstraint.a/b` are indices and step 16 can remove a body, which
 * shifts every index above it — so a debug reader that trusted `c.a` after a sub-step with a
 * destroy would name the wrong body with no symptom. Two typed-array stores per contact.
 */
function prune(st: WorldState): void {
  const live = st.liveKeys
  live.clear()
  const s = st.s
  const n = st.contacts.count
  if (st.contactUidA.length < n) {
    let cap = Math.max(16, st.contactUidA.length)
    while (cap < n) cap *= 2
    st.contactUidA = new Int32Array(cap)
    st.contactUidB = new Int32Array(cap)
  }
  for (let i = 0; i < n; i++) {
    const c = st.contacts.items[i]
    const ua = s.uid[c.a], ub = s.uid[c.b]
    st.contactUidA[i] = ua
    st.contactUidB[i] = ub
    for (let p = 0; p < c.count; p++) {
      live.add(warmStartKey(ua, ub, c.points[p].fid))
    }
  }
  pruneWarmStartCache(st.cache, live)
}

/**
 * Step 14: diff this sub-step's touching and sensing sets against the previous sub-step's and
 * queue the four contact/sensor events, in contact-array order.
 *
 * **Touching is not manifold existence.** A manifold exists up to `COLLIDE.speculativeMargin`
 * (0.04 m) of *positive* separation (ADR-010), so firing `contactBegin` on existence makes
 * `07-domino-rules` score before anything has touched and `05-newtons-cradle` fire five events
 * before the first collision. The criterion is the contract's: some point with `sep <= 0`, or a
 * non-zero accumulated normal impulse — i.e. geometric overlap, or a contact that actually
 * pushed. A sensor overlap uses the `sep <= 0` half of the same test, since a sensor never
 * carries an impulse to ask about.
 *
 * `contactEnd`/`sensorExit` are emitted in ascending uid-pair order rather than in the previous
 * set's insertion order, so the event stream is a function of the state and not of the history
 * that produced it — which matters after a `loadScene`, where the set is rebuilt from a sorted
 * array and would otherwise dispatch its ends in a different order than the world it came from.
 */
function diffTouchSets(st: WorldState): void {
  const s = st.s
  const nextTouch = st.touchingNext
  const nextSense = st.sensingNext
  nextTouch.clear()
  nextSense.clear()
  st.triggerCount = 0

  for (let i = 0; i < st.contacts.count; i++) {
    const c = st.contacts.items[i]
    let touching = false
    let impulse = 0
    for (let p = 0; p < c.count; p++) {
      const cp = c.points[p]
      if (cp.sep <= 0 || cp.jn !== 0) touching = true
      impulse += cp.jn
    }
    if (!touching) continue
    const key = pairKey(s.uid[c.a], s.uid[c.b])
    nextTouch.add(key)
    if (st.touching.has(key)) continue
    // The manifold's first point, not an average of its two: an average is not a contact point.
    const cp = c.points[0]
    st.bus.queue({
      type: 'contactBegin',
      a: s.id[c.a],
      b: s.id[c.b],
      point: { x: cp.px, y: cp.py },
      normal: { x: c.nx, y: c.ny },
      impulse,
    })
    trigger(st, c.a, c.b, cp.px, cp.py, false)
  }

  for (let i = 0; i < st.sensorCount; i++) {
    const m = st.sensors[i]
    let overlapping = false
    for (let p = 0; p < m.count; p++) if (m.sep[p] <= 0) overlapping = true
    if (!overlapping) continue
    const key = pairKey(s.uid[m.a], s.uid[m.b])
    nextSense.add(key)
    if (st.sensing.has(key)) continue
    st.bus.queue({
      type: 'sensorEnter',
      a: s.id[m.a],
      b: s.id[m.b],
      point: { x: m.px[0], y: m.py[0] },
      normal: { x: m.nx, y: m.ny },
    })
    trigger(st, m.a, m.b, m.px[0], m.py[0], true)
  }

  carryFrozen(st, st.touching, nextTouch)
  carryFrozen(st, st.sensing, nextSense)

  queueEnds(st, st.touching, nextTouch, 'contactEnd')
  queueEnds(st, st.sensing, nextSense, 'sensorExit')

  // Swap rather than copy: the sets are the same two objects for the world's lifetime.
  const t = st.touching; st.touching = nextTouch; st.touchingNext = t
  const u = st.sensing; st.sensing = nextSense; st.sensingNext = u
}

/**
 * A pair whose two bodies are *both* frozen — asleep, or static — is carried forward unchanged
 * rather than diffed away.
 *
 * Without this, falling asleep ends every contact in the island: the broadphase drops a pair with
 * two sleeping sides, this pipeline drops one with no awake dynamic side (step 5), so a settled
 * stack produces no constraints, `contactEnd` fires for contacts that are still physically
 * touching, and waking fires `contactBegin` again — which re-triggers every contact rule and
 * re-scores `07-domino-rules` every time a pile settles and is nudged.
 *
 * Carrying them is sound because neither body moved: a frozen body skips both integrations, and
 * the position pass can only move a body that has a constraint, which a frozen pair has none of.
 * The only way one *can* move is an outside edit, and `editBody` wakes the touching partners for
 * exactly that reason.
 */
function carryFrozen(st: WorldState, prev: Set<number>, next: Set<number>): void {
  const s = st.s
  const frozen = BodyFlag.Static | BodyFlag.Asleep
  for (const key of prev) {
    if (next.has(key)) continue
    const ia = indexOfUid(st, keyUidA(key))
    const ib = indexOfUid(st, keyUidB(key))
    if (ia < 0 || ib < 0) continue
    if ((s.flags[ia] & frozen) !== 0 && (s.flags[ib] & frozen) !== 0) next.add(key)
  }
}

function queueEnds(st: WorldState, prev: Set<number>, next: Set<number>,
                   type: 'contactEnd' | 'sensorExit'): void {
  const ended = st.endBuffer
  ended.length = 0
  for (const key of prev) if (!next.has(key)) ended.push(key)
  if (ended.length === 0) return
  ended.sort((x, y) => x - y)
  for (const key of ended) {
    const ia = indexOfUid(st, keyUidA(key))
    const ib = indexOfUid(st, keyUidB(key))
    // A removed body's pairs are purged at the removal, so both ends are normally still live; a
    // missing one means the pair ended because the body did, and `bodyRemoved` already said so.
    if (ia < 0 || ib < 0) continue
    const e: SimEvent = { type, a: st.s.id[ia], b: st.s.id[ib] }
    st.bus.queue(e)
  }
}

/** A reused `TriggerPair`: the rule evaluator reads `[0, triggerCount)` and never keeps one. */
function trigger(st: WorldState, a: number, b: number, px: number, py: number, sensor: boolean): void {
  while (st.triggers.length <= st.triggerCount) st.triggers.push({ a: 0, b: 0, px: 0, py: 0, sensor: false })
  const t = st.triggers[st.triggerCount++]
  t.a = a
  t.b = b
  t.px = px
  t.py = py
  t.sensor = sensor
}

/**
 * Step 16. Rules queue destroys and spawns; this is where they are applied, and it is the only
 * point in a sub-step at which the body store changes, because `removeBodyAt` invalidates every
 * index the contact list, the islands, the joints and the warm-start cache hold.
 *
 * **Destroys run in descending index order**, so the downward shift from one removal cannot
 * disturb an index still waiting in the queue; spawns then run in queue order. T008's harness
 * picked the same order, but that is its test harness and not a specification — this is the
 * pipeline's choice, and what makes it legitimate is that it is stated and deterministic.
 */
function applyQueues(st: WorldState): void {
  if (st.destroyQueue.length > 0) {
    st.destroyQueue.sort((x, y) => y - x)
    for (const i of st.destroyQueue) {
      if (i >= 0 && i < st.s.count) removeBodyIndex(st, i)
    }
    st.destroyQueue.length = 0
  }
  if (st.spawnQueue.length > 0) {
    // Copied before iterating: `addBody` cannot queue a spawn, but a future action could, and an
    // array being appended to while it is iterated is the kind of loop that runs forever.
    const pending = st.spawnQueue.slice()
    st.spawnQueue.length = 0
    for (const sp of pending) {
      addBody(st, { ...sp.desc, position: { x: sp.x, y: sp.y } })
    }
  }
}
