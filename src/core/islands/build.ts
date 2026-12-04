/**
 * Island construction: union-find over dynamic bodies, rebuilt from scratch every sub-step
 * (ADR-007). An island is a maximal set of dynamic bodies connected by non-sensor contacts and
 * joints; the solver iterates islands in order, so the *numbering* is contract, not taste.
 *
 * Three mechanical rules this file is written around:
 *
 *  - **Statics are boundaries, never members.** A static body is `islandOf === -1` and appears in
 *    no island's `bodies` list, so ten boxes resting on one ground plane are ten islands rather
 *    than one that can never sleep (ADR-006/007).
 *  - **Union-by-lower-index.** Not union-by-rank: the root must be a function of the member set
 *    alone, never of traversal history. With the lower index always becoming the root, a set's
 *    root *is* its lowest member index — which is exactly the key the numbering rule wants, so
 *    a single ascending scan assigns ids in ascending-lowest-member order (ADR-004).
 *  - **No typed-array locals across a possible growth.** The `out` arrays are regrown in place,
 *    so every access is a fresh `out.<arr>[i]`.
 */
import type { BodyStore } from '../bodies/store'
import { BodyFlag } from '../bodies/flags'

export interface IslandSet {
  count: number
  bodyStart: Int32Array      // index into `bodies` for island k
  bodyCount: Int32Array
  bodies: Int32Array         // body indices, grouped by island, ascending within an island
  contactStart: Int32Array   // index into `contacts` for island k
  contactCount: Int32Array
  contacts: Int32Array       // indices into the ContactArray, ascending within an island
  jointStart: Int32Array
  jointCount: Int32Array
  joints: Int32Array         // indices into the JointStore, ascending within an island
  islandOf: Int32Array       // per body index: island id, or -1 for static bodies
}

export function createIslandSet(capacity = 256): IslandSet {
  const cap = Math.max(1, Math.floor(capacity))
  const a = (): Int32Array => new Int32Array(cap)
  return {
    count: 0,
    bodyStart: a(), bodyCount: a(), bodies: a(),
    contactStart: a(), contactCount: a(), contacts: a(),
    jointStart: a(), jointCount: a(), joints: a(),
    islandOf: a(),
  }
}

/**
 * Grows by doubling without copying: `buildIslands` writes every live slot of every array it
 * reads back, so the old contents are dead by construction.
 */
function grow(a: Int32Array, need: number): Int32Array {
  if (a.length >= need) return a
  let n = Math.max(1, a.length)
  while (n < need) n *= 2
  return new Int32Array(n)
}

/**
 * Union-find parent array, held module-level so that the per-sub-step rebuild allocates nothing
 * at steady state. It is fully reinitialised over `[0, s.count)` at the top of every
 * `buildIslands` and never read across calls, so `buildIslands` stays a pure function of its
 * arguments (the contract's requirement) despite the scratch buffer.
 */
let parent = new Int32Array(0)

function find(i: number): number {
  let r = i
  while (parent[r] !== r) r = parent[r]
  // Path compression. Does not affect the root, which is the set's minimum index either way.
  let j = i
  while (parent[j] !== r) { const next = parent[j]; parent[j] = r; j = next }
  return r
}

function union(a: number, b: number): void {
  const ra = find(a), rb = find(b)
  if (ra === rb) return
  if (ra < rb) parent[rb] = ra
  else parent[ra] = rb
}

/** A body that can be an island member: in range and not static. */
function joinable(s: BodyStore, i: number): boolean {
  return i >= 0 && i < s.count && (s.flags[i] & BodyFlag.Static) === 0
}

function isSensorEnd(s: BodyStore, i: number): boolean {
  return i >= 0 && i < s.count && (s.flags[i] & BodyFlag.Sensor) !== 0
}

/**
 * A sensor contact is neither an island edge nor a solved constraint, so it is dropped here
 * entirely rather than merging two islands that never push on each other. The pipeline is
 * expected to filter sensors out of the contact array already; this is the belt to that braces,
 * and it is cheap.
 */
function contactAdmitted(s: BodyStore, a: number, b: number): boolean {
  return !isSensorEnd(s, a) && !isSensorEnd(s, b)
}

/** The island a contact or joint belongs to: its dynamic endpoint's. -1 when it has none. */
function edgeIsland(s: BodyStore, islandOf: Int32Array, a: number, b: number): number {
  if (joinable(s, a)) return islandOf[a]
  if (joinable(s, b)) return islandOf[b]
  return -1
}

/** contactA/contactB are the body indices of each live contact, in ContactArray order.
 *  jointA/jointB likewise, with -1 for a world anchor. Static bodies are never unioned. */
export function buildIslands(s: BodyStore,
                             contactA: Int32Array, contactB: Int32Array, contactCount: number,
                             jointA: Int32Array, jointB: Int32Array, jointCount: number,
                             out: IslandSet): void {
  const n = s.count

  if (parent.length < n) parent = new Int32Array(Math.max(n, 16))
  for (let i = 0; i < n; i++) parent[i] = i

  // Edges, in the given array order. Order cannot change the partition, but union-by-lower-index
  // means it cannot change the roots either — the ordering requirement is met twice over.
  for (let c = 0; c < contactCount; c++) {
    const a = contactA[c], b = contactB[c]
    if (!joinable(s, a) || !joinable(s, b) || a === b) continue
    if (!contactAdmitted(s, a, b)) continue
    union(a, b)
  }
  for (let j = 0; j < jointCount; j++) {
    const a = jointA[j], b = jointB[j]
    if (!joinable(s, a) || !joinable(s, b) || a === b) continue
    union(a, b)
  }

  // Numbering: ascending lowest member body index. A set's root is its lowest member, so the
  // first time the scan meets a root it is also the first time it meets that island.
  out.islandOf = grow(out.islandOf, Math.max(n, 1))
  let count = 0
  for (let i = 0; i < n; i++) {
    if ((s.flags[i] & BodyFlag.Static) !== 0) { out.islandOf[i] = -1; continue }
    const r = find(i)
    out.islandOf[i] = r === i ? count++ : out.islandOf[r]
  }
  out.count = count

  const k = Math.max(count, 1)
  out.bodyStart = grow(out.bodyStart, k)
  out.bodyCount = grow(out.bodyCount, k)
  out.contactStart = grow(out.contactStart, k)
  out.contactCount = grow(out.contactCount, k)
  out.jointStart = grow(out.jointStart, k)
  out.jointCount = grow(out.jointCount, k)
  out.bodyCount.fill(0, 0, k)
  out.contactCount.fill(0, 0, k)
  out.jointCount.fill(0, 0, k)

  // Counting pass. The `*Count` arrays are then reused as write cursors and end the function
  // holding the true counts again, which is what keeps this allocation-free.
  for (let i = 0; i < n; i++) {
    const isl = out.islandOf[i]
    if (isl >= 0) out.bodyCount[isl]++
  }
  for (let c = 0; c < contactCount; c++) {
    const a = contactA[c], b = contactB[c]
    if (!contactAdmitted(s, a, b)) continue
    const isl = edgeIsland(s, out.islandOf, a, b)
    if (isl >= 0) out.contactCount[isl]++
  }
  for (let j = 0; j < jointCount; j++) {
    const isl = edgeIsland(s, out.islandOf, jointA[j], jointB[j])
    if (isl >= 0) out.jointCount[isl]++
  }

  let nb = 0, nc = 0, nj = 0
  for (let i = 0; i < count; i++) {
    out.bodyStart[i] = nb; nb += out.bodyCount[i]
    out.contactStart[i] = nc; nc += out.contactCount[i]
    out.jointStart[i] = nj; nj += out.jointCount[i]
  }
  out.bodies = grow(out.bodies, Math.max(nb, 1))
  out.contacts = grow(out.contacts, Math.max(nc, 1))
  out.joints = grow(out.joints, Math.max(nj, 1))
  out.bodyCount.fill(0, 0, k)
  out.contactCount.fill(0, 0, k)
  out.jointCount.fill(0, 0, k)

  // Fill pass. Each source is walked in ascending index order, so each island's slice comes out
  // ascending without a sort.
  for (let i = 0; i < n; i++) {
    const isl = out.islandOf[i]
    if (isl < 0) continue
    out.bodies[out.bodyStart[isl] + out.bodyCount[isl]++] = i
  }
  for (let c = 0; c < contactCount; c++) {
    const a = contactA[c], b = contactB[c]
    if (!contactAdmitted(s, a, b)) continue
    const isl = edgeIsland(s, out.islandOf, a, b)
    if (isl < 0) continue
    out.contacts[out.contactStart[isl] + out.contactCount[isl]++] = c
  }
  for (let j = 0; j < jointCount; j++) {
    const isl = edgeIsland(s, out.islandOf, jointA[j], jointB[j])
    if (isl < 0) continue
    out.joints[out.jointStart[isl] + out.jointCount[isl]++] = j
  }
}
