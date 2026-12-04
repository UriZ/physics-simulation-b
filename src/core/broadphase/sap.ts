/**
 * Sort-and-sweep on X (ADR-005), rebuilt every sub-step.
 *
 * Sort body indices by `(minX, index)` — a total order even when two bodies share an exact
 * `minX` — sweep forward emitting pairs whose X *and* Y intervals overlap, then **re-sort the
 * emitted pairs ascending by `(a, b)`**. The sweep emits in `minX` order, which is not `(a, b)`
 * order, and the pair order *is* the engine's contact order (ADR-004): skipping the re-sort makes
 * the solve order depend on body positions, so two logically identical worlds diverge. The sort
 * is contract, not an optimisation.
 *
 * The scratch buffers below are reused across calls and fully rewritten on every call, so the
 * output stays a pure function of `(aabbs, flags)`: no information crosses a call boundary. They
 * exist to keep the step path allocation-free, which is why they are module state and not part of
 * `PairList` (the contract fixes that interface at three fields).
 */
import { BodyFlag, type BodyStore } from '../bodies/store'
import type { AabbArrays } from './aabbs'
import { BROAD } from './tuning'

export interface PairList {
  count: number
  a: Int32Array            // body index, a[k] < b[k]
  b: Int32Array
}

export function createPairList(capacity = 1024): PairList {
  const cap = Math.max(1, Math.floor(capacity))
  return { count: 0, a: new Int32Array(cap), b: new Int32Array(cap) }
}

// Scratch, grown by doubling and never shrunk. Reassigned on growth — hold no local alias.
let order = new Int32Array(0)      // body indices in sweep order / pair indices in (a,b) order
let merge = new Int32Array(0)      // merge-sort destination, swapped with `order`
let pairA = new Int32Array(0)      // pairs as emitted by the sweep, in minX order
let pairB = new Int32Array(0)

/**
 * Both sorts rewrite `order` to the identity before using it, so growth need not preserve
 * content — but it must never run while a sweep is reading `order`, which is why the sweep grows
 * the pair buffers only (`ensurePairScratch`) and `order` is sized before and between the sorts.
 */
function ensureOrder(need: number): void {
  if (need <= order.length) return
  let cap = order.length || 64
  while (cap < need) cap *= 2
  order = new Int32Array(cap)
  merge = new Int32Array(cap)
}

function ensurePairScratch(need: number): void {
  if (need <= pairA.length) return
  let cap = pairA.length || 64
  while (cap < need) cap *= 2
  const a = new Int32Array(cap); a.set(pairA); pairA = a
  const b = new Int32Array(cap); b.set(pairB); pairB = b
}

/** Grows a `PairList`'s columns by doubling, preserving what is already written. */
function ensurePairs(out: PairList, need: number): void {
  if (need <= out.a.length) return
  let cap = out.a.length || 64
  while (cap < need) cap *= 2
  const a = new Int32Array(cap); a.set(out.a); out.a = a
  const b = new Int32Array(cap); b.set(out.b); out.b = b
}

/**
 * Bottom-up merge sort of `order[0..n)` by `(minX[i], i)`. Explicit and comparator-free so the
 * tie-break is specified (`Array.prototype.sort` on objects is banned by the contract), and
 * allocation-free: the two buffers are swapped rather than copied.
 */
function sortByMinX(minX: Float64Array, n: number): void {
  for (let i = 0; i < n; i++) order[i] = i
  for (let width = 1; width < n; width *= 2) {
    for (let lo = 0; lo < n; lo += 2 * width) {
      const mid = Math.min(lo + width, n), hi = Math.min(lo + 2 * width, n)
      let p = lo, q = mid, o = lo
      while (p < mid && q < hi) {
        const x = order[p], y = order[q]
        const ax = minX[x], ay = minX[y]
        merge[o++] = (ax < ay || (ax === ay && x < y)) ? order[p++] : order[q++]
      }
      while (p < mid) merge[o++] = order[p++]
      while (q < hi) merge[o++] = order[q++]
    }
    const t = order; order = merge; merge = t
  }
}

/** The same sort, keyed on `(pairA[k], pairB[k])`. This is the re-sort the contract requires. */
function sortByPair(n: number): void {
  for (let i = 0; i < n; i++) order[i] = i
  for (let width = 1; width < n; width *= 2) {
    for (let lo = 0; lo < n; lo += 2 * width) {
      const mid = Math.min(lo + width, n), hi = Math.min(lo + 2 * width, n)
      let p = lo, q = mid, o = lo
      while (p < mid && q < hi) {
        const x = order[p], y = order[q]
        const ax = pairA[x], ay = pairA[y]
        merge[o++] = (ax < ay || (ax === ay && pairB[x] < pairB[y])) ? order[p++] : order[q++]
      }
      while (p < mid) merge[o++] = order[p++]
      while (q < hi) merge[o++] = order[q++]
    }
    const t = order; order = merge; merge = t
  }
}

export function findPairs(s: BodyStore, aabbs: AabbArrays, out: PairList): void {
  const n = s.count
  out.count = 0
  if (n < 2) return
  if (aabbs.capacity < n) {
    // A silent out-of-range read would produce NaN comparisons and therefore missing pairs,
    // which is a tunnelling bug with no symptom here. Fail loudly instead.
    throw new RangeError(`aabbs capacity ${aabbs.capacity} < body count ${n}: call computeAabbs first`)
  }
  if (aabbs.rows !== n) {
    // The capacity check above only fires when the arrays are too *small*, which the doubling
    // growth makes rare: with spare capacity, bodies added or removed since the last
    // `computeAabbs` leave rows that are either untouched (`[0,0,0,0]`, a point box at the
    // origin, pairing with whatever is near the origin) or belong to a body that has since
    // shifted index. Both silently lose real pairs, which is tunnelling with no symptom here,
    // so this fails as loudly as the capacity case (D012).
    throw new RangeError(`aabbs holds ${aabbs.rows} rows for ${n} bodies: call computeAabbs first`)
  }
  ensureOrder(n)
  const minX = aabbs.minX, maxX = aabbs.maxX, minY = aabbs.minY, maxY = aabbs.maxY
  sortByMinX(minX, n)

  const flags = s.flags
  let m = 0
  for (let k = 0; k < n && m < BROAD.maxPairs; k++) {
    const i = order[k]
    const maxXi = maxX[i], minYi = minY[i], maxYi = maxY[i]
    const fi = flags[i]
    for (let q = k + 1; q < n; q++) {
      const j = order[q]
      if (minX[j] > maxXi) break                              // sorted: nothing further overlaps
      if (minY[j] > maxYi || minYi > maxY[j]) continue         // touching counts as overlap
      const both = fi & flags[j]
      if ((both & BodyFlag.Static) !== 0) continue             // both static: nothing to solve
      if ((both & BodyFlag.Asleep) !== 0) continue             // both asleep: awake–asleep is kept
      if (m >= BROAD.maxPairs) break
      ensurePairScratch(m + 1)
      pairA[m] = i < j ? i : j
      pairB[m] = i < j ? j : i
      m++
    }
  }
  if (m === 0) return

  // The re-sort. Without it the list is in minX order and the simulation depends on positions.
  ensureOrder(m)
  sortByPair(m)
  ensurePairs(out, m)
  for (let k = 0; k < m; k++) {
    const p = order[k]
    out.a[k] = pairA[p]
    out.b[k] = pairB[p]
  }
  out.count = m
}
