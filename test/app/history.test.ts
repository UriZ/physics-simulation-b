/**
 * Undo / redo (§5 SHOULD), tested against a real world rather than against the stack in isolation.
 *
 * The design bet is that §3's "`serialize()` followed by `loadScene()` must reproduce the exact
 * simulation state" is strong enough to be an undo mechanism on its own — so these tests check the
 * bet, not just the bookkeeping: after an undo the world must not merely *look* right, it must
 * **step identically** to the world that was captured. That is what makes undo work mid-run,
 * where a hand-written inverse would have to reconstruct velocities, sleep timers, contact sets
 * and warm-start impulses.
 */
import { describe, expect, it } from 'vitest'
import type { Scene } from '../../src/core'
import { History, LIMIT } from '../../src/app/history'
import { Sim } from '../../src/app/sim'

const quiet = () => ({ onDiagnostics: () => {}, onWorldChanged: () => {}, onEvent: () => {} })

function scene(): Scene {
  const bodies: Scene['bodies'] = [{
    id: 'ground', shape: { kind: 'box', width: 20, height: 1 },
    position: { x: 0, y: -0.5 }, static: true, friction: 0.6, restitution: 0,
  }]
  for (let i = 0; i < 4; i++) {
    bodies.push({
      id: `b${i}`, shape: { kind: 'box', width: 1, height: 1 },
      position: { x: i * 0.12, y: 0.5 + i * 0.999 }, friction: 0.6, restitution: 0,
    })
  }
  return {
    version: 1, name: 'history-test',
    world: { gravity: { x: 0, y: -9.81 }, fixedTimeStep: 1 / 60, seed: 0 },
    bodies,
  }
}

/** A fingerprint of the whole world: every body's pose, velocity and sleep state. */
const fingerprint = (sim: Sim): string =>
  sim.world.bodies()
    .map(b => `${b.id} ${b.position.x} ${b.position.y} ${b.angle} ` +
              `${b.velocity.x} ${b.velocity.y} ${b.angularVelocity} ${b.asleep}`)
    .join('\n')

describe('History bookkeeping', () => {
  it('starts empty', () => {
    const h = new History()
    expect(h.canUndo).toBe(false)
    expect(h.canRedo).toBe(false)
    expect(h.undoLabel).toBeNull()
    expect(h.undo({ version: 1 })).toBeNull()
    expect(h.redo({ version: 1 })).toBeNull()
  })

  it('undoes and redoes in order, carrying the label', () => {
    const h = new History()
    const a = { version: 1, name: 'a' } as Scene
    const b = { version: 1, name: 'b' } as Scene
    const c = { version: 1, name: 'c' } as Scene

    h.push(a, 'first')
    h.push(b, 'second')
    expect(h.depth).toBe(2)
    expect(h.undoLabel).toBe('second')

    const back = h.undo(c)
    expect(back?.scene).toBe(b)
    expect(back?.label).toBe('second')
    expect(h.canRedo).toBe(true)

    const forward = h.redo(b)
    expect(forward?.scene).toBe(c)
  })

  it('drops the redo branch on a new edit, as linear history does', () => {
    const h = new History()
    h.push({ version: 1, name: 'a' } as Scene, 'first')
    h.undo({ version: 1, name: 'live' } as Scene)
    expect(h.canRedo).toBe(true)
    h.push({ version: 1, name: 'b' } as Scene, 'new work')
    expect(h.canRedo).toBe(false)
  })

  it('bounds its depth, dropping the oldest', () => {
    const h = new History()
    for (let i = 0; i < LIMIT + 10; i++) h.push({ version: 1, name: `s${i}` } as Scene, `edit ${i}`)
    expect(h.depth).toBe(LIMIT)
    // The newest survives; the oldest is gone.
    expect(h.undoLabel).toBe(`edit ${LIMIT + 9}`)
  })

  it('clears on a scene load', () => {
    const h = new History()
    h.push({ version: 1 } as Scene, 'x')
    h.undo({ version: 1 } as Scene)
    h.clear()
    expect(h.canUndo).toBe(false)
    expect(h.canRedo).toBe(false)
  })
})

describe('undo restores a world that steps identically', () => {
  it('after a body is added mid-run', () => {
    const sim = new Sim(quiet(), scene())
    const history = new History()
    sim.play()
    for (let i = 0; i < 40; i++) sim.stepOnce()

    // The snapshot the app takes *before* the edit.
    const before = sim.snapshot()
    history.push(before, 'add body')

    sim.addBody({ shape: { kind: 'circle', radius: 0.4 }, position: { x: 0, y: 6 } })
    for (let i = 0; i < 30; i++) sim.stepOnce()
    expect(sim.stats().bodyCount).toBe(6)

    // Undo.
    const entry = history.undo(sim.snapshot())
    expect(entry).not.toBeNull()
    sim.loadScene(entry!.scene)
    expect(sim.stats().bodyCount).toBe(5)
    expect(sim.stats().steps).toBe(40)

    // The real assertion: a reference world replayed from the same snapshot and stepped the same
    // number of times must be bit-identical to the undone one. §3's exactness is what undo rests
    // on, so if it ever stops holding, this is the test that says so.
    const reference = new Sim(quiet(), before)
    reference.play()
    for (let i = 0; i < 25; i++) {
      sim.stepOnce()
      reference.stepOnce()
    }
    expect(fingerprint(sim)).toBe(fingerprint(reference))
  })

  it('after a delete, restoring the deleted body and its contacts', () => {
    const sim = new Sim(quiet(), scene())
    const history = new History()
    sim.play()
    for (let i = 0; i < 120; i++) sim.stepOnce()

    const before = sim.snapshot()
    history.push(before, 'delete b0')
    sim.removeBody('b0')
    for (let i = 0; i < 20; i++) sim.stepOnce()
    expect(sim.world.getBody('b0')).toBeUndefined()

    sim.loadScene(history.undo(sim.snapshot())!.scene)
    expect(sim.world.getBody('b0')).toBeDefined()
    // The shape mirror came back with it, or the body would be invisible and unpickable.
    expect(sim.shapeOf('b0')).toBeDefined()

    const reference = new Sim(quiet(), before)
    reference.play()
    for (let i = 0; i < 60; i++) {
      sim.stepOnce()
      reference.stepOnce()
    }
    expect(fingerprint(sim)).toBe(fingerprint(reference))
  })

  it('after an inspector edit, including the sleep state', () => {
    const sim = new Sim(quiet(), scene())
    const history = new History()
    sim.play()
    // Long enough that the stack is asleep, which is the state a naive undo would lose.
    for (let i = 0; i < 700; i++) sim.stepOnce()
    const asleepBefore = sim.world.bodies().filter(b => b.asleep).length
    expect(asleepBefore).toBeGreaterThan(0)

    const before = sim.snapshot()
    history.push(before, 'set velocity')
    sim.editBody('b0', { velocity: { x: 4, y: 0 } })
    for (let i = 0; i < 30; i++) sim.stepOnce()

    sim.loadScene(history.undo(sim.snapshot())!.scene)
    expect(sim.world.bodies().filter(b => b.asleep).length).toBe(asleepBefore)
    expect(sim.world.getBody('b0')?.velocity).toEqual({ x: 0, y: 0 })
  })

  it('round-trips through redo back to the same state', () => {
    const sim = new Sim(quiet(), scene())
    const history = new History()
    sim.play()
    for (let i = 0; i < 50; i++) sim.stepOnce()

    history.push(sim.snapshot(), 'add body')
    const added = sim.addBody({ shape: { kind: 'circle', radius: 0.3 }, position: { x: 1, y: 5 } })
    for (let i = 0; i < 10; i++) sim.stepOnce()
    const afterEdit = fingerprint(sim)

    sim.loadScene(history.undo(sim.snapshot())!.scene)
    expect(sim.world.getBody(added)).toBeUndefined()

    sim.loadScene(history.redo(sim.snapshot())!.scene)
    expect(sim.world.getBody(added)).toBeDefined()
    expect(fingerprint(sim)).toBe(afterEdit)
  })

  it('survives a long chain of edits and undos', () => {
    const sim = new Sim(quiet(), scene())
    const history = new History()
    const ids: string[] = []
    for (let i = 0; i < 12; i++) {
      history.push(sim.snapshot(), `add ${i}`)
      ids.push(sim.addBody({
        shape: { kind: 'circle', radius: 0.2 }, position: { x: i * 0.5, y: 8 },
      }))
      sim.play()
      for (let s = 0; s < 5; s++) sim.stepOnce()
    }
    expect(sim.stats().bodyCount).toBe(17)

    for (let i = 0; i < 12; i++) {
      const entry = history.undo(sim.snapshot())
      expect(entry, `undo ${i}`).not.toBeNull()
      sim.loadScene(entry!.scene)
    }
    expect(sim.stats().bodyCount).toBe(5)
    expect(history.canUndo).toBe(false)
    for (const id of ids) expect(sim.world.getBody(id)).toBeUndefined()

    // And all twelve redos take it back.
    for (let i = 0; i < 12; i++) sim.loadScene(history.redo(sim.snapshot())!.scene)
    expect(sim.stats().bodyCount).toBe(17)
  })
})

describe('the snapshot itself', () => {
  it('keeps the §3 state block, which is what makes the restore exact', () => {
    const sim = new Sim(quiet(), scene())
    sim.play()
    for (let i = 0; i < 100; i++) sim.stepOnce()
    const snap = sim.snapshot()
    expect(snap.state).toBeDefined()
    expect(snap.state?.steps).toBe(100)
    expect(snap.state?.warmStart).toBeDefined()
    expect(snap.state?.touching).toBeDefined()
    expect(snap.name).toBe('history-test')
  })

  it('is a value, not a view into the live world', () => {
    const sim = new Sim(quiet(), scene())
    const snap = sim.snapshot()
    const y = snap.state?.bodies[1].cy
    sim.play()
    for (let i = 0; i < 60; i++) sim.stepOnce()
    // Stepping the world must not have changed the snapshot under the history stack's feet.
    expect(snap.state?.bodies[1].cy).toBe(y)
  })
})
