/**
 * The two §3 extensions added in T017: a field's handle `id`, and a distance joint's persisted
 * axis in `JointRuntimeState`.
 *
 * Both are *optional on input* and always emitted by `serialize()`, which is the shape `SceneJoint`
 * already had. The thing worth testing is the pair of properties that makes them useful rather
 * than decorative: a serialized field can be named on reload without relying on `allocId`'s
 * ordering inside `populate` (the undocumented coupling the T015 handoff recorded), and a
 * hand-authored scene that carries neither still loads.
 */
import { describe, expect, it } from 'vitest'
import type { Scene } from '../../../src/core/index'
import { box, fromScene, ground, steps, viaJson, withSilentConsole, world } from './harness'

describe('serialized field ids', () => {
  it('emits the handle id on every field', () => {
    const w = world()
    w.addField({ kind: 'drag', linear: 0.5 })
    w.addField({ kind: 'uniform', force: { x: 1, y: 0 } })
    const scene = w.serialize()
    expect(scene.fields?.map(f => f.id)).toEqual(['f0', 'f1'])
    // The desc itself is unchanged beside it.
    expect(scene.fields?.[0]).toEqual({ kind: 'drag', linear: 0.5, id: 'f0' })
  })

  it('lets remove(handleId) target a specific field after a reload', () => {
    // The §5 field-placement tool's requirement, and what the ordering workaround could not
    // promise: `f1` here must be the *middle* field, not whatever `populate` happened to add second.
    const w = world()
    w.addField({ kind: 'drag', linear: 0.1 })
    w.addField({ kind: 'uniform', force: { x: 2, y: 0 } })
    w.addField({ kind: 'radial', center: { x: 0, y: 0 }, strength: 3 })

    const reloaded = fromScene(viaJson(w.serialize()))
    reloaded.remove('f1')
    const after = reloaded.serialize()
    expect(after.fields?.map(f => f.id)).toEqual(['f0', 'f2'])
    expect(after.fields?.map(f => f.kind)).toEqual(['drag', 'radial'])
  })

  it('prefers a supplied id, without consuming the counter', () => {
    // `allocId`'s generate argument is a thunk, so a named field must not advance `nextField` —
    // if it did, a reload would hand out different generated ids than the original run and the
    // §3 round-trip would stop being exact.
    const w = world()
    expect(w.addField({ kind: 'drag', linear: 0.2, id: 'gravity-well' } as never)).toBe('gravity-well')
    expect(w.serialize().state?.nextField).toBe(0)
    expect(w.addField({ kind: 'drag', linear: 0.3 })).toBe('f0')
    expect(w.serialize().state?.nextField).toBe(1)
  })

  it('de-duplicates a supplied id against the shared handle space, and reports it', () => {
    // Handle ids are unique across fields, joints and rules (ADR-008), so a field may collide
    // with a rule's id too.
    const w = world()
    w.addField({ kind: 'drag', linear: 0.1, id: 'dup' } as never)
    expect(w.addField({ kind: 'drag', linear: 0.2, id: 'dup' } as never)).toBe('dup#2')
    expect(w.diagnostics().join('\n')).toContain('"dup"')
  })

  it('loads a scene whose fields carry no id at all', () => {
    // The eight hand-authored benchmark scenes are exactly this shape.
    const scene: Scene = {
      version: 1,
      bodies: [box('b', 0, 2)],
      fields: [{ kind: 'drag', linear: 0.4 }, { kind: 'uniform', force: { x: 1, y: 0 } }],
    }
    const w = withSilentConsole(() => fromScene(scene))
    expect(w.diagnostics()).toEqual([])
    expect(w.serialize().fields?.map(f => f.id)).toEqual(['f0', 'f1'])
    steps(w, 10)
    expect(Number.isFinite(w.getBody('b')!.position.x)).toBe(true)
  })

  it('ignores a non-string id rather than rejecting the field', () => {
    const scene: Scene = {
      version: 1,
      fields: [{ kind: 'drag', linear: 0.4, id: 7 } as never],
    }
    const w = withSilentConsole(() => fromScene(scene))
    expect(w.serialize().fields?.map(f => f.id)).toEqual(['f0'])
  })

  it('round-trips a world with fields byte-identically', () => {
    const w = world()
    w.addBody(ground('ground', { restitution: 0 }))
    w.addBody(box('b', 0, 2, 1, 1, { restitution: 0 }))
    w.addField({ kind: 'drag', linear: 0.3 })
    w.addField({ kind: 'radial', center: { x: 0, y: 0 }, strength: -2, falloff: 'linear' })
    steps(w, 40)

    const once = w.serialize()
    const reloaded = fromScene(viaJson(once))
    expect(JSON.stringify(reloaded.serialize())).toBe(JSON.stringify(once))

    // And it keeps stepping identically, which is the half a naive round-trip test misses.
    steps(w, 60)
    steps(reloaded, 60)
    expect(JSON.stringify(reloaded.serialize())).toBe(JSON.stringify(w.serialize()))
  })
})

describe("a distance joint's persisted axis", () => {
  /**
   * Two bodies pulled onto each other by a rigid zero-length distance joint. Once the anchors
   * coincide to within `MIN_AXIS_LENGTH` (1e-9), `prepareJoints` stops re-deriving the axis and
   * reuses the stored one — so `ux`/`uy` become the joint's only remaining state, and a reload
   * that did not carry them would restart from `pushJoint`'s default `(0, 1)`.
   *
   * Both bodies are **sensors** so that the contact solver cannot interfere: two overlapping
   * boxes would otherwise be pushed apart, the anchors would settle 0.159 m apart (measured),
   * the axis would be re-derived every sub-step and the stored one would never be read. Sensors
   * are broadphased and narrowphased but never solved, while joints ignore the flag entirely.
   */
  const coincident = () => {
    const w = world()
    w.addBody(box('a', -1, 5, 1, 1, { sensor: true }))
    w.addBody(box('b', 1, 5, 1, 1, { sensor: true }))
    w.addJoint({ kind: 'distance', a: 'a', b: 'b', length: 0 })
    steps(w, 60)
    return w
  }

  it('is emitted, and is the derived axis rather than the default', () => {
    const w = coincident()
    expect(w.getBody('a')!.position.x).toBe(w.getBody('b')!.position.x)
    const state = w.serialize().state!
    expect(state.joints).toHaveLength(1)
    // The two bodies started side by side, so the axis is horizontal: `(1, 0)`, not `(0, 1)`.
    expect(state.joints[0].ux).toBe(1)
    expect(state.joints[0].uy).toBe(0)
  })

  it('is load-bearing: dropping it changes the reloaded world', () => {
    const w = coincident()
    // Opposing velocities along the stored axis, which is the only thing that makes the axis
    // observable: with the anchors coincident the joint's position error is zero, so the axis
    // shows up only in which relative *velocity* the constraint removes.
    w.editBody('a', { velocity: { x: -1, y: 0 } })
    w.editBody('b', { velocity: { x: 1, y: 0 } })
    const scene = viaJson(w.serialize())

    const withAxis = fromScene(viaJson(scene))

    // The same scene with the extension stripped, which is what `serialize()` emitted before
    // T017. The axis falls back to `(0, 1)`, so the joint removes relative motion in y and
    // leaves the separation in x untouched.
    const stripped = viaJson(scene)
    for (const js of stripped.state!.joints) {
      delete (js as unknown as Record<string, unknown>).ux
      delete (js as unknown as Record<string, unknown>).uy
    }
    const without = fromScene(stripped)
    expect(without.serialize().state!.joints[0].uy).toBe(1)

    steps(w, 30)
    steps(withAxis, 30)
    steps(without, 30)

    expect(JSON.stringify(withAxis.serialize())).toBe(JSON.stringify(w.serialize()))
    expect(JSON.stringify(without.serialize())).not.toBe(JSON.stringify(w.serialize()))
    // Concretely: the restored axis cancels the approach, the default one does not.
    expect(w.getBody('a')!.velocity.x).toBe(0)
    expect(without.getBody('a')!.velocity.x).toBe(-1)
  })

  it('is ignored when only one half is present', () => {
    // Half a unit vector is not a direction, and the other half would come from the default.
    const w = coincident()
    const scene = viaJson(w.serialize())
    delete (scene.state!.joints[0] as unknown as Record<string, unknown>).uy
    const loaded = withSilentConsole(() => fromScene(scene))
    expect(loaded.serialize().state!.joints[0].ux).toBe(0)
    expect(loaded.serialize().state!.joints[0].uy).toBe(1)
  })
})
