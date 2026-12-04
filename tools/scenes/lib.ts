/**
 * Shared scaffolding for the eight §6 scene generators.
 *
 * Why generators at all: `02-stack` has ten boxes whose centres are a function of the box height,
 * `03-ramp-friction` places three boxes on three rotated ramps with the surface offset derived
 * from the ramp angle, and `08-stress-300` has three hundred bodies. Hand-editing any of those
 * means the geometric relationship that makes the scene *mean* something — "exactly touching",
 * "on the ramp surface", "`v = sqrt(strength / r)`" — survives only as a number nobody can check.
 * Here the relationship is the code and the JSON is its output.
 *
 * Two rules keep regeneration byte-identical: no clock and no `Math.random()` anywhere (scatter
 * comes from `lcg()`, seeded from a literal), and every emitted number goes through `q()` so a
 * float's 17th digit cannot differ between two runs of the same arithmetic on different hosts.
 */
import { writeFileSync } from 'node:fs'
import type { BodyDesc, Vec2 } from '../../src/core/types'
import type { Scene } from '../../src/core/world/scene-types'

/** Where the eight files go. §6 fixes the stems; the scene menu addresses them by stem. */
export const OUT_DIR = 'scenes'

/**
 * Quantise to 1e-6 m (1 µm) before emitting.
 *
 * Authored coordinates are *derived* (a ramp's height is `L*sin(theta) + t*cos(theta)`), so
 * without this the JSON carries 17 significant digits of trigonometry and a reader cannot see
 * that two bodies were meant to touch. 1e-6 is four orders of magnitude under
 * `COLLIDE.linearSlop` (0.005 m), so quantising an exactly-touching pair to a ±5e-7 gap or
 * overlap is physically inert — it is far below the slop the solver already ignores, and well
 * under the 0.02 m band where a gap would stop reaching the narrowphase at all (TRAPS, T012).
 */
export const q = (x: number): number => Math.round(x * 1e6) / 1e6

export const v2 = (x: number, y: number): Vec2 => ({ x: q(x), y: q(y) })

export const deg = (d: number): number => (d * Math.PI) / 180

/**
 * A 32-bit LCG (Numerical Recipes constants), used only at *generation* time to scatter
 * `08-stress-300`'s pour. Deliberately not the core's PRNG: the core's belongs to the step path
 * and importing it here would tie a tool's output to a runtime detail. Seeded from a literal, so
 * two runs of the generator emit the same bytes.
 */
export function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

/** `[-half, +half)`, from a `lcg()` stream. */
export const spread = (rand: () => number, half: number): number => (rand() * 2 - 1) * half

export interface BoxOpts extends Partial<BodyDesc> { }

export function boxBody(id: string, x: number, y: number, w: number, h: number,
                        extra: BoxOpts = {}): BodyDesc {
  return { id, shape: { kind: 'box', width: q(w), height: q(h) }, position: v2(x, y), ...extra }
}

export function circleBody(id: string, x: number, y: number, r: number,
                           extra: BoxOpts = {}): BodyDesc {
  return { id, shape: { kind: 'circle', radius: q(r) }, position: v2(x, y), ...extra }
}

/**
 * Writes one scene.
 *
 * **No `state` block, ever.** `serialize()` emits one (ADR-011) and `loadScene` prefers it when
 * present; a hand-authored scene has none, and these eight files are the only thing in the repo
 * that exercises the derive-everything-from-descs path. `JSON.stringify(..., 2)` plus a trailing
 * newline is the whole format, so regeneration is a byte comparison.
 */
export function writeScene(stem: string, scene: Scene): void {
  if ('state' in scene) throw new Error(`${stem}: authored scenes must have no state block`)
  writeFileSync(`${OUT_DIR}/${stem}.json`, JSON.stringify(scene, null, 2) + '\n')
}
