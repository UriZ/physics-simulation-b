/**
 * The contact manifold: the whole output of the narrowphase.
 *
 * Fixed-size buffers, created once and refilled in place, because nothing in the narrowphase may
 * allocate on the hot path (`factory/contracts/collide.md`). `count` is the only thing that says
 * how much of a buffer is live; the tail is deliberately left stale rather than cleared, so a
 * reader that ignores `count` gets obviously wrong numbers instead of plausible zeroes.
 *
 * **`sep` is signed and negative when overlapping.** There is no second field anywhere in the
 * engine with the opposite sign: "penetration depth" means `-sep[k]` (ADR-010).
 */
export interface Manifold {
  a: number                 // body index of A; the caller guarantees a < b
  b: number
  nx: number; ny: number    // unit contact normal, pointing FROM A TOWARDS B
  count: number             // 0, 1 or 2
  px: Float64Array          // length 2: world contact points
  py: Float64Array
  sep: Float64Array         // length 2: signed separation along the normal
  fid: Int32Array           // length 2: feature id, for warm-start matching
}

export function createManifold(): Manifold {
  return {
    a: -1,
    b: -1,
    nx: 0, ny: 0,
    count: 0,
    px: new Float64Array(2),
    py: new Float64Array(2),
    sep: new Float64Array(2),
    fid: new Int32Array(2),
  }
}

/** Empties the manifold without releasing its buffers. */
export function resetManifold(m: Manifold): void {
  m.count = 0
}
