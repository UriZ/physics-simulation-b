/**
 * The ADR-002 sub-step pipeline, reduced to the parts a contact touches: integrate velocities,
 * broadphase, narrowphase, islands, prepare, warm start, `SOLVER.velocityIterations` biased
 * velocity sweeps, `SOLVER.relaxIterations` relax sweeps, restitution, integrate positions,
 * `SOLVER.positionIterations` position iterations, store impulses, prune.
 *
 * `factory/contracts/world.md` step 9 solves joints then contacts **per island**; there are no
 * joints in these tests, and for contacts alone a global sweep in `ContactArray` index order is
 * identical to a per-island sweep: islands share no dynamic body, and a static body shared
 * between two islands cannot carry coupling because its inverse mass and inverse inertia are
 * both zero, so every write to it is an exact no-op. The ordering *within* an island is
 * ascending contact index either way.
 */
import type { BodyDesc, Vec2 } from '../../../src/core/types'
import type { BodyStore } from '../../../src/core/bodies/store'
import { BodyFlag, createBodyStore, pushBody } from '../../../src/core/bodies/store'
import { resolveMaterial } from '../../../src/core/bodies/material'
import {
  clearForces, integratePositions, integrateVelocities,
} from '../../../src/core/bodies/integrate'
import type { AabbArrays } from '../../../src/core/broadphase/aabbs'
import { computeAabbs, createAabbArrays } from '../../../src/core/broadphase/aabbs'
import type { PairList } from '../../../src/core/broadphase/sap'
import { createPairList, findPairs } from '../../../src/core/broadphase/sap'
import type { Manifold } from '../../../src/core/collide/manifold'
import { createManifold } from '../../../src/core/collide/manifold'
import { collidePair } from '../../../src/core/collide/narrowphase'
import type { IslandSet } from '../../../src/core/islands/build'
import { buildIslands, createIslandSet } from '../../../src/core/islands/build'
import type { ContactArray } from '../../../src/core/solver/contacts'
import {
  applyRestitution, createContactArray, prepareContacts, solveContactPositions,
  solveContactVelocities, storeImpulses, warmStartContacts,
} from '../../../src/core/solver/contacts'
import type { WarmStartCache } from '../../../src/core/solver/warmstart'
import { createWarmStartCache, pruneWarmStartCache, warmStartKey } from '../../../src/core/solver/warmstart'
import { SOLVER } from '../../../src/core/solver/tuning'

export const H = 1 / 60
export const GRAVITY: Vec2 = { x: 0, y: -9.81 }
export const NO_GRAVITY: Vec2 = { x: 0, y: 0 }

export interface Rig {
  s: BodyStore
  aabbs: AabbArrays
  pairs: PairList
  manifolds: Manifold[]
  manifoldCount: number
  contacts: ContactArray
  cache: WarmStartCache
  islands: IslandSet
  gravity: Vec2
  uid: number
  /** Largest overlap the last position pass of the last `step` reported, in metres. */
  overlap: number
  /** Set false to run with a cold warm-start cache every sub-step. */
  warm: boolean
}

export function rig(gravity: Vec2 = GRAVITY): Rig {
  return {
    s: createBodyStore(32),
    aabbs: createAabbArrays(32),
    pairs: createPairList(128),
    manifolds: [],
    manifoldCount: 0,
    contacts: createContactArray(16),
    cache: createWarmStartCache(),
    islands: createIslandSet(32),
    gravity,
    uid: 0,
    overlap: 0,
    warm: true,
  }
}

export function body(r: Rig, desc: BodyDesc): number {
  const id = desc.id ?? `b${r.uid}`
  return pushBody(r.s, desc, id, r.uid++, resolveMaterial(desc, undefined))
}

/** A static ground plane as a wide, thick box, centred below the origin. */
export function ground(r: Rig, opts: Partial<BodyDesc> = {}): number {
  return body(r, {
    shape: { kind: 'box', width: 40, height: 1 },
    position: { x: 0, y: -0.5 },
    static: true,
    ...opts,
  })
}

const scratchA = new Int32Array(1024)
const scratchB = new Int32Array(1024)
const noJoints = new Int32Array(0)

/** Narrowphase over the pair list, dropping the pairs the solver must never see. */
function narrowphase(r: Rig): void {
  let n = 0
  for (let k = 0; k < r.pairs.count; k++) {
    const a = r.pairs.a[k], b = r.pairs.b[k]
    const bothStatic = (r.s.flags[a] & BodyFlag.Static) !== 0 && (r.s.flags[b] & BodyFlag.Static) !== 0
    const sensor = (r.s.flags[a] & BodyFlag.Sensor) !== 0 || (r.s.flags[b] & BodyFlag.Sensor) !== 0
    if (bothStatic || sensor) continue
    const asleep = (r.s.flags[a] & BodyFlag.Asleep) !== 0 && (r.s.flags[b] & BodyFlag.Asleep) !== 0
    if (asleep) continue
    while (r.manifolds.length <= n) r.manifolds.push(createManifold())
    if (collidePair(r.s, a, b, r.manifolds[n])) n++
  }
  r.manifoldCount = n
}

export function step(r: Rig, h = H): void {
  clearForces(r.s)
  integrateVelocities(r.s, r.gravity, h)
  computeAabbs(r.s, h, r.aabbs)
  findPairs(r.s, r.aabbs, r.pairs)
  narrowphase(r)

  if (!r.warm) r.cache.map.clear()

  prepareContacts(r.s, r.manifolds, r.manifoldCount, r.cache, r.contacts)

  for (let i = 0; i < r.contacts.count; i++) {
    scratchA[i] = r.contacts.items[i].a
    scratchB[i] = r.contacts.items[i].b
  }
  buildIslands(r.s, scratchA, scratchB, r.contacts.count, noJoints, noJoints, 0, r.islands)

  warmStartContacts(r.s, r.contacts)
  // ADR-013 §4: solve with the bias, relax without it, then apply restitution once.
  for (let i = 0; i < SOLVER.velocityIterations; i++) {
    solveContactVelocities(r.s, r.contacts, h, true)
  }
  for (let i = 0; i < SOLVER.relaxIterations; i++) {
    solveContactVelocities(r.s, r.contacts, h, false)
  }
  applyRestitution(r.s, r.contacts)
  integratePositions(r.s, h)
  r.overlap = 0
  for (let i = 0; i < SOLVER.positionIterations; i++) {
    r.overlap = solveContactPositions(r.s, r.contacts)
  }

  storeImpulses(r.s, r.contacts, r.cache)
  const live = new Set<number>()
  for (let i = 0; i < r.contacts.count; i++) {
    const c = r.contacts.items[i]
    for (let p = 0; p < c.count; p++) {
      live.add(warmStartKey(r.s.uid[c.a], r.s.uid[c.b], c.points[p].fid))
    }
  }
  pruneWarmStartCache(r.cache, live)
}

export function steps(r: Rig, n: number, h = H): void {
  for (let i = 0; i < n; i++) step(r, h)
}

/** Kinetic plus gravitational potential energy of one body, relative to `y = 0`. */
export function energyOf(r: Rig, i: number): number {
  const s = r.s
  if (s.invMass[i] === 0) return 0
  const m = s.mass[i], I = s.inertia[i]
  return 0.5 * m * (s.vx[i] * s.vx[i] + s.vy[i] * s.vy[i]) + 0.5 * I * s.w[i] * s.w[i]
    - m * r.gravity.y * s.cy[i]
}

/** Deepest overlap in metres over every live contact point, recomputed from the manifolds. */
export function deepestOverlap(r: Rig): number {
  let worst = 0
  for (let i = 0; i < r.manifoldCount; i++) {
    const m = r.manifolds[i]
    for (let p = 0; p < m.count; p++) if (-m.sep[p] > worst) worst = -m.sep[p]
  }
  return worst
}
