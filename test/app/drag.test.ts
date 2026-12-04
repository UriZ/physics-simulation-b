/**
 * The §5 MUST mouse drag, which the brief names as one of the two requirements most often faked.
 *
 * The requirement is that the drag is a *physical constraint*, not a position assignment, so the
 * dragged body still collides with the world and shoves other bodies around. That is testable
 * without a browser, because `Sim` is DOM-free: it touches `performance.now` (a Node global) and
 * nothing else outside `src/core` and `src/app`.
 *
 * The four properties below are the ones that distinguish a constraint from a teleport:
 *
 *  1. **No teleport.** The dragged body's per-step displacement stays bounded by something
 *     physical even when the cursor is slammed a long way away in one frame. A position
 *     assignment would move it the whole distance in one step.
 *  2. **It transmits force.** Dragging the bottom box of a stack changes the *other* boxes'
 *     velocities — the stack is pushed over — which only happens if the solver sees the drag.
 *  3. **It still collides.** Dragging a body into a static wall does not put it through the wall.
 *  4. **It wakes a sleeper.** A grab on a settled body has to wake it, or the body ignores the
 *     mouse and it reads as broken physics (D007).
 *
 * `Sim` is driven here with explicit sub-steps rather than real time, so the test is
 * deterministic: `stepOnce()` is `world.step()` with no argument, which is exactly one fixed
 * sub-step.
 */
import { describe, expect, it } from 'vitest'
import type { Scene, SimEvent } from '../../src/core'
import { DRAG_STIFFNESS_HZ, Sim } from '../../src/app/sim'

const quietCallbacks = () => ({
  onDiagnostics: () => {},
  onWorldChanged: () => {},
  onEvent: (_e: SimEvent) => {},
})

/** Ground plus `n` unit boxes stacked on it, which is `02-stack` in miniature. */
function stackScene(n: number): Scene {
  const bodies: Scene['bodies'] = [{
    id: 'ground',
    shape: { kind: 'box', width: 30, height: 1 },
    position: { x: 0, y: -0.5 },
    static: true,
    friction: 0.6,
    // §2 combines restitution as `max(ea, eb)`, so a floor that is meant to be dead needs its
    // own zero (`factory/state/TRAPS.md`, T012).
    restitution: 0,
  }]
  for (let i = 0; i < n; i++) {
    bodies.push({
      id: `b${i}`,
      shape: { kind: 'box', width: 1, height: 1 },
      // 0.999 rather than 1.0 so the stack starts in light contact rather than falling into it.
      position: { x: 0, y: 0.5 + i * 0.999 },
      friction: 0.6,
      restitution: 0,
      density: 1,
    })
  }
  return {
    version: 1,
    name: 'stack-test',
    world: { gravity: { x: 0, y: -9.81 }, fixedTimeStep: 1 / 60, seed: 0 },
    bodies,
  }
}

const settle = (sim: Sim, steps: number): void => {
  sim.play()
  for (let i = 0; i < steps; i++) sim.stepOnce()
}

describe('the drag constraint', () => {
  it('builds a real joint rather than writing a position', () => {
    const sim = new Sim(quietCallbacks(), stackScene(1))
    const before = sim.world.serialize().joints?.length ?? 0
    expect(sim.beginDrag('b0', { x: 0, y: 0.5 })).toBe(true)
    // The constraint is created immediately, not on the first step, so a grab is visible to the
    // solver on the very next sub-step.
    expect(sim.world.serialize().joints?.length ?? 0).toBe(before + 1)

    const joint = (sim.world.serialize().joints ?? []).at(-1)
    expect(joint?.kind).toBe('distance')
    expect(joint?.a).toBe('b0')
    expect(joint?.b).toBeNull()
    // Soft, not rigid: §2 says an omitted stiffness *is* rigidity, and a rigid joint to the
    // cursor would be a teleport with extra steps.
    expect(joint?.kind === 'distance' ? joint.stiffness : undefined).toBe(DRAG_STIFFNESS_HZ)

    sim.releaseDrag()
    expect(sim.world.serialize().joints?.length ?? 0).toBe(before)
  })

  it('does not teleport: per-step displacement stays physically plausible', () => {
    const sim = new Sim(quietCallbacks(), stackScene(1))
    settle(sim, 60)

    sim.beginDrag('b0', { x: 0, y: 0.5 })
    // The cursor is thrown 20 m away in a single frame — the exact gesture a teleporting
    // implementation would follow instantly.
    sim.moveDrag({ x: 20, y: 0.5 })

    let maxDelta = 0
    let previous = sim.world.getBody('b0')?.position.x ?? 0
    for (let i = 0; i < 120; i++) {
      sim.stepOnce()
      const x = sim.world.getBody('b0')?.position.x ?? 0
      maxDelta = Math.max(maxDelta, Math.abs(x - previous))
      previous = x
    }

    // A teleport shows a single step of ~20 m; this shows 0.308 m, which is the clamped
    // spring's terminal speed of 18.5 m/s (`DRAG_MAX_PULL`). The bound is generous against the
    // measurement on purpose — it is testing "not a teleport", not pinning a tuning constant.
    expect(maxDelta).toBeLessThan(0.5)
    // And the uncapped version measured 4.85 m in one step, so the margin is 10x either way.
    expect(maxDelta).toBeGreaterThan(0)
    // And it must actually be dragging, not merely failing to teleport.
    expect(previous).toBeGreaterThan(1)
  })

  it('pushes the rest of the stack over: the drag transmits force through contacts', () => {
    const sim = new Sim(quietCallbacks(), stackScene(5))
    settle(sim, 180)

    // Everything is at rest (and probably asleep) before the grab.
    const quiet = sim.world.bodies()
      .filter(b => b.id !== 'ground')
      .every(b => Math.hypot(b.velocity.x, b.velocity.y) < 0.05)
    expect(quiet, 'the stack should settle before the drag').toBe(true)

    const top = sim.world.getBody('b4')
    expect(top).toBeDefined()
    const topXBefore = top?.position.x ?? 0

    // Grab the box at the *bottom* and pull it out sideways.
    sim.beginDrag('b0', { x: 0, y: 0.5 })
    let moved = 0
    for (let i = 0; i < 90; i++) {
      moved += 0.04
      sim.moveDrag({ x: moved, y: 0.5 })
      sim.stepOnce()
    }

    const others = sim.world.bodies().filter(b => b.id !== 'ground' && b.id !== 'b0')
    const disturbed = others.filter(b => Math.hypot(b.velocity.x, b.velocity.y) > 0.05)
    expect(disturbed.length,
           'dragging the bottom box must disturb the boxes above it').toBeGreaterThan(0)

    // And the disturbance is a real displacement, not just a velocity blip.
    const topXAfter = sim.world.getBody('b4')?.position.x ?? 0
    expect(Math.abs(topXAfter - topXBefore)).toBeGreaterThan(0.05)
  })

  it('still collides with the world while being dragged', () => {
    const scene = stackScene(1)
    scene.bodies?.push({
      id: 'wall',
      shape: { kind: 'box', width: 1, height: 6 },
      position: { x: 4, y: 3 },
      static: true,
      friction: 0.5,
      restitution: 0,
    })
    const sim = new Sim(quietCallbacks(), scene)
    settle(sim, 60)

    sim.beginDrag('b0', { x: 0, y: 0.5 })
    // Pull hard *through* the wall.
    sim.moveDrag({ x: 12, y: 0.5 })
    for (let i = 0; i < 240; i++) sim.stepOnce()

    const x = sim.world.getBody('b0')?.position.x ?? 0
    // The wall's left face is at x = 3.5 and the box is 1 m wide, so a body that respects the
    // wall cannot get its centre past 3.0 by more than the solver's allowed overlap. Measured at
    // 3.005 here, and the same gesture also stops at walls 0.3, 0.1 and 0.05 m thick — the
    // core's speculative contacts cover the clamped drag speed.
    expect(x).toBeLessThan(3.1)
    expect(x).toBeGreaterThan(2)
  })

  it('wakes a sleeping body on the grab', () => {
    const sim = new Sim(quietCallbacks(), stackScene(3))
    settle(sim, 600)

    const asleep = sim.world.bodies().filter(b => b.asleep)
    expect(asleep.length, 'the stack should be asleep after 10 s').toBeGreaterThan(0)

    const target = asleep[0].id
    sim.beginDrag(target, sim.world.getBody(target)!.position)
    // `addJoint` wakes both ends inside the core (D007); the point of the test is that the app
    // does not have to remember to, and that it has not bypassed the path that does.
    expect(sim.world.getBody(target)?.asleep).toBe(false)
  })

  it('refuses a body that is not in the world, and survives one destroyed mid-drag', () => {
    const sim = new Sim(quietCallbacks(), stackScene(2))
    expect(sim.beginDrag('nope', { x: 0, y: 0 })).toBe(false)

    expect(sim.beginDrag('b1', { x: 0, y: 1.5 })).toBe(true)
    sim.removeBody('b1')
    // The joint went with the body (`remapBodyIndices`), and the next step must not reach for it.
    expect(() => {
      for (let i = 0; i < 10; i++) sim.stepOnce()
    }).not.toThrow()
    expect(sim.dragging).toBeNull()
  })

  it('repositions a static body instead of constraining it', () => {
    const sim = new Sim(quietCallbacks(), stackScene(1))
    settle(sim, 60)
    const before = sim.world.serialize().joints?.length ?? 0

    expect(sim.beginDrag('ground', { x: 0, y: -0.5 })).toBe(true)
    // A static body has zero inverse mass, so a constraint impulse does literally nothing; the
    // app moves it through `editBody` instead. No joint is created.
    expect(sim.world.serialize().joints?.length ?? 0).toBe(before)

    sim.moveDrag({ x: 2, y: -0.5 })
    sim.stepOnce()
    expect(sim.world.getBody('ground')?.position.x).toBeCloseTo(2, 6)
    // And the box resting on it must have been woken, or it would hang in mid-air.
    expect(sim.world.getBody('b0')?.asleep).toBe(false)
  })

  it('reports the fixed timestep, which the contact-marker lag is derived from', () => {
    const sim = new Sim(quietCallbacks(), stackScene(1))
    expect(sim.timeStep).toBeCloseTo(1 / 60, 15)

    // A scene may set its own, and `lag = speed * h` has to follow it rather than assume 1/60.
    const slow = stackScene(1)
    slow.world = { gravity: { x: 0, y: -9.81 }, fixedTimeStep: 1 / 240, seed: 0 }
    sim.loadScene(slow)
    expect(sim.timeStep).toBeCloseTo(1 / 240, 15)
  })

  it('places the contact marker exactly one sub-step of travel behind a rolling body', () => {
    // Reproducing the mechanism rather than trusting it: `contacts()` returns prepare-time
    // geometry (pipeline step 8), and nothing afterwards updates it because the position pass
    // moves bodies, not points. So the lag is the identity `speed * fixedTimeStep` — not a fuzzy
    // bound. This is what the overlay's hint line tells the user, so it had better be true.
    const scene: Scene = {
      version: 1,
      world: { gravity: { x: 0, y: -9.81 }, fixedTimeStep: 1 / 60, seed: 0 },
      bodies: [
        { id: 'g', shape: { kind: 'box', width: 400, height: 1 }, position: { x: 0, y: -0.5 },
          static: true, friction: 0.6, restitution: 0 },
        { id: 'c', shape: { kind: 'circle', radius: 0.5 }, position: { x: 0, y: 0.5 },
          velocity: { x: 6, y: 0 }, angularVelocity: -12, friction: 0.6, restitution: 0 },
      ],
    }
    const sim = new Sim(quietCallbacks(), scene)
    settle(sim, 120)

    let worst = 0, atSpeed = 0
    for (let i = 0; i < 200; i++) {
      sim.stepOnce()
      const b = sim.world.getBody('c')!
      for (const c of sim.contacts()) {
        if (!c.live || (c.a !== 'c' && c.b !== 'c')) continue
        // Where the contact point is *now*: directly beneath the circle's centre.
        const lag = Math.hypot(c.point.x - b.position.x, c.point.y - (b.position.y - 0.5))
        if (lag > worst) { worst = lag; atSpeed = Math.hypot(b.velocity.x, b.velocity.y) }
      }
    }
    expect(atSpeed).toBeGreaterThan(1)
    // Measured 10.00 cm at 6.00 m/s against 6/60 = 10.00 cm. One sub-step, to within rounding.
    expect(worst).toBeCloseTo(atSpeed * sim.timeStep, 3)
  })

  it('reports travel so the UI can say what the constraint achieved', () => {
    const sim = new Sim(quietCallbacks(), stackScene(1))
    settle(sim, 60)
    expect(sim.dragTravel()).toBe(0)
    sim.beginDrag('b0', { x: 0, y: 0.5 })
    sim.moveDrag({ x: 3, y: 0.5 })
    for (let i = 0; i < 90; i++) sim.stepOnce()
    expect(sim.dragTravel()).toBeGreaterThan(0.5)
  })
})

describe('Sim lifecycle', () => {
  it('injects a clock, so stepTimeMs is a real measurement and not ADR-012\'s zero', () => {
    const sim = new Sim(quietCallbacks(), stackScene(20))
    sim.play()
    // One sub-step of a 20-box stack is not free, so a real clock must report above zero. This
    // is the test that would have caught a forgotten `clock:` injection.
    let best = 0
    for (let i = 0; i < 30; i++) {
      sim.stepOnce()
      best = Math.max(best, sim.stats().stepTimeMs)
    }
    expect(best).toBeGreaterThan(0)
  })

  it('reset returns to the initial state, including velocities', () => {
    const sim = new Sim(quietCallbacks(), stackScene(3))
    settle(sim, 120)
    expect(sim.stats().steps).toBe(120)

    sim.reset()
    expect(sim.stats().steps).toBe(0)
    const b = sim.world.getBody('b2')
    expect(b?.position.y).toBeCloseTo(0.5 + 2 * 0.999, 12)
    expect(b?.velocity.y).toBe(0)
  })

  it('re-baselines reset while paused at step 0, and stops once the sim has run', () => {
    const sim = new Sim(quietCallbacks(), stackScene(1))
    // Built while paused: the baseline moves, so a reset keeps the work.
    const added = sim.addBody({
      shape: { kind: 'circle', radius: 0.3 }, position: { x: 2, y: 4 },
    })
    expect(added).not.toBe('')
    sim.baseline()
    sim.reset()
    expect(sim.world.getBody(added)).toBeDefined()

    // After stepping, an edit no longer redefines "initial state".
    settle(sim, 30)
    const late = sim.addBody({
      shape: { kind: 'circle', radius: 0.3 }, position: { x: -2, y: 4 },
    })
    sim.baseline()
    sim.reset()
    expect(sim.world.getBody(late)).toBeUndefined()
    expect(sim.world.getBody(added)).toBeDefined()
  })

  it('keeps the shape mirror in step with rule-spawned bodies', () => {
    const scene = stackScene(1)
    scene.bodies?.push({
      id: 'pad',
      shape: { kind: 'box', width: 2, height: 0.2 },
      position: { x: 0, y: 0.05 },
      static: true,
      tags: ['pad'],
    })
    scene.rules = [{
      id: 'spawner',
      when: { event: 'interval', everySeconds: 0.05 },
      then: [{ do: 'spawn', body: { shape: { kind: 'circle', radius: 0.1 }, position: { x: 0, y: 5 } } }],
    }]
    const sim = new Sim(quietCallbacks(), scene)
    settle(sim, 30)

    // Bodies the app never added itself must still have a known shape, or they are invisible and
    // unpickable. The mirror is re-synced from `serialize()` once per frame when it goes stale.
    const spawned = sim.world.bodies().filter(b => !['ground', 'b0', 'pad'].includes(b.id))
    expect(spawned.length).toBeGreaterThan(0)
    for (const b of spawned) expect(sim.shapeOf(b.id)).toBeDefined()
  })

  it('picks the topmost body under a point and nothing at all off-body', () => {
    const sim = new Sim(quietCallbacks(), stackScene(3))
    expect(sim.pick({ x: 0, y: 0.5 })).toBe('b0')
    expect(sim.pick({ x: 0, y: 2.4 })).toBe('b2')
    expect(sim.pick({ x: 14, y: 8 })).toBeNull()
    // The slop lets a click just outside a body still hit it.
    expect(sim.pick({ x: 0.52, y: 0.5 })).toBeNull()
    expect(sim.pick({ x: 0.52, y: 0.5 }, 0.05)).toBe('b0')
  })

  it('does not let a slopped hit on a higher body beat an exact hit on a lower one', () => {
    // The regression this pins was found in a real browser, not here: on `02-stack` zoomed to
    // fit, `PICK_SLOP_PX` of 4 converts to 0.31 m, which is larger than the 0.5 m boxes' half
    // height — so the box *above* the click matched on slop, and being topmost it won. Clicking
    // the exact centre of every box selected the one above it.
    const sim = new Sim(quietCallbacks(), stackScene(5))
    const slop = 0.4   // larger than half a 1 m box: the pathological case
    for (let i = 0; i < 5; i++) {
      const centre = sim.world.getBody(`b${i}`)!.position
      expect(sim.pick(centre, slop), `clicking b${i}'s centre`).toBe(`b${i}`)
    }
    // And the slop still does its job where nothing contains the point exactly.
    expect(sim.pick({ x: 0, y: 5.3 }, slop)).toBe('b4')
    expect(sim.pick({ x: 0, y: 9 }, slop)).toBeNull()
  })

  it('tracks the sensor flag, which §2 BodyState does not report', () => {
    const sim = new Sim(quietCallbacks(), stackScene(1))
    const id = sim.addBody({
      shape: { kind: 'box', width: 1, height: 1 }, position: { x: 5, y: 1 }, sensor: true,
    })
    expect(sim.isSensor(id)).toBe(true)
    expect(sim.isSensor('b0')).toBe(false)
    sim.editBody(id, { sensor: false })
    expect(sim.isSensor(id)).toBe(false)
  })

  it('reports live contacts with a unit normal, from whichever source the core offers', () => {
    const sim = new Sim(quietCallbacks(), stackScene(2))
    // 20 sub-steps, not 90: `WorldInternal.contacts()` reads the solver's constraint array, and a
    // sleeping island produces no constraints at all — so a settled stack correctly reports zero
    // contacts and the markers vanish. `SLEEP.timeToSleep` is 0.5 s, i.e. 31 sub-steps.
    settle(sim, 20)
    const contacts = sim.contacts()
    expect(contacts.length).toBeGreaterThan(0)
    for (const c of contacts) {
      expect(Number.isFinite(c.point.x) && Number.isFinite(c.point.y)).toBe(true)
      expect(Math.hypot(c.normal.x, c.normal.y)).toBeCloseTo(1, 6)
      // `live` distinguishes a solver constraint from a touching-but-asleep pair; with the
      // core's `contacts()` present, an awake pile's contacts are all live.
      expect(c.live).toBe(sim.contactsAreLive)
    }
  })

  it('does not replay loadScene\'s bodyAdded backlog as events (D030)', () => {
    // `loadScene` leaves a `bodyAdded` queued for every body it loaded and the bus delivers them
    // on the first step after the load. They are the initial population, not deltas: forwarding
    // them puts one line per body into the Events panel on every scene load, which for
    // `08-stress-300` is 303 lines and flushes everything useful out of a bounded log.
    const events: string[] = []
    const sim = new Sim({
      onDiagnostics: () => {},
      onWorldChanged: () => {},
      onEvent: e => { if (e.type === 'bodyAdded' || e.type === 'bodyRemoved') events.push(`${e.type} ${e.a}`) },
    }, stackScene(4))

    settle(sim, 3)
    expect(events, 'the five loaded bodies must not be reported as additions').toEqual([])

    // A body genuinely added afterwards still is.
    const id = sim.addBody({ shape: { kind: 'circle', radius: 0.2 }, position: { x: 3, y: 4 } })
    sim.stepOnce()
    expect(events).toEqual([`bodyAdded ${id}`])

    // And so is one a rule spawns, which is the case the mirror depends on.
    sim.removeBody(id)
    sim.stepOnce()
    expect(events).toContain(`bodyRemoved ${id}`)
  })

  it('reloading re-arms the backlog suppression rather than leaking it', () => {
    const events: string[] = []
    const sim = new Sim({
      onDiagnostics: () => {},
      onWorldChanged: () => {},
      onEvent: e => { if (e.type === 'bodyAdded') events.push(String(e.a)) },
    }, stackScene(2))
    settle(sim, 2)
    sim.loadScene(stackScene(3))
    settle(sim, 2)
    sim.reset()
    settle(sim, 2)
    expect(events).toEqual([])
  })

  it('draws sleeping contacts dimmed rather than hiding them', () => {
    // A settled pile has zero solver constraints — the pipeline drops a pair with no awake
    // dynamic side — while the touching set still holds every pair. Showing nothing there makes
    // correct engine behaviour look like a broken overlay, so those pairs come back as
    // `live: false` from the event mirror and the renderer dims them.
    const sim = new Sim(quietCallbacks(), stackScene(3))
    settle(sim, 20)
    const awake = sim.contacts()
    expect(awake.length).toBeGreaterThan(0)
    expect(awake.every(c => c.live)).toBe(true)

    settle(sim, 700)
    expect(sim.world.bodies().some(b => b.asleep), 'the pile should be asleep').toBe(true)
    const asleep = sim.contacts()
    expect(asleep.length, 'a sleeping pile must still show its contacts').toBeGreaterThan(0)
    expect(asleep.every(c => !c.live), 'and all of them as dormant').toBe(true)
    // No pair is reported twice, once live and once dormant.
    const keys = asleep.map(c => [c.a, c.b].sort().join('|'))
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('does not re-report diagnostics it has already surfaced', () => {
    const seen: string[][] = []
    const sim = new Sim({
      onDiagnostics: messages => seen.push(messages),
      onWorldChanged: () => {},
      onEvent: () => {},
    }, stackScene(1))

    // An unresolvable material: reported once, through `diagnostics()`, never the console.
    sim.addBody({
      shape: { kind: 'circle', radius: 0.2 }, position: { x: 0, y: 3 }, material: 'unobtainium',
    })
    const after = seen.flat().length
    expect(after).toBeGreaterThan(0)
    expect(seen.flat().some(m => m.includes('unobtainium'))).toBe(true)

    // `diagnostics()` is a cursorless read of the whole list, so without the app's own cursor
    // this would report the same message again on every step.
    settle(sim, 10)
    expect(seen.flat().length).toBe(after)
  })
})
