/**
 * Shared test scaffolding for the broadphase: store construction, the O(n^2) reference
 * implementation, and seeded random layouts (foundation PRNG only — never `Math.random`).
 */
import { BodyFlag, createBodyStore, pushBody, type BodyStore } from '../../../src/core/bodies/store'
import { resolveMaterial } from '../../../src/core/bodies/material'
import { aabbOverlap, type Aabb } from '../../../src/core/math/aabb'
import { createRng } from '../../../src/core/math/rng'
import type { AabbArrays } from '../../../src/core/broadphase/aabbs'
import type { PairList } from '../../../src/core/broadphase/sap'
import type { BodyDesc } from '../../../src/core/types'

export type Pair = [number, number]

/** Pushes descs in array order, so body index === array index === creation order (ADR-004). */
export function store(descs: BodyDesc[]): BodyStore {
  const s = createBodyStore(Math.max(1, descs.length))
  for (let i = 0; i < descs.length; i++) {
    pushBody(s, descs[i], descs[i].id ?? `b${i}`, i, resolveMaterial(descs[i], undefined))
  }
  return s
}

export function sleep(s: BodyStore, ...indices: number[]): BodyStore {
  for (const i of indices) s.flags[i] |= BodyFlag.Asleep
  return s
}

export function box(ab: AabbArrays, i: number): Aabb {
  return { minX: ab.minX[i], minY: ab.minY[i], maxX: ab.maxX[i], maxY: ab.maxY[i] }
}

export function pairsOf(out: PairList): Pair[] {
  const r: Pair[] = []
  for (let k = 0; k < out.count; k++) r.push([out.a[k], out.b[k]])
  return r
}

/**
 * Brute-force O(n^2) reference. The nested loop visits `(i, j)` with `i < j` in ascending
 * `(i, j)` order, which is exactly the order the contract demands of `findPairs`, so comparing
 * the two arrays element-wise tests the set *and* the order in one assertion.
 */
export function brutePairs(s: BodyStore, ab: AabbArrays): Pair[] {
  const r: Pair[] = []
  for (let i = 0; i < s.count; i++) {
    for (let j = i + 1; j < s.count; j++) {
      const both = s.flags[i] & s.flags[j]
      if ((both & BodyFlag.Static) !== 0) continue
      if ((both & BodyFlag.Asleep) !== 0) continue
      if (!aabbOverlap(box(ab, i), box(ab, j))) continue
      r.push([i, j])
    }
  }
  return r
}

/**
 * The same sweep `sap.ts` runs, but emitting in `minX` order with the re-sort omitted. Used to
 * prove the re-sort is load-bearing rather than asserting a sorted list that was never unsorted.
 */
export function sweepOrderPairs(s: BodyStore, ab: AabbArrays): Pair[] {
  const idx = [...Array(s.count).keys()].sort((x, y) => (ab.minX[x] - ab.minX[y]) || (x - y))
  const r: Pair[] = []
  for (let k = 0; k < idx.length; k++) {
    const i = idx[k]
    for (let q = k + 1; q < idx.length; q++) {
      const j = idx[q]
      if (ab.minX[j] > ab.maxX[i]) break
      if (!aabbOverlap(box(ab, i), box(ab, j))) continue
      const both = s.flags[i] & s.flags[j]
      if ((both & BodyFlag.Static) !== 0) continue
      if ((both & BodyFlag.Asleep) !== 0) continue
      r.push(i < j ? [i, j] : [j, i])
    }
  }
  return r
}

/** A seeded mixed layout: circles and boxes, some static, some asleep, some sensors. */
export function randomLayout(seed: number, n: number): BodyStore {
  const rng = createRng(seed)
  const f = (lo: number, hi: number): number => lo + rng.nextFloat() * (hi - lo)
  const descs: BodyDesc[] = []
  const asleep: number[] = []
  for (let i = 0; i < n; i++) {
    const roll = rng.nextFloat()
    const isStatic = roll < 0.2
    const d: BodyDesc = {
      // The span is deliberately small relative to the shapes, so overlaps are common and the
      // sweep's X prune is actually exercised in both directions.
      shape: rng.nextFloat() < 0.5
        ? { kind: 'circle', radius: f(0.1, 0.6) }
        : { kind: 'box', width: f(0.2, 1.2), height: f(0.2, 1.2) },
      position: { x: f(-4, 4), y: f(-3, 3) },
      angle: f(-Math.PI, Math.PI),
      id: `b${i}`,
    }
    if (isStatic) d.static = true
    else d.velocity = { x: f(-8, 8), y: f(-8, 8) }
    if (rng.nextFloat() < 0.15) d.sensor = true
    if (!isStatic && rng.nextFloat() < 0.25) asleep.push(i)
    descs.push(d)
  }
  return sleep(store(descs), ...asleep)
}
