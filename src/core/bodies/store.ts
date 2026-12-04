/**
 * The body store: struct-of-arrays, index-addressed, grown by doubling (ADR-009).
 *
 * Index order **is** creation order, in every world, including one produced by `loadScene`, and
 * that order is the deterministic iteration order the rest of the engine relies on (ADR-004).
 * `removeBodyAt` is therefore an order-preserving splice; swap-with-last is forbidden because it
 * would reorder `bodies()` and break the §3 round-trip.
 *
 * Two mechanical rules this file is written to enforce:
 *
 *  - **No typed-array locals.** `pushBody` can grow the store, which replaces every typed array.
 *    A local `const cx = s.cx` taken before the growth would then be written into a dead buffer.
 *    So nothing here ever aliases a typed array: `ensureCapacity` is the first statement of
 *    `pushBody` and every access afterwards is a fresh `s.<arr>[i]`. Callers inherit the same
 *    rule — never hold `store.cx` across an `addBody`.
 *  - **`mass` is for reporting, `invMass` is for the step path.** `mass` is `Infinity` for a
 *    static body, so a single `mass * x` in the step path is `Infinity * 0 === NaN`.
 */
import type { BodyDesc } from '../types'
import type { Shape } from '../shapes/shape'
import { makeShape } from '../shapes/shape'
import { massProps } from '../shapes/massprops'
import { BodyFlag } from './flags'
import type { ResolvedMaterial } from './material'
import { deriveMass, recomputeMass } from './material'
import { setOrigin } from './state'

export { BodyFlag } from './flags'

export interface BodyStore {
  count: number
  capacity: number
  uid: Int32Array                  // monotonic creation ordinal, never reused
  id: string[]                     // §2 body id, unique within the world
  cx: Float64Array; cy: Float64Array        // world position of the centre of mass
  angle: Float64Array
  vx: Float64Array; vy: Float64Array        // linear velocity of the centre of mass
  w: Float64Array                           // angular velocity, CCW positive
  fx: Float64Array; fy: Float64Array        // force accumulator, cleared every sub-step
  torque: Float64Array
  mass: Float64Array; inertia: Float64Array            // Infinity for static bodies
  invMass: Float64Array; invInertia: Float64Array      // 0 for static bodies
  localCx: Float64Array; localCy: Float64Array         // centroid in the body's local frame
  density: Float64Array; restitution: Float64Array; friction: Float64Array
  flags: Uint8Array
  sleepTimer: Float64Array         // seconds spent below the sleep thresholds
  shape: Shape[]
  desc: BodyDesc[]                 // the desc as supplied, for serialize fidelity
  tags: string[][]
  byId: Map<string, number>        // lookup only — never iterated
}

/** Every `Float64Array` attribute, in one list, so growth and removal cannot miss one. */
const F64_KEYS = [
  'cx', 'cy', 'angle', 'vx', 'vy', 'w', 'fx', 'fy', 'torque',
  'mass', 'inertia', 'invMass', 'invInertia', 'localCx', 'localCy',
  'density', 'restitution', 'friction', 'sleepTimer',
] as const

export function createBodyStore(capacity = 256): BodyStore {
  const cap = Math.max(1, Math.floor(capacity))
  const f = (): Float64Array => new Float64Array(cap)
  return {
    count: 0,
    capacity: cap,
    uid: new Int32Array(cap),
    id: [],
    cx: f(), cy: f(), angle: f(), vx: f(), vy: f(), w: f(), fx: f(), fy: f(), torque: f(),
    mass: f(), inertia: f(), invMass: f(), invInertia: f(), localCx: f(), localCy: f(),
    density: f(), restitution: f(), friction: f(),
    flags: new Uint8Array(cap),
    sleepTimer: f(),
    shape: [],
    desc: [],
    tags: [],
    byId: new Map(),
  }
}

/** Grows by doubling. Replaces every typed array, which is why no module may cache one. */
function ensureCapacity(s: BodyStore, need: number): void {
  if (need <= s.capacity) return
  let cap = s.capacity
  while (cap < need) cap *= 2
  const uid = new Int32Array(cap); uid.set(s.uid); s.uid = uid
  for (const k of F64_KEYS) {
    const next = new Float64Array(cap)
    next.set(s[k])
    s[k] = next
  }
  const flags = new Uint8Array(cap); flags.set(s.flags); s.flags = flags
  s.capacity = cap
}

/**
 * Appends a body. The new index is `count - 1`; `uid` must be supplied ascending by the caller
 * (the world allocates ids and uids — ADR-008), which is what keeps `uid[i] < uid[i+1]` true.
 */
export function pushBody(s: BodyStore, desc: BodyDesc, id: string, uid: number,
                         mat: ResolvedMaterial): number {
  ensureCapacity(s, s.count + 1)
  const i = s.count
  const shape = makeShape(desc.shape)
  const mp = massProps(desc.shape)
  // Pre-flight, before a single column is written. `makeShape` rejects a desc whose *area*
  // overflows, but mass overflow also depends on the density, and a finite area can still give
  // an infinite inertia — so the only place that can promise "a RangeError leaves the store
  // untouched" is here, ahead of the mutation. The row is still written by `recomputeMass`
  // below; this call exists purely so the throw happens early (D001).
  deriveMass(desc.shape, mat.density, desc.static === true, id)

  s.count = i + 1
  s.uid[i] = uid
  s.id[i] = id
  s.shape[i] = shape
  s.desc[i] = desc
  s.tags[i] = desc.tags ? desc.tags.slice() : []
  s.byId.set(id, i)

  s.localCx[i] = mp.cx
  s.localCy[i] = mp.cy
  s.angle[i] = desc.angle ?? 0
  // Authoritative state is the centre of mass; §2 `position` is the body origin. They differ
  // only for a polygon whose point list is not centred on its own centroid.
  setOrigin(s, i, desc.position)

  s.vx[i] = desc.velocity?.x ?? 0
  s.vy[i] = desc.velocity?.y ?? 0
  s.w[i] = desc.angularVelocity ?? 0
  s.fx[i] = 0
  s.fy[i] = 0
  s.torque[i] = 0
  s.sleepTimer[i] = 0

  s.density[i] = mat.density
  s.restitution[i] = mat.restitution
  s.friction[i] = mat.friction

  let flags = 0
  if (desc.static === true) flags |= BodyFlag.Static
  if (desc.sensor === true) flags |= BodyFlag.Sensor
  s.flags[i] = flags

  recomputeMass(s, i)
  return i
}

/**
 * Order-preserving removal: the tail shifts down by one and `byId` is rebuilt. Every index held
 * elsewhere (contacts, joints, islands, warm-start) is invalid afterwards and must be rebuilt or
 * remapped in the same sub-step.
 */
export function removeBodyAt(s: BodyStore, i: number): void {
  const n = s.count
  if (!Number.isInteger(i) || i < 0 || i >= n) {
    throw new RangeError(`removeBodyAt: index ${i} out of range (count ${n})`)
  }

  s.uid.copyWithin(i, i + 1, n)
  for (const k of F64_KEYS) s[k].copyWithin(i, i + 1, n)
  s.flags.copyWithin(i, i + 1, n)
  s.id.splice(i, 1)
  s.shape.splice(i, 1)
  s.desc.splice(i, 1)
  s.tags.splice(i, 1)
  s.count = n - 1

  // Clear the vacated tail slot so a stale value can never be read as live state.
  const last = n - 1
  s.uid[last] = 0
  for (const k of F64_KEYS) s[k][last] = 0
  s.flags[last] = 0

  s.byId.clear()
  for (let j = 0; j < s.count; j++) s.byId.set(s.id[j], j)
}

export function indexOf(s: BodyStore, id: string): number {
  const i = s.byId.get(id)
  return i === undefined ? -1 : i
}

export function isStatic(s: BodyStore, i: number): boolean {
  return (s.flags[i] & BodyFlag.Static) !== 0
}

export function isSensor(s: BodyStore, i: number): boolean {
  return (s.flags[i] & BodyFlag.Sensor) !== 0
}

export function isAsleep(s: BodyStore, i: number): boolean {
  return (s.flags[i] & BodyFlag.Asleep) !== 0
}
