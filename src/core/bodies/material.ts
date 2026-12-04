/**
 * Material resolution and mass derivation.
 *
 * Resolution is **per field**, first match wins: the per-body override, then the named material's
 * field, then the §2 default. A body may therefore take `friction` from its material and
 * `restitution` from its own override.
 *
 * A missing material never throws and never logs — scene JSON is untrusted and §7.3 forbids
 * console noise. `missing` carries the unresolved name so the world can put it in
 * `diagnostics()`, and `desc.material` is left verbatim so `serialize()` round-trips the
 * author's intent.
 */
import type { BodyDesc, MaterialTable, ShapeDesc } from '../types'
import type { BodyStore } from './store'
import { massProps } from '../shapes/massprops'
import { BodyFlag } from './flags'

export interface ResolvedMaterial {
  density: number
  restitution: number
  friction: number
  missing: string | null
}

export interface DerivedMass {
  mass: number
  inertia: number
  invMass: number
  invInertia: number
}

/** §2 defaults. */
const DEFAULT_DENSITY = 1
const DEFAULT_RESTITUTION = 0.2
const DEFAULT_FRICTION = 0.3

/**
 * A candidate only counts as a match when it is a finite number in range. An out-of-range value
 * (a negative density from a hand-edited scene) falls through to the next source instead of
 * being stored, because a zero or negative mass turns into `Infinity`/`NaN` in the solver and
 * the symptom appears nowhere near the cause.
 */
const pick = (a: number | undefined, b: number | undefined, dflt: number,
               okay: (v: number) => boolean): number => {
  if (a !== undefined && Number.isFinite(a) && okay(a)) return a
  if (b !== undefined && Number.isFinite(b) && okay(b)) return b
  return dflt
}

const positive = (v: number): boolean => v > 0
const nonNegative = (v: number): boolean => v >= 0

export function resolveMaterial(desc: BodyDesc, table: MaterialTable | undefined): ResolvedMaterial {
  const name = desc.material
  // Direct key lookup only — never an iteration over the table (§1.4, ADR-004).
  const entry = name !== undefined && table !== undefined ? table[name] : undefined
  const missing = name !== undefined && entry === undefined ? name : null

  const restitution = pick(desc.restitution, entry?.restitution, DEFAULT_RESTITUTION, nonNegative)

  return {
    density: pick(desc.density, entry?.density, DEFAULT_DENSITY, positive),
    // §2 says restitution is 0..1; a scene asking for 1.4 gets 1 rather than an energy pump.
    restitution: restitution > 1 ? 1 : restitution,
    friction: pick(desc.friction, entry?.friction, DEFAULT_FRICTION, nonNegative),
    missing,
  }
}

/**
 * Mass, inertia and their inverses as a pure function of the three inputs that determine them,
 * so a caller can find out whether a desc is viable *before* it mutates anything. `pushBody`
 * needs exactly that: its `RangeError` has to leave the store untouched (D001), and the throw
 * cannot be predicted from the shape alone because `mass = density * area`.
 *
 * `static: true` wins over any density: `Infinity` mass and `0` inverse mass.
 *
 * Every density reaching here must come from `resolveMaterial`, including after a `setMaterial`
 * rule action. A density that is not finite and positive is a caller bug, not untrusted input,
 * so it throws rather than silently producing a `NaN` body. `id` is only ever used to name the
 * body in that message.
 */
export function deriveMass(shape: ShapeDesc, density: number, isStatic: boolean,
                           id: string): DerivedMass {
  if (isStatic) return { mass: Infinity, inertia: Infinity, invMass: 0, invInertia: 0 }

  const mp = massProps(shape)
  const mass = density * mp.area
  const inertia = density * mp.unitInertia
  if (!(mass > 0) || !Number.isFinite(mass) || !(inertia > 0) || !Number.isFinite(inertia)) {
    throw new RangeError(
      `body "${id}": density ${density} and area ${mp.area} give mass ${mass}, inertia ${inertia}`)
  }

  return { mass, inertia, invMass: 1 / mass, invInertia: 1 / inertia }
}

/** Mass, inertia and their inverses from the shape, the stored density and the static flag. */
export function recomputeMass(s: BodyStore, i: number): void {
  const d = deriveMass(s.desc[i].shape, s.density[i], (s.flags[i] & BodyFlag.Static) !== 0, s.id[i])
  s.mass[i] = d.mass
  s.inertia[i] = d.inertia
  s.invMass[i] = d.invMass
  s.invInertia[i] = d.invInertia
}
