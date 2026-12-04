/**
 * The joint store: struct-of-arrays, index-addressed, order-preserving removal — the same
 * shape and the same rules as the body store (ADR-009), for the same reason: index order is
 * the deterministic solve order (ADR-004).
 *
 * The one thing that is genuinely subtle here is anchors. §2 gives joint anchors in **world
 * coordinates as of the moment the joint is created**, which is a creation-time instruction and
 * not persistent state. `pushJoint` converts them once, against the bodies' current transforms,
 * and from then on the store holds only body-local anchors:
 *
 *   worldAnchorA = (cx[a], cy[a]) + R(angle[a]) * (lax, lay)
 *
 * i.e. the local anchors are relative to the body's **centre of mass**, matching
 * `BodyStore.cx/cy`, not to the §2 `position` (which is the body origin). `b === -1` means the
 * world end, and then `(lbx, lby)` is not a local anchor at all — it is the fixed world point.
 *
 * Nothing here ever aliases a typed array across a `pushJoint`: growth replaces every column.
 */
import type { JointDesc, Vec2 } from '../types'
import type { BodyStore } from '../bodies/store'
import { indexOf } from '../bodies/store'
import { originOf } from '../bodies/state'
import { toLocal, toWorld } from '../math/rot'

export const JointKind = { Distance: 0, Revolute: 1 } as const

export const JointFlag = { HasLimits: 1, HasMotor: 2, Soft: 4 } as const

/**
 * `SceneJoint` from `factory/contracts/world.md`, restated structurally because
 * `src/core/world/scene-types.ts` is the DAG sink and does not exist yet. It is the same shape,
 * so `SceneJoint` and this alias are mutually assignable; the world task may replace this
 * declaration with a re-export of its own.
 */
type SceneExtras = { id?: string; localA?: Vec2; localB?: Vec2; refAngle?: number }
export type JointSceneDesc = JointDesc & SceneExtras
type DistanceSceneDesc = Extract<JointDesc, { kind: 'distance' }> & SceneExtras
type RevoluteSceneDesc = Extract<JointDesc, { kind: 'revolute' }> & SceneExtras

export interface JointStore {
  count: number
  capacity: number
  kind: Int32Array
  a: Int32Array; b: Int32Array           // body indices; b = -1 means the world anchor
  id: string[]                            // §2 handle id
  lax: Float64Array; lay: Float64Array   // anchor in A's local frame (relative to A's centroid)
  lbx: Float64Array; lby: Float64Array   // anchor in B's local frame, or the world point if b=-1
  length: Float64Array                   // distance joints: rest length
  stiffness: Float64Array                // Hz; 0 means rigid
  damping: Float64Array                  // ratio; 1 is critical
  refAngle: Float64Array                 // revolute: angleA - angleB at creation
  motorSpeed: Float64Array               // revolute: rad/s of A relative to B, CCW positive
  maxMotorTorque: Float64Array           // N*m; 0 means the motor is off
  lowerLimit: Float64Array; upperLimit: Float64Array
  flags: Uint8Array                      // JointFlag
  // accumulated impulses, warm-started across sub-steps
  jAxial: Float64Array                   // distance: along the axis. revolute: point x
  jPointY: Float64Array                  // revolute: point y
  jMotor: Float64Array
  jLower: Float64Array; jUpper: Float64Array

  // --- prepare-time scratch, written by `prepareJoints`, never serialised ---------------
  rax: Float64Array; ray: Float64Array   // world lever arm A.anchor - A.com, captured at prepare
  rbx: Float64Array; rby: Float64Array
  ux: Float64Array; uy: Float64Array     // distance: unit axis A->B. Persists across sub-steps
                                         // so a zero-length joint never normalises (0,0).
  axialMass: Float64Array                // distance: eff. mass along the axis.
                                         // revolute: 1 / (invIA + invIB), the angular eff. mass
  bias: Float64Array                     // distance: length error at prepare time (metres).
                                         // revolute: relative angle at prepare time (radians)
  k11: Float64Array; k12: Float64Array; k22: Float64Array   // revolute: inverse point mass matrix
  softMass: Float64Array                 // soft: massScale
  softImpulse: Float64Array              // soft: impulseScale
  softBias: Float64Array                 // soft: biasRate
}

/** Every `Float64Array` column, in one list, so growth and removal cannot miss one. */
const F64_KEYS = [
  'lax', 'lay', 'lbx', 'lby', 'length', 'stiffness', 'damping', 'refAngle',
  'motorSpeed', 'maxMotorTorque', 'lowerLimit', 'upperLimit',
  'jAxial', 'jPointY', 'jMotor', 'jLower', 'jUpper',
  'rax', 'ray', 'rbx', 'rby', 'ux', 'uy', 'axialMass', 'bias',
  'k11', 'k12', 'k22', 'softMass', 'softImpulse', 'softBias',
] as const

export function createJointStore(capacity = 64): JointStore {
  const cap = Math.max(1, Math.floor(capacity))
  const f = (): Float64Array => new Float64Array(cap)
  return {
    count: 0,
    capacity: cap,
    kind: new Int32Array(cap),
    a: new Int32Array(cap), b: new Int32Array(cap),
    id: [],
    lax: f(), lay: f(), lbx: f(), lby: f(),
    length: f(), stiffness: f(), damping: f(), refAngle: f(),
    motorSpeed: f(), maxMotorTorque: f(), lowerLimit: f(), upperLimit: f(),
    flags: new Uint8Array(cap),
    jAxial: f(), jPointY: f(), jMotor: f(), jLower: f(), jUpper: f(),
    rax: f(), ray: f(), rbx: f(), rby: f(), ux: f(), uy: f(),
    axialMass: f(), bias: f(), k11: f(), k12: f(), k22: f(),
    softMass: f(), softImpulse: f(), softBias: f(),
  }
}

/** Grows by doubling. Replaces every typed array, which is why no module may cache one. */
function ensureCapacity(js: JointStore, need: number): void {
  if (need <= js.capacity) return
  let cap = js.capacity
  while (cap < need) cap *= 2
  const kind = new Int32Array(cap); kind.set(js.kind); js.kind = kind
  const a = new Int32Array(cap); a.set(js.a); js.a = a
  const b = new Int32Array(cap); b.set(js.b); js.b = b
  for (const k of F64_KEYS) {
    const next = new Float64Array(cap)
    next.set(js[k])
    js[k] = next
  }
  const flags = new Uint8Array(cap); flags.set(js.flags); js.flags = flags
  js.capacity = cap
}

/** A finite number, or the fallback. Scene JSON is untrusted and must never throw (§7.3). */
const num = (v: number | undefined, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback

/** The body index for a §2 `a`/`b` field. `null` is the world; an unknown id is a RangeError. */
function resolveBody(s: BodyStore, name: string | null, which: string): number {
  if (name === null || name === undefined) return -1
  const i = indexOf(s, name)
  if (i < 0) throw new RangeError(`pushJoint: body "${name}" (${which}) is not in the world`)
  return i
}

/** `world - c` expressed in the body's local frame: the anchor relative to the centre of mass. */
function localAnchor(s: BodyStore, i: number, world: Vec2): Vec2 {
  const l = toLocal(world, originOf(s, i), s.angle[i])
  return { x: l.x - s.localCx[i], y: l.y - s.localCy[i] }
}

/** The world point a stored local anchor currently denotes. The inverse of `localAnchor`. */
export function worldAnchorA(js: JointStore, s: BodyStore, k: number): Vec2 {
  const i = js.a[k]
  return toWorld({ x: js.lax[k], y: js.lay[k] }, { x: s.cx[i], y: s.cy[i] }, s.angle[i])
}

/** The B-end world point. For `b === -1` the stored pair *is* the world point. */
export function worldAnchorB(js: JointStore, s: BodyStore, k: number): Vec2 {
  const i = js.b[k]
  if (i < 0) return { x: js.lbx[k], y: js.lby[k] }
  return toWorld({ x: js.lbx[k], y: js.lby[k] }, { x: s.cx[i], y: s.cy[i] }, s.angle[i])
}

/**
 * Appends a joint, converting the §2 world-space anchors to local anchors against the bodies'
 * **current** transforms. Returns the new index. Throws `RangeError` if a named body is absent.
 *
 * Defaults, per `factory/contracts/joints.md`: an omitted anchor is the body's current origin;
 * for `b: null` an omitted `anchorB` is A's world anchor (so `length` comes out 0 unless it is
 * given); an omitted `length` is the current distance between the two world anchors, which is
 * what puts a pendulum at rest length on step 0.
 */
export function pushJoint(js: JointStore, s: BodyStore, desc: JointDesc, id: string): number {
  ensureCapacity(js, js.count + 1)
  const k = js.count
  const ia = resolveBody(s, desc.a, 'a')
  const ib = resolveBody(s, desc.b, 'b')

  js.count = k + 1
  js.a[k] = ia
  js.b[k] = ib
  js.id[k] = id
  js.jAxial[k] = 0
  js.jPointY[k] = 0
  js.jMotor[k] = 0
  js.jLower[k] = 0
  js.jUpper[k] = 0
  js.ux[k] = 0
  js.uy[k] = 1

  const originA = originOf(s, ia)

  if (desc.kind === 'revolute') {
    // One world anchor, shared: the hinge point. Both ends store it in their own frame.
    const anchor = desc.anchor ?? originA
    const la = localAnchor(s, ia, anchor)
    js.kind[k] = JointKind.Revolute
    js.lax[k] = la.x
    js.lay[k] = la.y
    if (ib < 0) {
      js.lbx[k] = anchor.x
      js.lby[k] = anchor.y
    } else {
      const lb = localAnchor(s, ib, anchor)
      js.lbx[k] = lb.x
      js.lby[k] = lb.y
    }
    js.length[k] = 0
    js.stiffness[k] = 0
    js.damping[k] = 0
    // The world end has angle 0, so a joint to the world measures A's rotation since creation.
    js.refAngle[k] = s.angle[ia] - (ib < 0 ? 0 : s.angle[ib])
    js.motorSpeed[k] = num(desc.motorSpeed, 0)
    js.maxMotorTorque[k] = Math.max(0, num(desc.maxMotorTorque, 0))

    let flags = 0
    if (js.maxMotorTorque[k] > 0) flags |= JointFlag.HasMotor
    const lim = desc.limits
    if (Array.isArray(lim) && Number.isFinite(lim[0]) && Number.isFinite(lim[1])) {
      js.lowerLimit[k] = Math.min(lim[0], lim[1])
      js.upperLimit[k] = Math.max(lim[0], lim[1])
      flags |= JointFlag.HasLimits
    } else {
      js.lowerLimit[k] = 0
      js.upperLimit[k] = 0
    }
    js.flags[k] = flags
    return k
  }

  // --- distance -----------------------------------------------------------------------
  const anchorA = desc.anchorA ?? originA
  const la = localAnchor(s, ia, anchorA)
  js.kind[k] = JointKind.Distance
  js.lax[k] = la.x
  js.lay[k] = la.y

  let anchorB: Vec2
  if (ib < 0) {
    anchorB = desc.anchorB ?? anchorA
    js.lbx[k] = anchorB.x
    js.lby[k] = anchorB.y
  } else {
    anchorB = desc.anchorB ?? originOf(s, ib)
    const lb = localAnchor(s, ib, anchorB)
    js.lbx[k] = lb.x
    js.lby[k] = lb.y
  }

  const dx = anchorB.x - anchorA.x, dy = anchorB.y - anchorA.y
  const rest = num(desc.length, Math.sqrt(dx * dx + dy * dy))
  js.length[k] = Math.max(0, rest)

  // `stiffness` omitted (or zero, or junk) means **rigid** — a different code path in
  // `solve.ts`, not a soft joint with a large constant.
  const stiffness = Math.max(0, num(desc.stiffness, 0))
  js.stiffness[k] = stiffness
  js.damping[k] = Math.max(0, num(desc.damping, 0))
  js.refAngle[k] = 0
  js.motorSpeed[k] = 0
  js.maxMotorTorque[k] = 0
  js.lowerLimit[k] = 0
  js.upperLimit[k] = 0
  js.flags[k] = stiffness > 0 ? JointFlag.Soft : 0
  return k
}

/** Order-preserving removal: the tail shifts down by one. */
export function removeJointAt(js: JointStore, k: number): void {
  const n = js.count
  if (!Number.isInteger(k) || k < 0 || k >= n) {
    throw new RangeError(`removeJointAt: index ${k} out of range (count ${n})`)
  }
  js.kind.copyWithin(k, k + 1, n)
  js.a.copyWithin(k, k + 1, n)
  js.b.copyWithin(k, k + 1, n)
  for (const key of F64_KEYS) js[key].copyWithin(k, k + 1, n)
  js.flags.copyWithin(k, k + 1, n)
  js.id.splice(k, 1)
  js.count = n - 1

  // Clear the vacated tail slot so a stale impulse can never be read as live state.
  const last = n - 1
  js.kind[last] = 0
  js.a[last] = 0
  js.b[last] = 0
  for (const key of F64_KEYS) js[key][last] = 0
  js.flags[last] = 0
}

/**
 * Called by the world immediately after `removeBodyAt(s, removedIndex)`, in the same sub-step.
 *
 * §2 gives no semantics for a joint whose body is destroyed, so this module picks one: the
 * joint is **deleted**, silently (§2 has no `jointRemoved` event). The alternative — keeping it
 * and re-pointing the dangling end at the world — would weld a body to the point in space where
 * its partner happened to die, which is a stranger behaviour than the joint disappearing.
 * Deleting is also the only option that cannot leave a dangling index in the store.
 *
 * Iterates downwards so that the splices do not disturb indices not yet visited.
 */
export function remapBodyIndices(js: JointStore, removedIndex: number): void {
  for (let k = js.count - 1; k >= 0; k--) {
    if (js.a[k] === removedIndex || js.b[k] === removedIndex) {
      removeJointAt(js, k)
      continue
    }
    if (js.a[k] > removedIndex) js.a[k] -= 1
    if (js.b[k] > removedIndex) js.b[k] -= 1
  }
}

/**
 * The §3 projection. World anchors are recomputed from the **current** transforms — correct for
 * a human reading the file, lossy as a round-trip — so the extension fields `localA`, `localB`
 * and `refAngle` carry the exact stored state alongside them and `loadScene` prefers those.
 *
 * `localB` is the stored pair verbatim, so for `b: null` it is a **world point**, not a local
 * offset. That asymmetry is in the store and this is where it surfaces.
 */
export function jointToDesc(js: JointStore, s: BodyStore, k: number): JointSceneDesc {
  const ia = js.a[k], ib = js.b[k]
  const wa = worldAnchorA(js, s, k)
  const wb = worldAnchorB(js, s, k)
  const common = {
    a: s.id[ia],
    b: ib < 0 ? null : s.id[ib],
    id: js.id[k],
    localA: { x: js.lax[k], y: js.lay[k] },
    localB: { x: js.lbx[k], y: js.lby[k] },
  }

  if (js.kind[k] === JointKind.Revolute) {
    const out: RevoluteSceneDesc = {
      kind: 'revolute',
      ...common,
      anchor: wa,
      motorSpeed: js.motorSpeed[k],
      maxMotorTorque: js.maxMotorTorque[k],
      refAngle: js.refAngle[k],
    }
    if ((js.flags[k] & JointFlag.HasLimits) !== 0) out.limits = [js.lowerLimit[k], js.upperLimit[k]]
    return out
  }

  const out: DistanceSceneDesc = {
    kind: 'distance',
    ...common,
    anchorA: wa,
    anchorB: wb,
    length: js.length[k],
  }
  // A rigid joint must not re-emit `stiffness`: §2 says an omitted stiffness *is* rigidity.
  if ((js.flags[k] & JointFlag.Soft) !== 0) {
    out.stiffness = js.stiffness[k]
    out.damping = js.damping[k]
  }
  return out
}
