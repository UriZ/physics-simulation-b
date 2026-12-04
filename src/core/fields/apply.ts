/**
 * One pass per sub-step, before the solver. This is the only module besides gravity
 * (`integrateVelocities`) that changes a body's velocity outside the solver.
 *
 * Three things here are contract, not preference:
 *
 *  - **Fields are accelerations, not forces.** `uniform.force` is a force per *unit mass* (§2),
 *    so it is applied as `vx += force.x * h` with no mass term. A heavy body and a light body
 *    therefore respond bit-identically, exactly as they do to gravity. Going through
 *    `mass * f * invMass` would be slower and, for a static body, `Infinity * 0 === NaN`.
 *    Nothing in this file reads `mass` or `inertia`.
 *  - **Static and sleeping bodies are skipped**, by flag bit and not by `invMass === 0`. Fields
 *    never wake a sleeper (ADR-006): a world-sized drag field would otherwise hold all 300
 *    bodies of `08-stress-300` awake forever, which is the exact failure sleeping exists to
 *    prevent. A *sensor* is affected normally — a sensor is excluded from contact response only.
 *  - **Iteration order is fixed**: field insertion order outer, body index inner. Float addition
 *    is not associative, so this order is part of the determinism contract.
 *
 * Each kind hoists its per-field scalars out of the body loop and skips the whole field if any
 * of them is non-finite, which is what makes "`applyFields` never produces a non-finite
 * velocity" true for an arbitrary desc rather than only for the two cases `fields.md` names.
 */
import type { BodyStore } from '../bodies/store'
import { BodyFlag } from '../bodies/flags'
import type { FieldStore } from './store'
import { regionContains } from './region'
import { FIELD } from './tuning'
import type { FieldDesc, Region } from '../types'

/** Bodies with either bit set are never touched by a field. */
const FROZEN = BodyFlag.Static | BodyFlag.Asleep

export function applyFields(fs: FieldStore, s: BodyStore, h: number): void {
  if (!Number.isFinite(h)) return
  for (let k = 0; k < fs.count; k++) {
    const d = fs.desc[k]
    switch (d.kind) {
      case 'uniform': applyUniform(d, s, h); break
      case 'radial':  applyRadial(d, s, h);  break
      case 'drag':    applyDrag(d, s, h);    break
    }
  }
}

type Uniform = Extract<FieldDesc, { kind: 'uniform' }>
type Radial = Extract<FieldDesc, { kind: 'radial' }>
type Drag = Extract<FieldDesc, { kind: 'drag' }>

function applyUniform(d: Uniform, s: BodyStore, h: number): void {
  const region: Region | undefined = d.region
  // The per-unit-mass velocity change, identical for every body in the region.
  const dvx = d.force.x * h
  const dvy = d.force.y * h
  if (!Number.isFinite(dvx) || !Number.isFinite(dvy)) return
  for (let i = 0; i < s.count; i++) {
    if ((s.flags[i] & FROZEN) !== 0) continue
    if (!regionContains(region, s.cx[i], s.cy[i])) continue
    s.vx[i] += dvx
    s.vy[i] += dvy
  }
}

function applyRadial(d: Radial, s: BodyStore, h: number): void {
  const region: Region | undefined = d.region
  const ccx = d.center.x, ccy = d.center.y
  const strength = d.strength
  if (!Number.isFinite(ccx) || !Number.isFinite(ccy) || !Number.isFinite(strength)) return
  const falloff = d.falloff ?? 'none'
  const minR = FIELD.minRadius

  for (let i = 0; i < s.count; i++) {
    if ((s.flags[i] & FROZEN) !== 0) continue
    if (!regionContains(region, s.cx[i], s.cy[i])) continue

    // Towards the centre, so a positive `strength` attracts (§2).
    const dx = ccx - s.cx[i]
    const dy = ccy - s.cy[i]
    const dist = Math.sqrt(dx * dx + dy * dy)
    // `r` is both the falloff distance and the normalising divisor. Inside `minRadius` it stops
    // being the true distance, which is exactly the point: at the centre `dx = dy = 0` so the
    // acceleration is a finite zero instead of `0/0`, and the magnitude stops growing.
    const r = dist > minR ? dist : minR
    const mag = falloff === 'none' ? strength
      : falloff === 'linear' ? strength / r
      : strength / (r * r)
    const a = (mag * h) / r
    s.vx[i] += a * dx
    s.vy[i] += a * dy
  }
}

function applyDrag(d: Drag, s: BodyStore, h: number): void {
  const region: Region | undefined = d.region
  // `x > 0 ? x : 0` and not `Math.max(x, 0)`: it clamps a negative rate to zero (a negative
  // drag would be an accelerator) *and* maps a NaN rate to zero, where `Math.max` returns NaN.
  const linear = d.linear > 0 ? d.linear : 0
  const angular = (d.angular ?? 0) > 0 ? (d.angular as number) : 0
  const maxF = FIELD.maxDragFactor
  // Multiplicative, so drag can only shrink a velocity. The clamp is what stops a large
  // `linear * h` from making the factor negative, i.e. from reversing the velocity and
  // injecting energy; at the clamp the factor is exactly 0 and the velocity reaches rest.
  const lf = 1 - Math.min(linear * h, maxF)
  const af = 1 - Math.min(angular * h, maxF)
  if (lf === 1 && af === 1) return

  for (let i = 0; i < s.count; i++) {
    if ((s.flags[i] & FROZEN) !== 0) continue
    if (!regionContains(region, s.cx[i], s.cy[i])) continue
    // `v * 0` is `-0` for a negative `v`, and `-0` survives into oracles that compare with
    // `Object.is` and does not survive a JSON round-trip. Write a true `+0` at full drag.
    s.vx[i] = lf === 0 ? 0 : s.vx[i] * lf
    s.vy[i] = lf === 0 ? 0 : s.vy[i] * lf
    s.w[i] = af === 0 ? 0 : s.w[i] * af
  }
}
