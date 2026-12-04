/**
 * The world's internal state and the small operations every other file in this directory needs:
 * id allocation (ADR-008), diagnostics, the uid↔index map, the touching-set key, and the one
 * wake helper that makes D007 a single line at each call site.
 *
 * It is a plain record rather than a class because the pipeline, the serialiser and the scene
 * loader are separate files operating on the same state, and a record keeps the dependency
 * direction one-way: `state → {pipeline, serialize, scene} → world`. Nothing here imports
 * `world.ts`.
 *
 * Two mechanical rules inherited from the stores: **no typed-array locals across a push** (growth
 * replaces every column), and **every index held across a `removeBodyAt` is invalid** — which is
 * why `uidIndex` is rebuilt there rather than patched.
 */
import type { MaterialTable, Vec2, WorldOptions } from '../types'
import type { BodyStore } from '../bodies/store'
import { createBodyStore, indexOf, isAsleep } from '../bodies/store'
import { wakeBody } from '../islands/sleep'
import type { AabbArrays } from '../broadphase/aabbs'
import { createAabbArrays } from '../broadphase/aabbs'
import type { PairList } from '../broadphase/sap'
import { createPairList } from '../broadphase/sap'
import type { Manifold } from '../collide/manifold'
import type { IslandSet } from '../islands/build'
import { createIslandSet } from '../islands/build'
import type { JointStore } from '../joints/store'
import { createJointStore } from '../joints/store'
import type { FieldStore } from '../fields/store'
import { createFieldStore } from '../fields/store'
import type { RuleStore } from '../rules/store'
import { createRuleStore } from '../rules/store'
import type { TriggerPair } from '../rules/evaluate'
import type { ContactArray } from '../solver/contacts'
import { createContactArray } from '../solver/contacts'
import type { WarmStartCache } from '../solver/warmstart'
import { createWarmStartCache } from '../solver/warmstart'
import type { Rng } from '../math/rng'
import { createRng } from '../math/rng'
import type { EventBus } from '../events/bus'
import { createEventBus } from '../events/bus'
import { WORLD } from './tuning'
import type { BodyDesc } from '../types'

/** A `spawn` rule action waiting for the one flush point per sub-step. */
export interface SpawnRequest { desc: BodyDesc; x: number; y: number }

export interface WorldState {
  // --- the nine modules this world assembles -------------------------------------------
  s: BodyStore
  fs: FieldStore
  js: JointStore
  rs: RuleStore
  aabbs: AabbArrays
  pairs: PairList
  contacts: ContactArray
  cache: WarmStartCache
  islands: IslandSet
  bus: EventBus
  rng: Rng

  // --- configuration (ADR-003, ADR-012) ------------------------------------------------
  gravity: Vec2
  /** The fixed sub-step, constant for the world's lifetime. */
  h: number
  seed: number
  /** Injected by callers outside the core; `() => 0` by default (ADR-012). */
  clock: () => number
  materials: MaterialTable | undefined
  name: string | undefined

  // --- serialised scalars --------------------------------------------------------------
  steps: number
  score: number
  accumulator: number
  nextUid: number
  nextBody: number
  nextField: number
  nextJoint: number
  nextRule: number

  // --- serialised sets, as packed uid pairs --------------------------------------------
  touching: Set<number>
  sensing: Set<number>

  // --- reporting -----------------------------------------------------------------------
  diagnostics: string[]
  /** Diagnostics suppressed by `WORLD.maxDiagnostics`, so the cap is visible rather than silent. */
  suppressed: number
  stepTimeMs: number
  /** Contact constraints the last sub-step solved — `stats().contactCount`. */
  liveContacts: number

  // --- per-sub-step working state -------------------------------------------------------
  /** Contact manifolds, one per surviving pair; 1:1 with `contacts.items` by construction. */
  manifolds: Manifold[]
  manifoldCount: number
  /** Sensor manifolds, kept in a separate pool so a sensor can never reach the solver. */
  sensors: Manifold[]
  sensorCount: number
  destroyQueue: number[]
  spawnQueue: SpawnRequest[]
  triggers: TriggerPair[]
  triggerCount: number
  touchingNext: Set<number>
  sensingNext: Set<number>
  liveKeys: Set<number>
  contactA: Int32Array
  contactB: Int32Array
  /**
   * The body **uids** of each live contact constraint, snapshotted at step 12 alongside the
   * warm-start prune (which already reads them). `ContactConstraint.a/b` are body *indices*, and
   * step 16 applies the destroy queue — so after a sub-step that destroyed a body those indices
   * name the wrong rows, silently. `contacts()` resolves through these instead, and a uid whose
   * body is gone simply fails `indexOfUid` and is dropped. Debug-read only; nothing in the step
   * path reads them back.
   */
  contactUidA: Int32Array
  contactUidB: Int32Array
  endBuffer: number[]
  /** uid → body index. Lookup only; rebuilt on every removal, never iterated in the step path. */
  uidIndex: Map<number, number>
  /** Guards re-entrant `step()` from inside an event callback. */
  stepping: boolean
}

export function createWorldState(options?: WorldOptions): WorldState {
  const g = options?.gravity
  const gravity: Vec2 = {
    x: typeof g?.x === 'number' && Number.isFinite(g.x) ? g.x : WORLD.gravityX,
    y: typeof g?.y === 'number' && Number.isFinite(g.y) ? g.y : WORLD.gravityY,
  }
  const rawH = options?.fixedTimeStep
  // A non-positive or non-finite timestep would make every sub-step a no-op or a NaN factory.
  const h = typeof rawH === 'number' && Number.isFinite(rawH) && rawH > 0 ? rawH : WORLD.fixedTimeStep
  const rawSeed = options?.seed
  const seed = typeof rawSeed === 'number' && Number.isFinite(rawSeed) ? rawSeed >>> 0 : WORLD.seed
  const clock = typeof options?.clock === 'function' ? options.clock : () => 0

  const diagnostics: string[] = []
  const st: WorldState = {
    s: createBodyStore(),
    fs: createFieldStore(),
    js: createJointStore(),
    rs: createRuleStore(),
    aabbs: createAabbArrays(),
    pairs: createPairList(),
    contacts: createContactArray(),
    cache: createWarmStartCache(),
    islands: createIslandSet(),
    // The bus is created with an error sink rather than a reference to the world, so a throwing
    // callback reaches `diagnostics()` without `src/core/events/` knowing what a world is (§7.3).
    bus: createEventBus((err, e) => {
      pushDiagnostic(st, `listener for "${e.type}" threw: ${messageOf(err)}`)
    }),
    rng: createRng(seed),
    gravity,
    h,
    seed,
    clock,
    materials: undefined,
    name: undefined,
    steps: 0,
    score: 0,
    accumulator: 0,
    nextUid: 0,
    nextBody: 0,
    nextField: 0,
    nextJoint: 0,
    nextRule: 0,
    touching: new Set(),
    sensing: new Set(),
    diagnostics,
    suppressed: 0,
    stepTimeMs: 0,
    liveContacts: 0,
    manifolds: [],
    manifoldCount: 0,
    sensors: [],
    sensorCount: 0,
    destroyQueue: [],
    spawnQueue: [],
    triggers: [],
    triggerCount: 0,
    touchingNext: new Set(),
    sensingNext: new Set(),
    liveKeys: new Set(),
    contactA: new Int32Array(0),
    contactB: new Int32Array(0),
    contactUidA: new Int32Array(0),
    contactUidB: new Int32Array(0),
    endBuffer: [],
    uidIndex: new Map(),
    stepping: false,
  }
  return st
}

/** The message of anything a callback may have thrown, without assuming it is an `Error`. */
function messageOf(err: unknown): string {
  if (err instanceof Error) return err.message
  return String(err)
}

/**
 * Appends a diagnostic, capped. §7.3 forbids console output, so this list is the *only* channel
 * for an unresolved material, a duplicate id, dropped time or a throwing listener — and a
 * `step(dt)` that drops time every frame would otherwise grow it without bound.
 */
export function pushDiagnostic(st: WorldState, message: string): void {
  if (st.diagnostics.length >= WORLD.maxDiagnostics) {
    st.suppressed++
    return
  }
  st.diagnostics.push(message)
}

/** `diagnostics()`: a copy, so a caller cannot edit the world's record of its own complaints. */
export function readDiagnostics(st: WorldState): string[] {
  const out = st.diagnostics.slice()
  if (st.suppressed > 0) out.push(`${st.suppressed} further diagnostics suppressed (cap ${WORLD.maxDiagnostics})`)
  return out
}

/**
 * The §2 mutation wake (ADR-006, D007). Every path in this directory that writes a body's
 * velocity, mass, material or pose from outside the step path calls this first, because
 * `updateSleep` cannot detect a sleeper that was handed motion: `sleepCandidate` goes false, the
 * timer resets, and the island stays asleep holding velocity it will never integrate.
 *
 * The wake is **transitive over the recorded touching set**, and that is not a refinement — it is
 * what keeps the contact events honest. A pile that is asleep produces no contacts at all (the
 * broadphase drops a pair with two sleeping sides and the pipeline drops one with no awake
 * dynamic side), so for one sub-step after waking a single body, its neighbour is awake while the
 * body under *that* one is still asleep; the pair between them is neither solved nor "both
 * frozen", so it would end and immediately begin again — re-firing every contact rule on the
 * pile. Waking the whole recorded island at once removes the gap. It is also what `updateSleep`
 * would do a sub-step later, by its mixed-island rule, so this only moves the wake earlier.
 *
 * Iterative rather than recursive, and idempotent: an already-awake body is never re-queued, so
 * the walk terminates after visiting each sleeper once.
 */
export function wake(st: WorldState, i: number): void {
  const s = st.s
  if (i < 0 || i >= s.count) return
  const spread = isAsleep(s, i)
  wakeBody(s, i)
  if (!spread) return

  const queue = [i]
  while (queue.length > 0) {
    const k = queue.pop() as number
    const uid = s.uid[k]
    for (const key of st.touching) {
      const ua = keyUidA(key), ub = keyUidB(key)
      if (ua !== uid && ub !== uid) continue
      const j = indexOfUid(st, ua === uid ? ub : ua)
      if (j < 0 || !isAsleep(s, j)) continue
      wakeBody(s, j)
      queue.push(j)
    }
  }
}

/**
 * ADR-008 id allocation. A supplied id is used verbatim when free; when it is taken, `#2`, `#3`,
 * … is appended until it is free and the collision is reported. Generated ids come from the
 * matching monotonic counter, which never resets and never reuses a number, so a destroyed `b7`
 * is never resurrected as a different body — rules and the UI hold ids.
 */
export function allocId(want: string | undefined, generate: () => string,
                        taken: (id: string) => boolean, report: (m: string) => void): string {
  // `generate` is a thunk so the counter is consumed only when an id is actually generated: a
  // scene that names every body must not advance `nextBody`, or a reload would hand out
  // different generated ids than the original run and the §3 round-trip would stop being exact.
  const base = typeof want === 'string' && want.length > 0 ? want : generate()
  if (!taken(base)) return base
  let n = 2
  while (taken(`${base}#${n}`)) n++
  const id = `${base}#${n}`
  report(`id "${base}" is already taken; using "${id}"`)
  return id
}

export const bodyIdTaken = (st: WorldState) => (id: string): boolean => indexOf(st.s, id) >= 0

/**
 * The touching/sensing set key: `ua * maxUid + ub` with `ua < ub`, which is injective and exact
 * as a double because `maxUid` is `2**19` (the solver's warm-start bound), so the product stays
 * under `2**38`. Ascending key order is ascending `(ua, ub)` order, which is what lets the
 * serialised sets and the end-of-contact events be canonical without a comparator.
 */
export function pairKey(ua: number, ub: number): number {
  return ua < ub ? ua * WORLD.maxUid + ub : ub * WORLD.maxUid + ua
}

export const keyUidA = (key: number): number => Math.floor(key / WORLD.maxUid)
export const keyUidB = (key: number): number => key % WORLD.maxUid

/** Rebuilds `uidIndex`. Called after any `removeBodyAt`, which shifts every index above it. */
export function rebuildUidIndex(st: WorldState): void {
  st.uidIndex.clear()
  for (let i = 0; i < st.s.count; i++) st.uidIndex.set(st.s.uid[i], i)
}

/** The live body index for a uid, or -1. Lookup only. */
export function indexOfUid(st: WorldState, uid: number): number {
  const i = st.uidIndex.get(uid)
  return i === undefined ? -1 : i
}
