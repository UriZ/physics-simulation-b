/**
 * mulberry32 — the only entropy source in the core (SPEC §1.4, ADR-004).
 *
 * Integer operations only (`Math.imul`, `>>>`, `^`), over a single `Uint32Array(1)`, so the
 * stream is bit-identical on every platform and engine. The state is one u32, which is what
 * makes `SceneState.rng` a single number in the §3 round-trip.
 */

export interface Rng {
  nextU32(): number
  nextFloat(): number
  state(): number
  setState(s: number): void
}

/** 2^32, the divisor that puts `nextFloat()` in [0, 1). */
const U32 = 4294967296

export function createRng(seed: number): Rng {
  const s = new Uint32Array(1)
  s[0] = seed >>> 0

  const nextU32 = (): number => {
    s[0] = (s[0] + 0x6d2b79f5) >>> 0
    let t = s[0]
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return (t ^ (t >>> 14)) >>> 0
  }

  return {
    nextU32,
    nextFloat: () => nextU32() / U32,
    state: () => s[0],
    setState: (v: number) => { s[0] = v >>> 0 },
  }
}
