import { describe, expect, it } from 'vitest'
import { buildIslands, createIslandSet } from '../../../src/core/islands/build'
import type { IslandSet } from '../../../src/core/islands/build'
import { BodyFlag, createBodyStore, pushBody } from '../../../src/core/bodies/store'
import type { BodyStore } from '../../../src/core/bodies/store'
import { resolveMaterial } from '../../../src/core/bodies/material'
import type { BodyDesc } from '../../../src/core/types'

const NONE = new Int32Array(0)

let uid = 0
const add = (s: BodyStore, d: BodyDesc): number =>
  pushBody(s, d, d.id ?? `b${uid}`, uid++, resolveMaterial(d, undefined))

const box = (id: string, x: number, y: number, extra: Partial<BodyDesc> = {}): BodyDesc =>
  ({ shape: { kind: 'box', width: 1, height: 1 }, position: { x, y }, id, ...extra })

/** Edge list helper: pairs flattened into the two parallel arrays the contract asks for. */
const edges = (pairs: [number, number][]): { a: Int32Array; b: Int32Array; n: number } => ({
  a: Int32Array.from(pairs.map(p => p[0])),
  b: Int32Array.from(pairs.map(p => p[1])),
  n: pairs.length,
})

const build = (s: BodyStore, contacts: [number, number][] = [], joints: [number, number][] = [],
               out: IslandSet = createIslandSet(4)): IslandSet => {
  const c = edges(contacts), j = edges(joints)
  buildIslands(s, c.a, c.b, c.n, j.a, j.b, j.n, out)
  return out
}

/** Island k's members, as a plain array. */
const members = (set: IslandSet, k: number): number[] =>
  Array.from(set.bodies.subarray(set.bodyStart[k], set.bodyStart[k] + set.bodyCount[k]))

const islandContacts = (set: IslandSet, k: number): number[] =>
  Array.from(set.contacts.subarray(set.contactStart[k], set.contactStart[k] + set.contactCount[k]))

const islandJoints = (set: IslandSet, k: number): number[] =>
  Array.from(set.joints.subarray(set.jointStart[k], set.jointStart[k] + set.jointCount[k]))

/** `ground` at index 0, then `n` stacked dynamic boxes. Returns their indices. */
const stack = (s: BodyStore, n: number, x: number): number[] => {
  const out: number[] = []
  for (let i = 0; i < n; i++) out.push(add(s, box(`s${x}_${i}`, x, 0.5 + i)))
  return out
}

/** Contacts for a stack resting on `ground`: ground–b0, b0–b1, b1–b2, … */
const stackContacts = (ground: number, ids: number[]): [number, number][] => {
  const cs: [number, number][] = [[ground, ids[0]]]
  for (let i = 1; i < ids.length; i++) cs.push([ids[i - 1], ids[i]])
  return cs
}

describe('buildIslands — partition', () => {
  it('puts every dynamic body in exactly one island and no static body in any', () => {
    const s = createBodyStore(8)
    const g = add(s, box('ground', 0, 0, { static: true }))
    const a = add(s, box('a', 0, 1))
    const b = add(s, box('b', 0, 2))
    const lone = add(s, box('lone', 10, 5))

    const set = build(s, [[g, a], [a, b], [g, lone]])

    expect(set.count).toBe(2)
    expect(set.islandOf[g]).toBe(-1)
    expect(members(set, 0)).toEqual([a, b])
    expect(members(set, 1)).toEqual([lone])

    const seen = new Set<number>()
    for (let k = 0; k < set.count; k++) for (const i of members(set, k)) {
      expect(seen.has(i)).toBe(false)
      seen.add(i)
    }
    expect(seen.has(g)).toBe(false)
    expect(seen.size).toBe(3)
  })

  it('does not merge two stacks that share static ground', () => {
    const s = createBodyStore(16)
    const g = add(s, box('ground', 0, 0, { static: true }))
    const left = stack(s, 3, -5)
    const right = stack(s, 3, 5)

    const set = build(s, [...stackContacts(g, left), ...stackContacts(g, right)])

    expect(set.count).toBe(2)
    expect(members(set, 0)).toEqual(left)
    expect(members(set, 1)).toEqual(right)
  })

  it('keeps a ten-box stack in one island, ascending', () => {
    const s = createBodyStore(16)
    const g = add(s, box('ground', 0, 0, { static: true }))
    const boxes = stack(s, 10, 0)

    const set = build(s, stackContacts(g, boxes))

    expect(set.count).toBe(1)
    expect(members(set, 0)).toEqual(boxes)
    expect(members(set, 0)).toEqual([...members(set, 0)].sort((p, q) => p - q))
  })

  it('reports ten unconnected boxes on one ground plane as ten islands', () => {
    const s = createBodyStore(16)
    const g = add(s, box('ground', 0, 0, { static: true }))
    const boxes: number[] = []
    for (let i = 0; i < 10; i++) boxes.push(add(s, box(`b${i}`, i * 3, 0.5)))

    const set = build(s, boxes.map(i => [g, i] as [number, number]))

    expect(set.count).toBe(10)
    for (let k = 0; k < 10; k++) expect(members(set, k)).toEqual([boxes[k]])
  })
})

describe('buildIslands — numbering and determinism', () => {
  it('numbers islands by ascending lowest member body index', () => {
    const s = createBodyStore(16)
    // 0,3 connected; 1,4 connected; 2,5 connected. Islands must come out 0:[0,3] 1:[1,4] 2:[2,5].
    for (let i = 0; i < 6; i++) add(s, box(`b${i}`, i, 0))
    const set = build(s, [[2, 5], [0, 3], [1, 4]])

    expect(set.count).toBe(3)
    expect(members(set, 0)).toEqual([0, 3])
    expect(members(set, 1)).toEqual([1, 4])
    expect(members(set, 2)).toEqual([2, 5])

    let prevLowest = -1
    for (let k = 0; k < set.count; k++) {
      const lowest = members(set, k)[0]
      expect(lowest).toBeGreaterThan(prevLowest)
      prevLowest = lowest
    }
  })

  // Named for the sequence, not the orientation: it permutes which pair comes first and never
  // which endpoint within a pair comes first. The three tests below cover that second axis.
  it('is independent of the sequence the edge pairs are supplied in', () => {
    const s = createBodyStore(16)
    for (let i = 0; i < 6; i++) add(s, box(`b${i}`, i, 0))
    const forward = build(s, [[0, 1], [1, 2], [3, 4], [4, 5]])
    const snapshot = [0, 1, 2].map(k => members(forward, k))

    const reverse = build(s, [[4, 5], [3, 4], [1, 2], [0, 1]], [], createIslandSet(4))
    expect(reverse.count).toBe(forward.count)
    expect([0, 1].map(k => members(reverse, k))).toEqual(snapshot.slice(0, 2))
  })

  // The orientation axis. Union-by-lower-index (ADR-007) makes the root a function of the member
  // set alone; the textbook first-root-wins `parent[rb] = ra` instead roots a set at whichever
  // endpoint the caller happened to write first. With every pair written high-index-first that
  // root lands above `i`, the ascending scan reads an `islandOf[r]` it has not written yet, and
  // the numbering is garbage. Every other test in these files writes pairs low-index-first, so
  // these three are the only thing standing between that mutation and a green suite.
  it('numbers by lowest member when contacts are supplied high-endpoint-first', () => {
    const s = createBodyStore(16)
    for (let i = 0; i < 6; i++) add(s, box(`hc${i}`, i, 0))
    const set = build(s, [[5, 2], [4, 1], [3, 0]])

    expect(set.count).toBe(3)
    expect(members(set, 0)).toEqual([0, 3])
    expect(members(set, 1)).toEqual([1, 4])
    expect(members(set, 2)).toEqual([2, 5])
    expect(Array.from(set.islandOf.subarray(0, 6))).toEqual([0, 1, 2, 0, 1, 2])
  })

  // A joint's A/B orientation is whichever the scene author wrote, so high-first is expected
  // input here rather than a hypothetical: the JointStore does not normalise it.
  it('numbers by lowest member when joints are supplied high-endpoint-first', () => {
    const s = createBodyStore(16)
    for (let i = 0; i < 4; i++) add(s, box(`hj${i}`, i, 0))
    const set = build(s, [], [[3, 0], [2, 1]])

    expect(set.count).toBe(2)
    expect(members(set, 0)).toEqual([0, 3])
    expect(members(set, 1)).toEqual([1, 2])
    expect(Array.from(set.islandOf.subarray(0, 4))).toEqual([0, 1, 1, 0])
  })

  it('keeps one island for a chain whose every edge descends', () => {
    const s = createBodyStore(16)
    for (let i = 0; i < 5; i++) add(s, box(`dc${i}`, i, 0))
    const set = build(s, [[4, 3], [3, 2], [2, 1], [1, 0]])

    expect(set.count).toBe(1)
    expect(members(set, 0)).toEqual([0, 1, 2, 3, 4])
    expect(Array.from(set.islandOf.subarray(0, 5))).toEqual([0, 0, 0, 0, 0])
  })

  it('produces bit-identical arrays across two runs of the same scene', () => {
    const makeWorld = (): BodyStore => {
      const s = createBodyStore(16)
      add(s, box('ground', 0, 0, { static: true }))
      stack(s, 4, 0)
      stack(s, 4, 9)
      return s
    }
    const contacts: [number, number][] = [
      [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8],
    ]
    const joints: [number, number][] = [[4, 8]]

    const one = build(makeWorld(), contacts, joints, createIslandSet(2))
    const two = build(makeWorld(), contacts, joints, createIslandSet(64))

    expect(one.count).toBe(two.count)
    const live = (set: IslandSet): number[][] => [
      Array.from(set.bodyStart.subarray(0, set.count)),
      Array.from(set.bodyCount.subarray(0, set.count)),
      Array.from(set.bodies.subarray(0, 8)),
      Array.from(set.contactStart.subarray(0, set.count)),
      Array.from(set.contactCount.subarray(0, set.count)),
      Array.from(set.contacts.subarray(0, contacts.length)),
      Array.from(set.jointStart.subarray(0, set.count)),
      Array.from(set.jointCount.subarray(0, set.count)),
      Array.from(set.joints.subarray(0, joints.length)),
      Array.from(set.islandOf.subarray(0, 9)),
    ]
    expect(live(one)).toEqual(live(two))
  })

  it('gives the same islands for a logically identical world built in a different order', () => {
    // World A adds stack P then stack Q; world B adds Q then P. The island *structure*, keyed by
    // body id, must be identical, and numbering must still follow lowest member index.
    const byId = (s: BodyStore, set: IslandSet): string[][] => {
      const out: string[][] = []
      for (let k = 0; k < set.count; k++) out.push(members(set, k).map(i => s.id[i]))
      return out
    }

    const worldA = createBodyStore(16)
    add(worldA, box('ground', 0, 0, { static: true }))
    const pA = [add(worldA, box('p0', 0, 1)), add(worldA, box('p1', 0, 2))]
    const qA = [add(worldA, box('q0', 9, 1)), add(worldA, box('q1', 9, 2))]
    const setA = build(worldA, [[0, pA[0]], [pA[0], pA[1]], [0, qA[0]], [qA[0], qA[1]]])

    const worldB = createBodyStore(16)
    add(worldB, box('ground', 0, 0, { static: true }))
    const qB = [add(worldB, box('q0', 9, 1)), add(worldB, box('q1', 9, 2))]
    const pB = [add(worldB, box('p0', 0, 1)), add(worldB, box('p1', 0, 2))]
    const setB = build(worldB, [[0, qB[0]], [qB[0], qB[1]], [0, pB[0]], [pB[0], pB[1]]],
                       [], createIslandSet(4))

    // Same partition into the same two groups of ids…
    const norm = (gs: string[][]): string[][] => gs.map(g => [...g].sort()).sort()
    expect(norm(byId(worldB, setB))).toEqual(norm(byId(worldA, setA)))
    // …and in each world, island 0 is the one holding the lowest-indexed dynamic body.
    expect(byId(worldA, setA)[0]).toEqual(['p0', 'p1'])
    expect(byId(worldB, setB)[0]).toEqual(['q0', 'q1'])
  })
})

describe('buildIslands — contacts and joints', () => {
  it('lists each contact exactly once, ascending, in its dynamic endpoint island', () => {
    const s = createBodyStore(16)
    const g = add(s, box('ground', 0, 0, { static: true }))
    const left = stack(s, 2, -5)      // 1, 2
    const right = stack(s, 2, 5)      // 3, 4
    const contacts: [number, number][] = [
      [g, left[0]], [g, right[0]], [left[0], left[1]], [right[0], right[1]],
    ]

    const set = build(s, contacts)

    expect(set.count).toBe(2)
    expect(islandContacts(set, 0)).toEqual([0, 2])
    expect(islandContacts(set, 1)).toEqual([1, 3])
    const all = [...islandContacts(set, 0), ...islandContacts(set, 1)].sort((p, q) => p - q)
    expect(all).toEqual([0, 1, 2, 3])
  })

  it('puts a world-anchored joint in its one dynamic body island', () => {
    const s = createBodyStore(8)
    const a = add(s, box('a', 0, 1))
    const b = add(s, box('b', 9, 1))

    const set = build(s, [], [[a, -1], [-1, b]])

    expect(set.count).toBe(2)
    expect(islandJoints(set, 0)).toEqual([0])
    expect(islandJoints(set, 1)).toEqual([1])
    expect(set.islandOf[a]).toBe(0)
    expect(set.islandOf[b]).toBe(1)
  })

  it('unions across a joint, so two bodies that never touch share an island', () => {
    const s = createBodyStore(8)
    const a = add(s, box('a', 0, 1))
    const b = add(s, box('b', 9, 1))

    const set = build(s, [], [[a, b]])

    expect(set.count).toBe(1)
    expect(members(set, 0)).toEqual([a, b])
    expect(islandJoints(set, 0)).toEqual([0])
  })

  it('ignores a contact or joint between two static bodies', () => {
    const s = createBodyStore(8)
    const g0 = add(s, box('g0', 0, 0, { static: true }))
    const g1 = add(s, box('g1', 1, 0, { static: true }))
    const d = add(s, box('d', 0, 1))

    const set = build(s, [[g0, g1], [g0, d]], [[g0, g1]])

    expect(set.count).toBe(1)
    expect(islandContacts(set, 0)).toEqual([1])
    expect(islandJoints(set, 0)).toEqual([])
  })

  it('does not merge two islands through a sensor contact', () => {
    const s = createBodyStore(8)
    const a = add(s, box('a', 0, 1))
    const trigger = add(s, box('trigger', 1, 1, { sensor: true }))
    const b = add(s, box('b', 2, 1))

    const set = build(s, [[a, trigger], [trigger, b]])

    expect(set.count).toBe(3)
    expect(members(set, 0)).toEqual([a])
    expect(members(set, 1)).toEqual([trigger])
    expect(members(set, 2)).toEqual([b])
    for (let k = 0; k < 3; k++) expect(islandContacts(set, k)).toEqual([])
  })
})

describe('createIslandSet / reuse', () => {
  it('grows to hold a world larger than its initial capacity', () => {
    const s = createBodyStore(128)
    const g = add(s, box('ground', 0, 0, { static: true }))
    const boxes: number[] = []
    for (let i = 0; i < 100; i++) boxes.push(add(s, box(`b${i}`, i * 3, 0.5)))

    const set = build(s, boxes.map(i => [g, i] as [number, number]), [], createIslandSet(1))

    expect(set.count).toBe(100)
    expect(set.bodies.length).toBeGreaterThanOrEqual(100)
    for (let k = 0; k < 100; k++) expect(members(set, k)).toEqual([boxes[k]])
  })

  it('does not leak stale islands when a reused set is rebuilt smaller', () => {
    const s = createBodyStore(16)
    for (let i = 0; i < 4; i++) add(s, box(`b${i}`, i * 3, 0.5))

    const set = build(s, [])
    expect(set.count).toBe(4)

    const joined = build(s, [[0, 1], [1, 2], [2, 3]], [], set)
    expect(joined.count).toBe(1)
    expect(members(joined, 0)).toEqual([0, 1, 2, 3])
    expect(joined.islandOf[3]).toBe(0)
  })

  it('handles an empty store and an empty edge list', () => {
    const s = createBodyStore(4)
    const set = build(s, [])
    expect(set.count).toBe(0)

    add(s, box('only', 0, 0, { static: true }))
    const set2 = build(s, [], [], set)
    expect(set2.count).toBe(0)
    expect(set2.islandOf[0]).toBe(-1)
  })

  it('ignores an edge naming an out-of-range body index', () => {
    const s = createBodyStore(4)
    const a = add(s, box('a', 0, 0))
    const set = build(s, [[a, 99]], [[99, a]])
    expect(set.count).toBe(1)
    expect(islandContacts(set, 0)).toEqual([0])
    expect(islandJoints(set, 0)).toEqual([0])
  })

  it('treats a self-edge as no edge and still lists it once', () => {
    const s = createBodyStore(4)
    const a = add(s, box('a', 0, 0))
    const b = add(s, box('b', 5, 0))
    const set = build(s, [[a, a]], [[b, b]])
    expect(set.count).toBe(2)
    expect(islandContacts(set, 0)).toEqual([0])
    expect(islandJoints(set, 1)).toEqual([0])
  })
})

describe('buildIslands — flags it must not care about', () => {
  it('keeps a sleeping body as an ordinary island member', () => {
    const s = createBodyStore(8)
    const a = add(s, box('a', 0, 1))
    const b = add(s, box('b', 0, 2))
    s.flags[a] |= BodyFlag.Asleep
    s.flags[b] |= BodyFlag.Asleep

    const set = build(s, [[a, b]])
    expect(set.count).toBe(1)
    expect(members(set, 0)).toEqual([a, b])
  })

  it('uses only the Static flag, not an infinite mass, to decide membership', () => {
    const s = createBodyStore(8)
    const a = add(s, box('a', 0, 1))
    const b = add(s, box('b', 0, 2))
    expect(Number.isFinite(s.mass[a])).toBe(true)
    const set = build(s, [[a, b]], [], createIslandSet(2))
    expect(set.islandOf[a]).toBe(0)
    expect(set.islandOf[b]).toBe(0)
  })
})

describe('buildIslands — NONE sentinel', () => {
  it('accepts zero-length typed arrays for both edge kinds', () => {
    const s = createBodyStore(4)
    add(s, box('a', 0, 0))
    const set = createIslandSet(2)
    buildIslands(s, NONE, NONE, 0, NONE, NONE, 0, set)
    expect(set.count).toBe(1)
    expect(members(set, 0)).toEqual([0])
  })
})
