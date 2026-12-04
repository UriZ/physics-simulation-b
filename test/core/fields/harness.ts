/**
 * A body store, a field store and one `applyFields` call. There is no gravity, no solver and no
 * island here on purpose: these tests measure the field pass alone, so a failure cannot be
 * anyone else's.
 */
import type { BodyDesc, FieldDesc, Vec2 } from '../../../src/core/types'
import type { BodyStore } from '../../../src/core/bodies/store'
import { BodyFlag, createBodyStore, pushBody } from '../../../src/core/bodies/store'
import { resolveMaterial } from '../../../src/core/bodies/material'
import type { FieldStore } from '../../../src/core/fields/store'
import { createFieldStore, pushField } from '../../../src/core/fields/store'
import { applyFields } from '../../../src/core/fields/apply'

export const H = 1 / 60

export interface Rig {
  s: BodyStore
  fs: FieldStore
  uid: number
}

export function rig(): Rig {
  return { s: createBodyStore(16), fs: createFieldStore(), uid: 0 }
}

export function body(r: Rig, desc: BodyDesc): number {
  const id = desc.id ?? `b${r.uid}`
  return pushBody(r.s, desc, id, r.uid++, resolveMaterial(desc, undefined))
}

/** A unit-ish dynamic disc at `(x, y)`, with optional velocity and overrides. */
export function disc(r: Rig, x: number, y: number, extra: Partial<BodyDesc> = {}): number {
  return body(r, { shape: { kind: 'circle', radius: 0.5 }, position: { x, y }, ...extra })
}

export function field(r: Rig, desc: FieldDesc, id = `f${r.fs.count}`): number {
  return pushField(r.fs, desc, id)
}

export function apply(r: Rig, h = H): void {
  applyFields(r.fs, r.s, h)
}

/** Puts a body to sleep the way `updateSleep` does: flag set, velocities exactly zero. */
export function putToSleep(r: Rig, i: number): void {
  r.s.flags[i] |= BodyFlag.Asleep
  r.s.vx[i] = 0
  r.s.vy[i] = 0
  r.s.w[i] = 0
}

export interface Vel { vx: number; vy: number; w: number }

export function vel(r: Rig, i: number): Vel {
  return { vx: r.s.vx[i], vy: r.s.vy[i], w: r.s.w[i] }
}

/**
 * Does `desc` affect a dynamic body whose centre of mass is at `(x, y)`?
 *
 * The probe body starts with a non-zero linear and angular velocity so that all three field
 * kinds are detectable by the same test: `uniform` and `radial` add to the velocity, `drag`
 * scales it. Fresh rig per call, so no field's result can leak into the next.
 */
export function affects(desc: FieldDesc, x: number, y: number, h = H): boolean {
  const r = rig()
  const i = disc(r, x, y, { velocity: { x: 1, y: 1 }, angularVelocity: 1 })
  field(r, desc)
  apply(r, h)
  const v = vel(r, i)
  return !(v.vx === 1 && v.vy === 1 && v.w === 1)
}

export const V = (x: number, y: number): Vec2 => ({ x, y })
