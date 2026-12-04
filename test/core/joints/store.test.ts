/**
 * Storage, anchor conversion, removal and the §3 projection. The anchor conversion is the part
 * of this module that is genuinely easy to get wrong, so it is tested against hand-computed
 * world points rather than against the implementation's own round-trip.
 */
import { describe, expect, it } from 'vitest'
import {
  JointFlag, JointKind, createJointStore, jointToDesc, pushJoint, removeJointAt,
  remapBodyIndices, worldAnchorA, worldAnchorB,
} from '../../../src/core/joints/store'
import { body, joint, rig } from './harness'

describe('pushJoint — anchors', () => {
  it('converts a world anchor to a body-local anchor and follows the body afterwards', () => {
    const r = rig()
    body(r, { shape: { kind: 'box', width: 2, height: 1 }, position: { x: 3, y: 0 }, id: 'arm' })
    const k = joint(r, { kind: 'distance', a: 'arm', b: null, anchorA: { x: 4, y: 0 }, anchorB: { x: 4, y: 2 } })

    // The anchor is 1 m to the +x of the body's centre of mass, in the body's frame.
    expect(r.js.lax[k]).toBeCloseTo(1, 12)
    expect(r.js.lay[k]).toBeCloseTo(0, 12)
    expect(r.js.length[k]).toBeCloseTo(2, 12)

    // Rotate the body 90 degrees: the same local anchor is now 1 m to the +y.
    r.s.angle[0] = Math.PI / 2
    const w = worldAnchorA(r.js, r.s, k)
    expect(w.x).toBeCloseTo(3, 12)
    expect(w.y).toBeCloseTo(1, 12)
  })

  /**
   * The one configuration where centroid-relative and origin-relative anchors differ (D016).
   * For a circle or a box `localC` is exactly `(0,0)` and the two conventions coincide, so every
   * other anchor test here passes under either. This triangle's points are `(1,1) (3,1) (1,2)`,
   * centroid `(5/3, 4/3)`, so with the origin at `(0,0)` the centre of mass is at `(5/3, 4/3)`
   * and an anchor on the `(1,1)` vertex is `(-2/3, -1/3)` from it — but `(1,1)` from the origin.
   */
  it('stores an off-centre polygon s anchor relative to its centroid, not its origin', () => {
    const r = rig()
    body(r, {
      shape: { kind: 'polygon', points: [{ x: 1, y: 1 }, { x: 3, y: 1 }, { x: 1, y: 2 }] },
      position: { x: 0, y: 0 }, id: 'tri',
    })
    expect(r.s.localCx[0]).toBeCloseTo(5 / 3, 12)
    expect(r.s.localCy[0]).toBeCloseTo(4 / 3, 12)

    const k = joint(r, { kind: 'distance', a: 'tri', b: null, anchorA: { x: 1, y: 1 }, anchorB: { x: 1, y: 5 } })
    expect(r.js.lax[k]).toBeCloseTo(-2 / 3, 12)
    expect(r.js.lay[k]).toBeCloseTo(-1 / 3, 12)

    const w0 = worldAnchorA(r.js, r.s, k)
    expect(w0.x).toBeCloseTo(1, 12)
    expect(w0.y).toBeCloseTo(1, 12)

    // Rotating the body turns the anchor about the centre of mass, which is what the joint
    // equations assume: the lever arm `rA` they build is `anchor - com`.
    const theta = 0.7
    r.s.angle[0] = theta
    const c = Math.cos(theta), sn = Math.sin(theta)
    const w1 = worldAnchorA(r.js, r.s, k)
    expect(w1.x).toBeCloseTo(r.s.cx[0] + c * (-2 / 3) - sn * (-1 / 3), 12)
    expect(w1.y).toBeCloseTo(r.s.cy[0] + sn * (-2 / 3) + c * (-1 / 3), 12)
  })

  it('keeps the B end of a `b: null` joint as a fixed world point', () => {
    const r = rig()
    body(r, { shape: { kind: 'circle', radius: 0.2 }, position: { x: 1, y: -1 }, id: 'bob' })
    const k = joint(r, { kind: 'distance', a: 'bob', b: null, anchorB: { x: 0, y: 0 } })
    expect(r.js.b[k]).toBe(-1)
    expect(r.js.lbx[k]).toBe(0)
    expect(r.js.lby[k]).toBe(0)

    r.s.cx[0] = 99
    r.s.cy[0] = 99
    const w = worldAnchorB(r.js, r.s, k)
    expect(w).toEqual({ x: 0, y: 0 })
  })

  it('defaults an omitted anchor to the body origin and the length to the anchor distance', () => {
    const r = rig()
    body(r, { shape: { kind: 'circle', radius: 0.2 }, position: { x: 0, y: 0 }, id: 'hub', static: true })
    body(r, { shape: { kind: 'circle', radius: 0.2 }, position: { x: 1.5, y: 0 }, id: 'bob' })
    const k = joint(r, { kind: 'distance', a: 'bob', b: 'hub' })
    expect(r.js.lax[k]).toBe(0)
    expect(r.js.lay[k]).toBe(0)
    expect(r.js.length[k]).toBeCloseTo(1.5, 12)
  })

  it('gives a `b: null` joint with no anchorB a zero rest length at A\'s own anchor', () => {
    const r = rig()
    body(r, { shape: { kind: 'circle', radius: 0.2 }, position: { x: 2, y: 2 }, id: 'bob' })
    const k = joint(r, { kind: 'distance', a: 'bob', b: null })
    expect(r.js.length[k]).toBe(0)
    expect(worldAnchorB(r.js, r.s, k)).toEqual({ x: 2, y: 2 })
  })

  it('throws RangeError for an unknown body at either end', () => {
    const r = rig()
    body(r, { shape: { kind: 'circle', radius: 0.2 }, position: { x: 0, y: 0 }, id: 'bob' })
    expect(() => pushJoint(r.js, r.s, { kind: 'distance', a: 'nope', b: null }, 'j'))
      .toThrow(RangeError)
    expect(() => pushJoint(r.js, r.s, { kind: 'distance', a: 'bob', b: 'nope' }, 'j'))
      .toThrow(RangeError)
    expect(r.js.count).toBe(0)
  })
})

describe('pushJoint — flags and defaults', () => {
  const r = rig()
  body(r, { shape: { kind: 'box', width: 1, height: 1 }, position: { x: 0, y: 0 }, id: 'a' })
  body(r, { shape: { kind: 'box', width: 1, height: 1 }, position: { x: 2, y: 0 }, id: 'b', angle: 0.25 })

  it('treats an omitted stiffness as rigid and a positive stiffness as soft', () => {
    const rigid = joint(r, { kind: 'distance', a: 'a', b: 'b' })
    const soft = joint(r, { kind: 'distance', a: 'a', b: 'b', stiffness: 3, damping: 0.5 })
    expect(r.js.flags[rigid] & JointFlag.Soft).toBe(0)
    expect(r.js.stiffness[rigid]).toBe(0)
    expect(r.js.flags[soft] & JointFlag.Soft).toBe(JointFlag.Soft)
    expect(r.js.stiffness[soft]).toBe(3)
    expect(r.js.damping[soft]).toBe(0.5)
  })

  it('stores refAngle as angleA - angleB and orders the limits', () => {
    const k = joint(r, { kind: 'revolute', a: 'a', b: 'b', anchor: { x: 1, y: 0 }, limits: [0.4, -0.4] })
    expect(r.js.kind[k]).toBe(JointKind.Revolute)
    expect(r.js.refAngle[k]).toBeCloseTo(0 - 0.25, 12)
    expect(r.js.lowerLimit[k]).toBe(-0.4)
    expect(r.js.upperLimit[k]).toBe(0.4)
    expect(r.js.flags[k] & JointFlag.HasLimits).toBe(JointFlag.HasLimits)
    expect(r.js.flags[k] & JointFlag.HasMotor).toBe(0)
  })

  it('measures a world revolute against the creation pose (the world has angle 0)', () => {
    const k = joint(r, { kind: 'revolute', a: 'b', b: null, anchor: { x: 2, y: 0 } })
    expect(r.js.refAngle[k]).toBeCloseTo(0.25, 12)
  })

  it('sets HasMotor only when maxMotorTorque is positive', () => {
    const off = joint(r, { kind: 'revolute', a: 'a', b: null, anchor: { x: 0, y: 0 }, motorSpeed: 5 })
    const on = joint(r, { kind: 'revolute', a: 'a', b: null, anchor: { x: 0, y: 0 }, motorSpeed: 5, maxMotorTorque: 2 })
    expect(r.js.flags[off] & JointFlag.HasMotor).toBe(0)
    expect(r.js.flags[on] & JointFlag.HasMotor).toBe(JointFlag.HasMotor)
  })

  it('falls back rather than throwing on non-finite scene numbers', () => {
    const k = joint(r, {
      kind: 'distance', a: 'a', b: 'b',
      length: Number.NaN, stiffness: Number.POSITIVE_INFINITY, damping: -1,
    })
    expect(r.js.length[k]).toBeCloseTo(2, 12)
    expect(r.js.stiffness[k]).toBe(0)
    expect(r.js.damping[k]).toBe(0)
  })
})

describe('removeJointAt / remapBodyIndices', () => {
  const build = () => {
    const r = rig()
    body(r, { shape: { kind: 'circle', radius: 0.2 }, position: { x: 0, y: 0 }, id: 'b0' })
    body(r, { shape: { kind: 'circle', radius: 0.2 }, position: { x: 1, y: 0 }, id: 'b1' })
    body(r, { shape: { kind: 'circle', radius: 0.2 }, position: { x: 2, y: 0 }, id: 'b2' })
    joint(r, { kind: 'distance', a: 'b0', b: 'b1' }, 'j0')
    joint(r, { kind: 'distance', a: 'b1', b: 'b2' }, 'j1')
    joint(r, { kind: 'distance', a: 'b2', b: null }, 'j2')
    return r
  }

  it('removes in order and clears the vacated tail slot', () => {
    const r = build()
    r.js.jAxial[2] = 7
    removeJointAt(r.js, 0)
    expect(r.js.count).toBe(2)
    expect(r.js.id).toEqual(['j1', 'j2'])
    expect(r.js.jAxial[1]).toBe(7)
    expect(r.js.jAxial[2]).toBe(0)
    expect(() => removeJointAt(r.js, 2)).toThrow(RangeError)
  })

  it('deletes the joints of a removed body and decrements the higher indices', () => {
    const r = build()
    // b1 (index 1) is destroyed: j0 and j1 both referenced it and go with it.
    remapBodyIndices(r.js, 1)
    expect(r.js.count).toBe(1)
    expect(r.js.id).toEqual(['j2'])
    expect(r.js.a[0]).toBe(1)        // b2 shifted from index 2 to 1
    expect(r.js.b[0]).toBe(-1)       // the world end is untouched
  })

  it('leaves a world anchor alone when body 0 goes', () => {
    const r = rig()
    body(r, { shape: { kind: 'circle', radius: 0.2 }, position: { x: 0, y: 0 }, id: 'b0' })
    body(r, { shape: { kind: 'circle', radius: 0.2 }, position: { x: 1, y: 0 }, id: 'b1' })
    joint(r, { kind: 'distance', a: 'b1', b: null })
    remapBodyIndices(r.js, 0)
    expect(r.js.count).toBe(1)
    expect(r.js.a[0]).toBe(0)
    expect(r.js.b[0]).toBe(-1)
  })
})

describe('jointToDesc', () => {
  it('re-emits world anchors from the current transform plus the exact local extension', () => {
    const r = rig()
    body(r, { shape: { kind: 'box', width: 2, height: 1 }, position: { x: 0, y: 0 }, id: 'arm' })
    const k = joint(r, { kind: 'distance', a: 'arm', b: null, anchorA: { x: 1, y: 0 }, anchorB: { x: 1, y: 3 } }, 'jx')

    r.s.cy[0] = -1                                   // the body moved after creation
    const d = jointToDesc(r.js, r.s, k)
    expect(d.kind).toBe('distance')
    expect(d.a).toBe('arm')
    expect(d.b).toBe(null)
    expect(d.id).toBe('jx')
    expect(d.localA).toEqual({ x: 1, y: 0 })
    expect(d.localB).toEqual({ x: 1, y: 3 })         // for `b: null` this is the world point
    if (d.kind !== 'distance') throw new Error('kind')
    expect(d.anchorA).toEqual({ x: 1, y: -1 })       // recomputed: follows the body
    expect(d.anchorB).toEqual({ x: 1, y: 3 })        // the world end does not move
    expect(d.length).toBeCloseTo(3, 12)
    expect('stiffness' in d).toBe(false)             // omitted stiffness *is* rigidity (§2)
  })

  it('emits stiffness and damping only for a soft joint', () => {
    const r = rig()
    body(r, { shape: { kind: 'circle', radius: 0.2 }, position: { x: 0, y: 0 }, id: 'a' })
    const k = joint(r, { kind: 'distance', a: 'a', b: null, anchorB: { x: 0, y: 1 }, stiffness: 4, damping: 0.7 })
    const d = jointToDesc(r.js, r.s, k)
    if (d.kind !== 'distance') throw new Error('kind')
    expect(d.stiffness).toBe(4)
    expect(d.damping).toBe(0.7)
  })

  it('emits a revolute with its motor, limits and refAngle', () => {
    const r = rig()
    body(r, { shape: { kind: 'box', width: 1, height: 1 }, position: { x: 0, y: 0 }, id: 'a', angle: 0.5 })
    body(r, { shape: { kind: 'box', width: 1, height: 1 }, position: { x: 2, y: 0 }, id: 'b' })
    const k = joint(r, {
      kind: 'revolute', a: 'a', b: 'b', anchor: { x: 1, y: 0 },
      motorSpeed: -2, maxMotorTorque: 10, limits: [-1, 1],
    })
    const d = jointToDesc(r.js, r.s, k)
    if (d.kind !== 'revolute') throw new Error('kind')
    expect(d.anchor.x).toBeCloseTo(1, 12)
    expect(d.anchor.y).toBeCloseTo(0, 12)
    expect(d.motorSpeed).toBe(-2)
    expect(d.maxMotorTorque).toBe(10)
    expect(d.limits).toEqual([-1, 1])
    expect(d.refAngle).toBeCloseTo(0.5, 12)
  })
})

describe('createJointStore', () => {
  it('grows by doubling and keeps every column in step', () => {
    const r = rig()
    const js = createJointStore(1)
    body(r, { shape: { kind: 'circle', radius: 0.2 }, position: { x: 0, y: 0 }, id: 'a' })
    for (let i = 0; i < 5; i++) {
      const k = pushJoint(js, r.s, { kind: 'distance', a: 'a', b: null, length: i }, `j${i}`)
      js.jAxial[k] = i
    }
    expect(js.count).toBe(5)
    expect(js.capacity).toBe(8)
    expect(Array.from(js.length.subarray(0, 5))).toEqual([0, 1, 2, 3, 4])
    expect(Array.from(js.jAxial.subarray(0, 5))).toEqual([0, 1, 2, 3, 4])
  })
})
