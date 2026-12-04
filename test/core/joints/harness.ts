/**
 * The ADR-002 sub-step pipeline, reduced to the parts a joint touches: integrate velocities,
 * prepare, warm start, 8 velocity iterations, integrate positions, 3 position iterations.
 *
 * There is no contact solver and no island here on purpose — these tests measure the joint
 * equations alone, so a failure cannot be anyone else's.
 */
import type { BodyDesc, JointDesc, Vec2 } from '../../../src/core/types'
import type { BodyStore } from '../../../src/core/bodies/store'
import { createBodyStore, pushBody } from '../../../src/core/bodies/store'
import { resolveMaterial } from '../../../src/core/bodies/material'
import { clearForces, integratePositions, integrateVelocities } from '../../../src/core/bodies/integrate'
import type { JointStore } from '../../../src/core/joints/store'
import { createJointStore, pushJoint, worldAnchorA, worldAnchorB } from '../../../src/core/joints/store'
import {
  prepareJoints, solveJointPositions, solveJointVelocities, warmStartJoints,
} from '../../../src/core/joints/solve'
import { SOLVER } from '../../../src/core/solver/tuning'

export const H = 1 / 60
export const GRAVITY: Vec2 = { x: 0, y: -9.81 }
export const NO_GRAVITY: Vec2 = { x: 0, y: 0 }
export const VELOCITY_ITERATIONS = 8
export const POSITION_ITERATIONS = 3

/** The one solver slop (ADR-002), re-exported for the joint tests that assert against it. */
export const LINEAR_SLOP = SOLVER.linearSlop

export interface Rig {
  s: BodyStore
  js: JointStore
  list: Int32Array
  gravity: Vec2
  uid: number
}

export function rig(gravity: Vec2 = GRAVITY): Rig {
  return { s: createBodyStore(16), js: createJointStore(8), list: new Int32Array(0), gravity, uid: 0 }
}

export function body(r: Rig, desc: BodyDesc): number {
  const id = desc.id ?? `b${r.uid}`
  return pushBody(r.s, desc, id, r.uid++, resolveMaterial(desc, undefined))
}

export function joint(r: Rig, desc: JointDesc, id = `j${r.js.count}`): number {
  const k = pushJoint(r.js, r.s, desc, id)
  // The island's joint list: ascending store index, which is the required solve order.
  r.list = new Int32Array(r.js.count)
  for (let i = 0; i < r.js.count; i++) r.list[i] = i
  return k
}

export function step(r: Rig, h = H): void {
  integrateVelocities(r.s, r.gravity, h)
  prepareJoints(r.js, r.s, h)
  warmStartJoints(r.js, r.s)
  for (let i = 0; i < VELOCITY_ITERATIONS; i++) {
    solveJointVelocities(r.js, r.s, h, r.list, 0, r.js.count)
  }
  integratePositions(r.s, h)
  for (let i = 0; i < POSITION_ITERATIONS; i++) {
    solveJointPositions(r.js, r.s, r.list, 0, r.js.count)
  }
  clearForces(r.s)
}

/** Current distance between a joint's two world anchors. */
export function anchorDistance(r: Rig, k: number): number {
  const pa = worldAnchorA(r.js, r.s, k)
  const pb = worldAnchorB(r.js, r.s, k)
  return Math.hypot(pb.x - pa.x, pb.y - pa.y)
}

/** A revolute joint's relative angle, A with respect to B, measured from the creation pose. */
export function relativeAngle(r: Rig, k: number): number {
  const a = r.js.a[k], b = r.js.b[k]
  return r.s.angle[a] - (b >= 0 ? r.s.angle[b] : 0) - r.js.refAngle[k]
}

/**
 * Period of a signal sampled once per sub-step, measured from upward zero crossings with linear
 * interpolation between samples. `samples` must span at least two crossings of the same sign.
 */
export function periodFromCrossings(samples: number[], h = H): number {
  const times: number[] = []
  for (let i = 1; i < samples.length; i++) {
    if (samples[i - 1] <= 0 && samples[i] > 0) {
      const f = -samples[i - 1] / (samples[i] - samples[i - 1])
      times.push((i - 1 + f) * h)
    }
  }
  if (times.length < 2) throw new Error(`periodFromCrossings: ${times.length} crossings, need 2`)
  return (times[times.length - 1] - times[0]) / (times.length - 1)
}
