/**
 * D007: **no body is ever asleep with a non-zero velocity.**
 *
 * `updateSleep` cannot detect that state — if anything writes `vx` on a sleeper without waking
 * it, `sleepCandidate` goes false, the timer resets, the island stays asleep, and the motion is
 * held forever without being integrated. The sources of that write are all outside
 * `src/core/islands/`, which is why the wake belongs to this pipeline and why each source gets
 * its own test below.
 *
 * The last test is the invariant itself, asserted after every sub-step of a scene that has all of
 * them: contacts, a joint, a field and sleeping islands.
 */
import { describe, expect, it } from 'vitest'
import { box, circle, fromScene, ground, steps, viaJson, world } from './harness'
import type { WorldInternal } from '../../../src/core/index'

/** A three-box stack on the ground, run until the whole pile is asleep. */
function sleepingStack(): WorldInternal {
  const w = world()
  w.addBody(ground('floor', { restitution: 0 }))
  for (let i = 0; i < 3; i++) w.addBody(box(`crate${i}`, 0, 0.5 + i, 1, 1, { restitution: 0 }))
  steps(w, 400)
  return w
}

const asleep = (w: WorldInternal, id: string): boolean => w.getBody(id)!.asleep

describe('the sleeping stack this file is built on', () => {
  it('settles and sleeps', () => {
    const w = sleepingStack()
    expect(w.bodies().filter(b => b.asleep).map(b => b.id)).toEqual(['crate0', 'crate1', 'crate2'])
  })

  it('keeps its contacts: falling asleep does not fire contactEnd', () => {
    const w = world()
    w.addBody(ground('floor', { restitution: 0 }))
    w.addBody(box('crate', 0, 0.5, 1, 1, { restitution: 0 }))
    const ends: string[] = []
    w.on('contactEnd', (e) => { ends.push(`${e.a}-${e.b}`) })
    steps(w, 400)
    expect(asleep(w, 'crate')).toBe(true)
    // The crate is still resting on the floor, so the contact never ended — the broadphase stops
    // reporting the pair once both sides are frozen, which is not the same thing.
    expect(ends).toEqual([])
  })

  it('and waking it again does not re-fire contactBegin for a contact that never ended', () => {
    const w = sleepingStack()
    const begins: string[] = []
    w.on('contactBegin', (e) => { begins.push(`${e.a}-${e.b}`) })
    w.editBody('crate2', { velocity: { x: 0.5, y: 0 } })
    steps(w, 5)
    expect(begins).toEqual([])
  })
})

describe('wake sources only the pipeline can see', () => {
  it('a new contact with an awake body wakes the sleeper', () => {
    const w = sleepingStack()
    w.addBody(circle('dropped', 0.2, 4, 0.3, { restitution: 0 }))
    steps(w, 60)
    expect(asleep(w, 'crate2')).toBe(false)
  })

  it('removing a body wakes what was touching it, looked up at its NEW index', () => {
    // Layout chosen so a stale index cannot pass: `lower` is index 1, `far` is 2 and `upper` is
    // 3. Removing `lower` shifts `far` to 1 and `upper` to 2, so waking `upper` by its
    // pre-removal index 3 would reach past the end of the store and silently do nothing — which
    // is the bug this test exists for.
    const w = world()
    w.addBody(ground('floor', { restitution: 0 }))
    w.addBody(box('lower', 0, 0.5, 1, 1, { restitution: 0 }))
    w.addBody(box('far', 20, 0.5, 1, 1, { restitution: 0 }))
    w.addBody(box('upper', 0, 1.5, 1, 1, { restitution: 0 }))
    steps(w, 400)
    expect(w.bodies().filter(b => b.asleep).map(b => b.id)).toEqual(['lower', 'far', 'upper'])

    w.removeBody('lower')
    // `upper` lost its support and wakes; `far` is twenty metres away, touches only the static
    // floor, and is left alone — a wake that spread to it would mean the whole world wakes
    // whenever anything is deleted.
    expect(asleep(w, 'upper')).toBe(false)
    expect(asleep(w, 'far')).toBe(true)

    // And the stack then falls rather than hanging in the air.
    steps(w, 30)
    expect(w.getBody('upper')!.position.y).toBeLessThan(1.4)
  })

  it('waking one body of a sleeping pile wakes the pile it was recorded as touching', () => {
    // Transitive over the touching set, which is what stops a one-sub-step window in which a
    // woken body is in contact with a still-sleeping one — a window that would end and re-begin
    // every contact in the pile, re-firing every contact rule.
    const w = sleepingStack()
    w.editBody('crate2', { velocity: { x: 0.5, y: 0 } })
    expect(w.bodies().filter(b => b.asleep)).toEqual([])
  })

  it('a rule applyImpulse wakes a sleeper a sensor reached', () => {
    // The one configuration where a rule reaches a sleeping body that nothing else has woken: a
    // **sensor** pair. A sensor contact is never a contact manifold, so the step-6 wake does not
    // see it, and fields and sensors are specified never to wake anything (ADR-006). If
    // `applyImpulse` did not wake its target, the box would be left asleep holding +5 N·s of
    // upward velocity it would never integrate — which is D007 exactly.
    const w = world()
    w.addBody(ground('floor', { restitution: 0 }))
    w.addBody(box('target', 0, 0.5, 1, 1, { tags: ['target'], restitution: 0 }))
    steps(w, 400)
    expect(asleep(w, 'target')).toBe(true)

    w.addRule({
      when: { event: 'sensor', a: 'probe', b: 'target' },
      then: [{ do: 'applyImpulse', target: 'b', impulse: { x: 0, y: 5 } }],
    })
    w.addBody(circle('probe', 0, 3, 0.3, { sensor: true, tags: ['probe'] }))
    // Adding a body does not wake its neighbours; only a contact with it does, and a sensor
    // never makes one.
    expect(asleep(w, 'target')).toBe(true)

    let sawTheImpulse = false
    for (let i = 0; i < 60; i++) {
      w.step()
      const b = w.getBody('target')!
      if (b.velocity.y > 0) sawTheImpulse = true
      // The invariant, at every sub-step: the rule's impulse and the wake are inseparable.
      if (b.asleep) {
        expect(b.velocity.y).toBe(0)
        expect(b.velocity.x).toBe(0)
      }
    }
    expect(sawTheImpulse).toBe(true)
  })

  it('a rule setMaterial wakes its target and changes its mass', () => {
    const w = fromScene({
      version: 1,
      materials: { lead: { density: 8 } },
      bodies: [
        { shape: { kind: 'box', width: 40, height: 1 }, position: { x: 0, y: -0.5 }, static: true, id: 'floor', restitution: 0 },
        { shape: { kind: 'box', width: 1, height: 1 }, position: { x: 0, y: 0.5 }, id: 'target', tags: ['target'], restitution: 0 },
        { shape: { kind: 'circle', radius: 0.3 }, position: { x: 0, y: 12 }, id: 'probe', sensor: true, tags: ['probe'] },
      ],
      rules: [{
        when: { event: 'sensor', a: 'probe', b: 'target' },
        then: [{ do: 'setMaterial', target: 'b', material: 'lead' }],
      }],
    })
    const massBefore = w.getBody('target')!.mass
    let sleptFirst = false
    for (let i = 0; i < 200; i++) {
      w.step()
      const b = w.getBody('target')!
      if (b.asleep) {
        sleptFirst = true
        expect(b.velocity.y).toBe(0)
      }
    }
    // It went to sleep, the probe reached it, and the rule woke it to change its density. It is
    // free to have fallen asleep again by step 200 — what matters is that the mass changed and
    // that it was never asleep holding velocity.
    expect(sleptFirst).toBe(true)
    expect(w.getBody('target')!.mass).toBe(massBefore * 8)
    expect(w.diagnostics()).toEqual([])
  })

  it('addJoint wakes both ends — the §5 mouse drag constraint', () => {
    const w = sleepingStack()
    const j = w.addJoint({ kind: 'distance', a: 'crate2', b: null, anchorA: { x: 0, y: 2.5 }, anchorB: { x: 0, y: 6 } })
    expect(j).toBe('j0')
    expect(asleep(w, 'crate2')).toBe(false)

    // And removing it wakes them again: the body has just lost a constraint.
    steps(w, 400)
    const sleeping = w.bodies().filter(b => b.asleep).map(b => b.id)
    expect(sleeping).toContain('crate2')
    w.remove(j)
    expect(asleep(w, 'crate2')).toBe(false)
  })

  it('an inspector edit of the ground wakes the stack resting on it', () => {
    const w = sleepingStack()
    // Dragging the floor away must not leave the pile asleep in mid-air.
    w.editBody('floor', { position: { x: 0, y: -8 } })
    expect(asleep(w, 'crate0')).toBe(false)
    steps(w, 30)
    expect(w.getBody('crate0')!.position.y).toBeLessThan(0.4)
  })
})

describe('the D007 invariant', () => {
  const check = (w: WorldInternal): void => {
    for (const b of w.bodies()) {
      if (!b.asleep) continue
      // Exactly zero, not nearly: `updateSleep` writes 0, so anything else means something wrote
      // a velocity onto a sleeper without waking it.
      expect(b.velocity.x).toBe(0)
      expect(b.velocity.y).toBe(0)
      expect(b.angularVelocity).toBe(0)
    }
  }

  it('holds over 900 sub-steps of a scene with contacts, a joint, a field and sleepers', () => {
    const w = world({ seed: 11 })
    w.addBody(ground('floor', { restitution: 0 }))
    for (let i = 0; i < 4; i++) w.addBody(box(`crate${i}`, 0.01 * i, 0.5 + i, 1, 1, { restitution: 0 }))
    w.addBody(circle('bob', 5, 3, 0.25))
    w.addBody(circle('swing', 8, 3, 0.25))
    // A rigid joint to the world: its accumulated impulse is re-applied every sub-step by
    // `warmStartJoints`, which takes no island list — so this is the body that would end up
    // asleep holding velocity.
    w.addJoint({ kind: 'distance', a: 'bob', b: null, anchorA: { x: 5, y: 3 }, anchorB: { x: 5, y: 4 } })
    w.addJoint({
      kind: 'distance', a: 'swing', b: null, anchorA: { x: 8, y: 3 }, anchorB: { x: 8, y: 5 },
      stiffness: 2, damping: 0.4,
    })
    w.addField({ kind: 'drag', linear: 0.2 })

    for (let i = 0; i < 900; i++) {
      w.step()
      check(w)
    }
    // The run is only meaningful if things actually slept, and the jointed bodies are among them.
    expect(w.bodies().filter(b => b.asleep).length).toBeGreaterThan(3)
    expect(asleep(w, 'bob')).toBe(true)
    expect(w.diagnostics()).toEqual([])
  })

  it('holds for a sleeping jointed body across a serialize round-trip', () => {
    const w = world()
    w.addBody(circle('bob', 0, 0, 0.25))
    w.addJoint({ kind: 'distance', a: 'bob', b: null, anchorA: { x: 0, y: 0 }, anchorB: { x: 0, y: 1 } })
    steps(w, 600)
    expect(asleep(w, 'bob')).toBe(true)
    const b = w.getBody('bob')!
    expect(b.velocity.y).toBe(0)

    // The joint impulse is part of the serialised state, so the reloaded world warm-starts the
    // same joint on a sleeping body — the same trap, one load later.
    const reloaded = fromScene(viaJson(w.serialize()))
    expect(reloaded.getBody('bob')!.asleep).toBe(true)
    for (let i = 0; i < 120; i++) {
      reloaded.step()
      check(reloaded)
    }
    expect(reloaded.getBody('bob')!.position.y).toBe(b.position.y)
  })
})
