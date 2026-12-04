/**
 * The inspector's round-trip through the core API, without a DOM.
 *
 * The inspector itself is a DOM class, so what is tested here is the *conversion and wake
 * contract* it relies on: every property §5 names, written through `editBody` and read back
 * through `getBody`, plus the two things that are easy to get wrong —
 *
 *  - the mass ⇄ density conversion, because `inspector-mass` takes kilograms and the core stores
 *    a density (§2, kg/m²), so the box is lying unless `mass / area` round-trips;
 *  - the **wake**, because an edit to a sleeping body that does not wake it stores a value the
 *    integrator never reads, and the body sits there ignoring the user (D007).
 *
 * The §5 MUST list is: position, velocity, angle, mass or density, restitution, friction, the
 * static flag, the sensor flag, and tags. Each has a case below.
 */
import { describe, expect, it } from 'vitest'
import type { Scene } from '../../src/core'
import { createWorldImpl, loadSceneImpl } from '../../src/core'
import { shapeArea } from '../../src/app/geom'
import { Sim } from '../../src/app/sim'

const DEG = 180 / Math.PI

const world1 = () => {
  const world = createWorldImpl()
  const id = world.addBody({
    id: 'subject',
    shape: { kind: 'box', width: 2, height: 0.5 },
    position: { x: 1, y: 2 },
    density: 1,
  })
  return { world, id }
}

describe('every §5 inspector property round-trips through editBody', () => {
  it('position, as the body origin', () => {
    const { world, id } = world1()
    expect(world.editBody(id, { position: { x: -3.25, y: 7.5 } })).toBe(true)
    const b = world.getBody(id)
    expect(b?.position.x).toBeCloseTo(-3.25, 12)
    expect(b?.position.y).toBeCloseTo(7.5, 12)
  })

  it('angle, which the UI shows in degrees', () => {
    const { world, id } = world1()
    const degrees = 37.5
    world.editBody(id, { angle: degrees / DEG })
    expect((world.getBody(id)?.angle ?? 0) * DEG).toBeCloseTo(degrees, 10)
  })

  it('position after an angle, so the origin conversion uses the new rotation', () => {
    // `editBody` applies the angle before the position deliberately: the origin → centre-of-mass
    // conversion rotates by it. Setting both in one call must land the origin where asked.
    const { world, id } = world1()
    world.editBody(id, { angle: 1.1, position: { x: 4, y: -2 } })
    const b = world.getBody(id)
    expect(b?.angle).toBeCloseTo(1.1, 12)
    expect(b?.position.x).toBeCloseTo(4, 10)
    expect(b?.position.y).toBeCloseTo(-2, 10)
  })

  it('velocity and angular velocity', () => {
    const { world, id } = world1()
    world.editBody(id, { velocity: { x: 3, y: -4 }, angularVelocity: 2.5 })
    const b = world.getBody(id)
    expect(b?.velocity).toEqual({ x: 3, y: -4 })
    expect(b?.angularVelocity).toBe(2.5)
  })

  it('mass, via the density conversion the inspector performs', () => {
    const { world, id } = world1()
    const shape = { kind: 'box' as const, width: 2, height: 0.5 }
    const area = shapeArea(shape)
    expect(area).toBe(1)

    for (const wanted of [0.25, 1, 7.5, 1000]) {
      world.editBody(id, { density: wanted / area })
      expect(world.getBody(id)?.mass).toBeCloseTo(wanted, 9)
    }
  })

  it('mass conversion holds for a shape whose area is not 1', () => {
    const world = createWorldImpl()
    const shape = { kind: 'circle' as const, radius: 0.37 }
    const id = world.addBody({ shape, position: { x: 0, y: 0 } })
    const wanted = 12.5
    world.editBody(id, { density: wanted / shapeArea(shape) })
    expect(world.getBody(id)?.mass).toBeCloseTo(wanted, 9)
  })

  it('restitution and friction, read back through the §3 state block', () => {
    // §2's `BodyState` reports neither, so the inspector reads the *resolved* numbers out of
    // `serialize().state.bodies[i]` — which is also where a `setMaterial` rule's change shows up.
    const { world, id } = world1()
    world.editBody(id, { restitution: 0.75, friction: 1.25 })
    const scene = world.serialize()
    const index = (scene.bodies ?? []).findIndex(d => d.id === id)
    expect(scene.state?.bodies[index].restitution).toBe(0.75)
    expect(scene.state?.bodies[index].friction).toBe(1.25)
  })

  it('the static flag, in both directions, with mass following it', () => {
    const { world, id } = world1()
    expect(Number.isFinite(world.getBody(id)?.mass)).toBe(true)

    world.editBody(id, { static: true })
    expect(world.getBody(id)?.mass).toBe(Infinity)
    expect(world.getBody(id)?.inertia).toBe(Infinity)

    world.editBody(id, { static: false })
    expect(Number.isFinite(world.getBody(id)?.mass)).toBe(true)
    expect(world.getBody(id)?.mass).toBeCloseTo(1, 9)
  })

  it('the sensor flag, which only the serialized desc reports', () => {
    const { world, id } = world1()
    world.editBody(id, { sensor: true })
    expect((world.serialize().bodies ?? []).find(d => d.id === id)?.sensor).toBe(true)
    world.editBody(id, { sensor: false })
    expect((world.serialize().bodies ?? []).find(d => d.id === id)?.sensor).toBeUndefined()
  })

  it('tags, which rules match on', () => {
    const { world, id } = world1()
    world.editBody(id, { tags: ['ball', 'scoring'] })
    expect(world.getBody(id)?.tags).toEqual(['ball', 'scoring'])
    world.editBody(id, { tags: [] })
    expect(world.getBody(id)?.tags).toEqual([])
  })

  it('refuses an unknown id rather than throwing', () => {
    const { world } = world1()
    expect(world.editBody('nope', { angle: 1 })).toBe(false)
  })
})

describe('an inspector edit ignores junk per field and reports it', () => {
  it('drops a non-finite value and keeps the rest of the patch', () => {
    const { world, id } = world1()
    const before = world.getBody(id)!
    world.editBody(id, {
      position: { x: NaN, y: 1 },
      angle: Infinity,
      velocity: { x: 5, y: 5 },
    } as never)
    const after = world.getBody(id)!
    // The bad fields were not stored…
    expect(after.position).toEqual(before.position)
    expect(after.angle).toBe(before.angle)
    // …the good one was…
    expect(after.velocity).toEqual({ x: 5, y: 5 })
    // …and the complaint went to `diagnostics()`, not the console (§7.3).
    expect(world.diagnostics().length).toBeGreaterThan(0)
  })

  it('never throws on a density that would be non-positive', () => {
    // `recomputeMass` throws `RangeError` on a non-positive density, caught into `diagnostics()`.
    // The inspector refuses a zero or negative mass before it gets here; this asserts the floor
    // under that, so a path that bypassed the UI check still cannot crash the app.
    const { world, id } = world1()
    expect(() => world.editBody(id, { density: 0 })).not.toThrow()
    expect(() => world.editBody(id, { density: -5 })).not.toThrow()
    expect(Number.isFinite(world.getBody(id)?.mass)).toBe(true)
    expect(world.getBody(id)!.mass).toBeGreaterThan(0)
  })
})

describe('an inspector edit wakes the body (D007)', () => {
  const settled = (): Sim => {
    const scene: Scene = {
      version: 1,
      world: { gravity: { x: 0, y: -9.81 }, fixedTimeStep: 1 / 60, seed: 0 },
      bodies: [
        {
          id: 'ground', shape: { kind: 'box', width: 20, height: 1 },
          position: { x: 0, y: -0.5 }, static: true, friction: 0.6, restitution: 0,
        },
        {
          id: 'subject', shape: { kind: 'box', width: 1, height: 1 },
          position: { x: 0, y: 0.5 }, friction: 0.6, restitution: 0,
        },
        {
          id: 'neighbour', shape: { kind: 'box', width: 1, height: 1 },
          position: { x: 0, y: 1.499 }, friction: 0.6, restitution: 0,
        },
      ],
    }
    const sim = new Sim(
      { onDiagnostics: () => {}, onWorldChanged: () => {}, onEvent: () => {} }, scene)
    sim.play()
    for (let i = 0; i < 600; i++) sim.stepOnce()
    return sim
  }

  const edits: [string, Parameters<Sim['editBody']>[1]][] = [
    ['a velocity', { velocity: { x: 2, y: 0 } }],
    ['a position', { position: { x: 1, y: 0.5 } }],
    ['an angle', { angle: 0.2 }],
    ['an angular velocity', { angularVelocity: 1 }],
    ['a restitution', { restitution: 0.9 }],
    ['a friction', { friction: 0.1 }],
    ['a density', { density: 3 }],
    ['the static flag', { static: true }],
    ['the sensor flag', { sensor: true }],
    ['tags', { tags: ['x'] }],
  ]

  for (const [label, edit] of edits) {
    it(`wakes it after editing ${label}`, () => {
      const sim = settled()
      expect(sim.world.getBody('subject')?.asleep,
             'the body should be asleep before the edit').toBe(true)
      sim.editBody('subject', edit)
      // Not "the flag was cleared" — `editBody` must leave the body *integrable*, which means
      // the next step has to actually move it when it should.
      expect(sim.world.getBody('subject')?.asleep).toBe(false)
    })
  }

  it('wakes the neighbour too when the pose changes, so a stack cannot hang in mid-air', () => {
    const sim = settled()
    expect(sim.world.getBody('neighbour')?.asleep).toBe(true)
    sim.editBody('subject', { position: { x: 5, y: 0.5 } })
    // The box that was resting on it has lost its support; if it stayed asleep it would float.
    expect(sim.world.getBody('neighbour')?.asleep).toBe(false)
  })

  it('wakes the neighbour on a delete', () => {
    const sim = settled()
    sim.removeBody('subject')
    expect(sim.world.getBody('neighbour')?.asleep).toBe(false)
    expect(sim.shapeOf('subject')).toBeUndefined()
  })

  it('actually moves after a velocity edit, not just clears a flag', () => {
    const sim = settled()
    const before = sim.world.getBody('subject')!.position.x
    sim.editBody('subject', { velocity: { x: 4, y: 0 } })
    for (let i = 0; i < 10; i++) sim.stepOnce()
    expect(sim.world.getBody('subject')!.position.x).toBeGreaterThan(before + 0.1)
  })
})

describe('the resolved material read the inspector uses', () => {
  it('reports what a setMaterial rule changed, not what the desc said', () => {
    const scene: Scene = {
      version: 1,
      materials: { slick: { density: 1, restitution: 0, friction: 0.01 } },
      bodies: [
        {
          id: 'floor', shape: { kind: 'box', width: 20, height: 1 },
          position: { x: 0, y: -0.5 }, static: true, tags: ['floor'], restitution: 0,
        },
        {
          // **No explicit `friction`.** `resolveMaterial` is per field with the body override
          // first, so a body carrying `friction: 0.9` is immune to a `setMaterial` rule — the
          // rule writes the desc's `material` key and the override still wins. That is the
          // behaviour the next test pins, and it is why `materials.ts` prefers a scene material's
          // *name* over inline numbers when it can.
          id: 'ball', shape: { kind: 'circle', radius: 0.4 }, position: { x: 0, y: 2 },
          restitution: 0, tags: ['ball'],
        },
      ],
      rules: [{
        id: 'slicken',
        when: { event: 'contact', a: 'ball', b: 'floor' },
        then: [{ do: 'setMaterial', target: 'a', material: 'slick' }],
      }],
    }
    const world = loadSceneImpl(scene)
    for (let i = 0; i < 120; i++) world.step()

    const out = world.serialize()
    const index = (out.bodies ?? []).findIndex(d => d.id === 'ball')
    expect(out.state?.bodies[index].friction).toBeCloseTo(0.01, 12)
    // The authored desc carries only the material name; the *number* lives in the state block,
    // which is why the inspector reads its restitution and friction from there.
    expect((out.bodies ?? [])[index].material).toBe('slick')
    expect((out.bodies ?? [])[index].friction).toBeUndefined()
  })

  it('is what Sim.materialOf returns', () => {
    const sim = new Sim(
      { onDiagnostics: () => {}, onWorldChanged: () => {}, onEvent: () => {} },
      {
        version: 1,
        bodies: [{
          id: 'x', shape: { kind: 'circle', radius: 1 }, position: { x: 0, y: 0 },
          density: 2.5, restitution: 0.4, friction: 0.8,
        }],
      },
    )
    expect(sim.materialOf('x')).toEqual({ density: 2.5, restitution: 0.4, friction: 0.8 })
    expect(sim.materialOf('nope')).toBeNull()
  })
})
