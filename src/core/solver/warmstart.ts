/**
 * The warm-start cache: last sub-step's accumulated contact impulses, keyed so that a contact
 * which persists across steps finds its own history.
 *
 * Three things here are contract rather than taste:
 *
 *  - **The key is built from body uids, never body indices.** `removeBodyAt` is an
 *    order-preserving splice (ADR-009), so every index at or above the removed one shifts down;
 *    a cache keyed by index would silently hand body *i*'s accumulated impulses to its successor
 *    after any removal. Uids are monotonic and never reused, so a uid-keyed cache needs no
 *    remapping at all.
 *  - **`key = ua * 2**32 + ub * 2**13 + fid` is exact as a double.** `ub * 2**13 + fid < 2**32`
 *    because `ub < 2**19` and `fid < 2**13`, so the three fields do not overlap and the key is
 *    injective; the maximum is below `2**52`, so no mantissa bit is lost and no string
 *    concatenation or hashing is needed. The bounds are asserted at insert, not assumed.
 *  - **The map is looked up by key and never iterated inside the solve.** Iteration order of a
 *    `Map` is insertion order, which would leak the history of the scene into the result
 *    (ADR-004). `pruneWarmStartCache` does iterate, which is safe because deletion by membership
 *    produces the same surviving set in any order, and `exportWarmStart` iterates and then sorts.
 */

export interface WarmStartEntry {
  ua: number; ub: number; fid: number
  jn: number; jt: number
}

export interface WarmStartCache {
  map: Map<number, WarmStartEntry>
}

/** `uid` is an `Int32Array` ordinal; the key arithmetic is exact only below these bounds. */
const MAX_UID = 2 ** 19
const MAX_FID = 2 ** 13
const UID_A_SCALE = 2 ** 32
const UID_B_SCALE = 2 ** 13

export function createWarmStartCache(): WarmStartCache {
  return { map: new Map() }
}

/**
 * The cache key for a contact between the bodies with uids `ua` and `ub` at feature `fid`.
 * Throws rather than wrapping: a silently truncated key aliases two different contacts onto one
 * accumulator, which looks like a solver bug and is not one.
 */
export function warmStartKey(ua: number, ub: number, fid: number): number {
  if (!Number.isInteger(ua) || ua < 0 || ua >= MAX_UID) {
    throw new RangeError(`warmStartKey: uid A ${ua} outside [0, ${MAX_UID})`)
  }
  if (!Number.isInteger(ub) || ub < 0 || ub >= MAX_UID) {
    throw new RangeError(`warmStartKey: uid B ${ub} outside [0, ${MAX_UID})`)
  }
  if (!Number.isInteger(fid) || fid < 0 || fid >= MAX_FID) {
    throw new RangeError(`warmStartKey: fid ${fid} outside [0, ${MAX_FID})`)
  }
  return ua * UID_A_SCALE + ub * UID_B_SCALE + fid
}

/** Drops every entry whose key is not in `liveKeys`, so a contact that ended stops being warm. */
export function pruneWarmStartCache(cache: WarmStartCache, liveKeys: Set<number>): void {
  for (const key of cache.map.keys()) {
    if (!liveKeys.has(key)) cache.map.delete(key)
  }
}

/**
 * The serialisable form, ascending by `(ua, ub, fid)`. The sort is what makes `serialize()`
 * byte-identical for two equal worlds that reached the same state through different insertion
 * histories (ADR-004); keys are unique, so the comparator is a total order and sort stability
 * is irrelevant.
 */
export function exportWarmStart(cache: WarmStartCache): WarmStartEntry[] {
  const out: WarmStartEntry[] = []
  for (const e of cache.map.values()) out.push({ ua: e.ua, ub: e.ub, fid: e.fid, jn: e.jn, jt: e.jt })
  out.sort((p, q) => (p.ua - q.ua) || (p.ub - q.ub) || (p.fid - q.fid))
  return out
}

/** Replaces the cache contents. Entries are copied, so the caller keeps no handle into it. */
export function importWarmStart(cache: WarmStartCache, entries: WarmStartEntry[]): void {
  cache.map.clear()
  for (const e of entries) {
    const key = warmStartKey(e.ua, e.ub, e.fid)
    cache.map.set(key, { ua: e.ua, ub: e.ub, fid: e.fid, jn: e.jn, jt: e.jt })
  }
}
