/**
 * The tool state machine, driven as data: a `Gesture` in, a §2 descriptor or a refusal out.
 *
 * Every descriptor built here is then handed to a real world, because "builds a plausible-looking
 * object" and "builds something the core accepts" are different claims and only the second one
 * matters. The core rejects a bad desc by returning `''` and recording a diagnostic (§7.3), so a
 * silently-rejected body would otherwise look exactly like a successful placement.
 */
import { describe, expect, it } from 'vitest'
import { createWorldImpl } from '../../src/core'
import { signedArea2 } from '../../src/app/geom'
import { DEFAULT_MATERIAL, findPreset, paletteFor, PRESETS } from '../../src/app/materials'
import type { Gesture, ToolId } from '../../src/app/tools'
import {
  bodyFromDrag, commitGesture, defaultSettings, fieldFromDrag, jointFromDrag, MIN_EXTENT,
  MIN_RADIUS, MIN_REGION, parseTags, regionFromDrag, shapeFromDrag,
} from '../../src/app/tools'

const gesture = (tool: ToolId, start: [number, number], end: [number, number],
                 pick: string | null = null, travelPx = 50): Gesture => ({
  tool,
  start: { x: start[0], y: start[1] },
  current: { x: end[0], y: end[1] },
  pick,
  travelPx,
})

const wood = findPreset(PRESETS, 'wood')

describe('shapeFromDrag', () => {
  it('builds a circle centred on the press with the radius out to the cursor', () => {
    const made = shapeFromDrag('circle', defaultSettings(), { x: 1, y: 2 }, { x: 4, y: 6 })
    expect(made?.shape).toEqual({ kind: 'circle', radius: 5 })
    expect(made?.position).toEqual({ x: 1, y: 2 })
  })

  it('builds a box corner to corner, positioned at its centre', () => {
    const made = shapeFromDrag('box', defaultSettings(), { x: -1, y: -1 }, { x: 3, y: 2 })
    expect(made?.shape).toEqual({ kind: 'box', width: 4, height: 3 })
    expect(made?.position).toEqual({ x: 1, y: 0.5 })
  })

  it('builds a box the same way when dragged up-left', () => {
    const made = shapeFromDrag('box', defaultSettings(), { x: 3, y: 2 }, { x: -1, y: -1 })
    expect(made?.shape).toEqual({ kind: 'box', width: 4, height: 3 })
    expect(made?.position).toEqual({ x: 1, y: 0.5 })
  })

  it('builds a counter-clockwise regular polygon with the requested side count', () => {
    const settings = { ...defaultSettings(), polygonSides: 7 }
    const made = shapeFromDrag('polygon', settings, { x: 0, y: 0 }, { x: 2, y: 0 })
    expect(made?.shape.kind).toBe('polygon')
    const points = made?.shape.kind === 'polygon' ? made.shape.points : []
    expect(points).toHaveLength(7)
    // §2 requires convex counter-clockwise; a clockwise list would be silently reversed by
    // `makeShape`, so the UI emitting the right winding is the UI's own invariant.
    expect(signedArea2(points)).toBeGreaterThan(0)
    // The first vertex points at the cursor, so the drag shows the orientation chosen.
    expect(points[0].x).toBeCloseTo(2, 10)
    expect(points[0].y).toBeCloseTo(0, 10)
  })

  it('refuses a drag below the minimum', () => {
    const s = defaultSettings()
    expect(shapeFromDrag('circle', s, { x: 0, y: 0 }, { x: MIN_RADIUS * 0.9, y: 0 })).toBeNull()
    expect(shapeFromDrag('box', s, { x: 0, y: 0 }, { x: 5, y: MIN_EXTENT * 0.9 })).toBeNull()
    expect(shapeFromDrag('polygon', s, { x: 0, y: 0 }, { x: 0, y: 0 })).toBeNull()
  })

  it('returns nothing for a non-create tool', () => {
    expect(shapeFromDrag('select', defaultSettings(), { x: 0, y: 0 }, { x: 9, y: 9 })).toBeNull()
    expect(shapeFromDrag('joint', defaultSettings(), { x: 0, y: 0 }, { x: 9, y: 9 })).toBeNull()
  })
})

describe('bodyFromDrag', () => {
  it('expands the material to explicit numbers, never a name', () => {
    const commit = bodyFromDrag(gesture('box', [0, 0], [2, 2]), defaultSettings(), wood)
    expect(commit.kind).toBe('body')
    if (commit.kind !== 'body') return
    expect(commit.desc.density).toBe(wood.density)
    expect(commit.desc.restitution).toBe(wood.restitution)
    expect(commit.desc.friction).toBe(wood.friction)
    // A `material` key naming an entry the live world's table does not have would resolve to the
    // §2 defaults and push a diagnostic — see `src/app/materials.ts`.
    expect(commit.desc.material).toBeUndefined()
  })

  it('carries the static, sensor and tag settings', () => {
    const settings = { ...defaultSettings(), createStatic: true, createSensor: true, tags: 'a, b b' }
    const commit = bodyFromDrag(gesture('circle', [0, 0], [1, 0]), settings, wood)
    if (commit.kind !== 'body') throw new Error('expected a body')
    expect(commit.desc.static).toBe(true)
    expect(commit.desc.sensor).toBe(true)
    expect(commit.desc.tags).toEqual(['a', 'b'])
  })

  it('omits the flags when they are off, so the saved scene stays minimal', () => {
    const commit = bodyFromDrag(gesture('circle', [0, 0], [1, 0]), defaultSettings(), wood)
    if (commit.kind !== 'body') throw new Error('expected a body')
    expect(commit.desc.static).toBeUndefined()
    expect(commit.desc.sensor).toBeUndefined()
    expect(commit.desc.tags).toBeUndefined()
  })

  it('distinguishes a click from a too-small drag in the message', () => {
    const click = bodyFromDrag(gesture('circle', [0, 0], [0, 0], null, 1), defaultSettings(), wood)
    expect(click.kind).toBe('none')
    expect(click.kind === 'none' ? click.reason : '').toContain('drag to size')

    const tiny = bodyFromDrag(gesture('circle', [0, 0], [0.01, 0], null, 40), defaultSettings(), wood)
    expect(tiny.kind === 'none' ? tiny.reason : '').toContain('too small')
  })

  it('produces descs the core actually accepts, for every create tool and side count', () => {
    const world = createWorldImpl()
    const tools: ToolId[] = ['circle', 'box', 'polygon']
    for (const tool of tools) {
      for (let sides = 3; sides <= 12; sides++) {
        const settings = { ...defaultSettings(), polygonSides: sides }
        const commit = bodyFromDrag(gesture(tool, [0, 0], [1.5, 1.1]), settings, wood)
        if (commit.kind !== 'body') throw new Error(`${tool} refused a 1.5 m drag`)
        const id = world.addBody(commit.desc)
        expect(id, `${tool}/${sides} rejected by the core`).not.toBe('')
        expect(world.getBody(id)?.mass).toBeGreaterThan(0)
      }
    }
    // Nothing was skipped into diagnostics behind our back.
    expect(world.diagnostics()).toEqual([])
  })
})

describe('regionFromDrag and fieldFromDrag', () => {
  it('builds a circular region from the press outwards', () => {
    const settings = { ...defaultSettings(), fieldRegion: 'circle' as const }
    expect(regionFromDrag(settings, { x: 1, y: 1 }, { x: 4, y: 5 }))
      .toEqual({ kind: 'circle', center: { x: 1, y: 1 }, radius: 5 })
  })

  it('normalises an aabb region whichever way it was dragged', () => {
    const settings = { ...defaultSettings(), fieldRegion: 'aabb' as const }
    const a = regionFromDrag(settings, { x: 3, y: 4 }, { x: -1, y: -2 })
    expect(a).toEqual({ kind: 'aabb', min: { x: -1, y: -2 }, max: { x: 3, y: 4 } })
  })

  it('ignores the drag entirely for a whole-world region', () => {
    const settings = { ...defaultSettings(), fieldRegion: 'all' as const }
    expect(regionFromDrag(settings, { x: 0, y: 0 }, { x: 0, y: 0 })).toEqual({ kind: 'all' })
  })

  it('refuses a region below the minimum', () => {
    const circle = { ...defaultSettings(), fieldRegion: 'circle' as const }
    expect(regionFromDrag(circle, { x: 0, y: 0 }, { x: MIN_REGION * 0.9, y: 0 })).toBeNull()
    const aabb = { ...defaultSettings(), fieldRegion: 'aabb' as const }
    expect(regionFromDrag(aabb, { x: 0, y: 0 }, { x: 5, y: 0.01 })).toBeNull()
  })

  it('aims a uniform field along the drag with the strength as its magnitude', () => {
    const settings = {
      ...defaultSettings(), fieldKind: 'uniform' as const, fieldRegion: 'all' as const,
      fieldStrength: 10,
    }
    const commit = fieldFromDrag(gesture('field', [0, 0], [0, -3]), settings)
    if (commit.kind !== 'field' || commit.desc.kind !== 'uniform') throw new Error('expected uniform')
    expect(commit.desc.force.x).toBeCloseTo(0, 10)
    expect(commit.desc.force.y).toBeCloseTo(-10, 10)
  })

  it('defaults a zero-length uniform drag to straight down rather than NaN', () => {
    const settings = {
      ...defaultSettings(), fieldKind: 'uniform' as const, fieldRegion: 'all' as const,
      fieldStrength: 4,
    }
    const commit = fieldFromDrag(gesture('field', [2, 2], [2, 2]), settings)
    if (commit.kind !== 'field' || commit.desc.kind !== 'uniform') throw new Error('expected uniform')
    // `toBeCloseTo`, not `toEqual`: an axis-aligned normalisation produces `-0` as readily as
    // `+0` and `Object.is` distinguishes them for a reason that has nothing to do with physics
    // (`factory/state/TRAPS.md`, T002).
    expect(commit.desc.force.x).toBeCloseTo(0, 12)
    expect(commit.desc.force.y).toBeCloseTo(-4, 12)
  })

  it('centres a radial field on the region it was dragged', () => {
    const settings = {
      ...defaultSettings(), fieldKind: 'radial' as const, fieldRegion: 'circle' as const,
      fieldStrength: 30, fieldFalloff: 'inverseSquare' as const,
    }
    const commit = fieldFromDrag(gesture('field', [5, -2], [8, -2]), settings)
    if (commit.kind !== 'field' || commit.desc.kind !== 'radial') throw new Error('expected radial')
    expect(commit.desc.center).toEqual({ x: 5, y: -2 })
    expect(commit.desc.strength).toBe(30)
    expect(commit.desc.falloff).toBe('inverseSquare')
  })

  it('clamps a drag coefficient to non-negative', () => {
    const settings = {
      ...defaultSettings(), fieldKind: 'drag' as const, fieldRegion: 'all' as const,
      fieldStrength: -5,
    }
    const commit = fieldFromDrag(gesture('field', [0, 0], [1, 1]), settings)
    if (commit.kind !== 'field' || commit.desc.kind !== 'drag') throw new Error('expected drag')
    expect(commit.desc.linear).toBe(0)
  })

  it('produces fields the core accepts', () => {
    const world = createWorldImpl()
    for (const fieldKind of ['uniform', 'radial', 'drag'] as const) {
      for (const fieldRegion of ['all', 'aabb', 'circle'] as const) {
        const settings = { ...defaultSettings(), fieldKind, fieldRegion, fieldStrength: 12 }
        const commit = fieldFromDrag(gesture('field', [0, 0], [3, 2]), settings)
        if (commit.kind !== 'field') throw new Error(`${fieldKind}/${fieldRegion} refused`)
        expect(world.addField(commit.desc), `${fieldKind}/${fieldRegion}`).not.toBe('')
      }
    }
    expect(world.diagnostics()).toEqual([])
  })
})

describe('jointFromDrag', () => {
  const twoBodies = () => {
    const world = createWorldImpl()
    world.addBody({ shape: { kind: 'box', width: 1, height: 1 }, position: { x: 0, y: 0 }, id: 'a' })
    world.addBody({ shape: { kind: 'box', width: 1, height: 1 }, position: { x: 3, y: 0 }, id: 'b' })
    return world
  }

  it('refuses a drag that did not start on a body', () => {
    const commit = jointFromDrag(gesture('joint', [0, 0], [3, 0], null), defaultSettings(), 'b')
    expect(commit.kind).toBe('none')
  })

  it('refuses a joint from a body to itself', () => {
    const commit = jointFromDrag(gesture('joint', [0, 0], [0.2, 0], 'a'), defaultSettings(), 'a')
    expect(commit.kind).toBe('none')
  })

  it('omits stiffness entirely for a rigid distance joint', () => {
    // §2: an omitted `stiffness` *is* rigidity — a different solver path, not a stiff spring.
    // Emitting `stiffness: 0` would be read as a soft joint at 0 Hz.
    const commit = jointFromDrag(gesture('joint', [0, 0], [3, 0], 'a'), defaultSettings(), 'b')
    if (commit.kind !== 'joint' || commit.desc.kind !== 'distance') throw new Error('expected distance')
    expect('stiffness' in commit.desc).toBe(false)
    expect(commit.desc.anchorA).toEqual({ x: 0, y: 0 })
    expect(commit.desc.anchorB).toEqual({ x: 3, y: 0 })
  })

  it('emits stiffness and damping together for a soft one', () => {
    const settings = { ...defaultSettings(), jointStiffness: 3, jointDamping: 0.25 }
    const commit = jointFromDrag(gesture('joint', [0, 0], [3, 0], 'a'), settings, 'b')
    if (commit.kind !== 'joint' || commit.desc.kind !== 'distance') throw new Error('expected distance')
    expect(commit.desc.stiffness).toBe(3)
    expect(commit.desc.damping).toBe(0.25)
  })

  it('always emits both motor fields, because a speed without a torque does nothing', () => {
    const settings = {
      ...defaultSettings(), jointKind: 'revolute' as const, jointMotorSpeed: 5,
      jointMaxMotorTorque: 0,
    }
    const commit = jointFromDrag(gesture('joint', [0, 0], [0, 0], 'a'), settings, 'b')
    if (commit.kind !== 'joint' || commit.desc.kind !== 'revolute') throw new Error('expected revolute')
    // `maxMotorTorque: 0` means off, and §2 gives it no default — so `{motorSpeed: 5}` alone is a
    // bit-identical run to no motor at all (`factory/state/TRAPS.md`, T005). Both are always
    // written so a scene author can see which one is zero.
    expect(commit.desc.motorSpeed).toBe(5)
    expect(commit.desc.maxMotorTorque).toBe(0)
    expect('maxMotorTorque' in commit.desc).toBe(true)
  })

  it('allows a world anchor by releasing over empty space', () => {
    const commit = jointFromDrag(gesture('joint', [0, 0], [0, 4], 'a'), defaultSettings(), null)
    if (commit.kind !== 'joint') throw new Error('expected a joint')
    expect(commit.desc.b).toBeNull()
  })

  it('produces joints the core accepts, both kinds and both ends', () => {
    for (const jointKind of ['distance', 'revolute'] as const) {
      for (const other of ['b', null]) {
        const world = twoBodies()
        const settings = {
          ...defaultSettings(), jointKind, jointStiffness: jointKind === 'distance' ? 4 : 0,
          jointMotorSpeed: 2, jointMaxMotorTorque: 50,
        }
        const commit = jointFromDrag(gesture('joint', [0, 0], [3, 0], 'a'), settings, other)
        if (commit.kind !== 'joint') throw new Error(`${jointKind} refused`)
        expect(world.addJoint(commit.desc), `${jointKind}/${other}`).not.toBe('')
        expect(world.diagnostics()).toEqual([])
        for (let i = 0; i < 30; i++) world.step()
        for (const body of world.bodies()) {
          expect(Number.isFinite(body.position.x), `${jointKind} produced NaN`).toBe(true)
        }
      }
    }
  })
})

describe('commitGesture', () => {
  it('dispatches each tool to its builder and does nothing for select', () => {
    const s = defaultSettings()
    expect(commitGesture(gesture('circle', [0, 0], [1, 0]), s, wood, null).kind).toBe('body')
    expect(commitGesture(gesture('box', [0, 0], [1, 1]), s, wood, null).kind).toBe('body')
    expect(commitGesture(gesture('polygon', [0, 0], [1, 0]), s, wood, null).kind).toBe('body')
    expect(commitGesture(gesture('field', [0, 0], [1, 1]), s, wood, null).kind).toBe('field')
    expect(commitGesture(gesture('joint', [0, 0], [1, 1], 'a'), s, wood, 'b').kind).toBe('joint')
    expect(commitGesture(gesture('select', [0, 0], [1, 1]), s, wood, null).kind).toBe('none')
  })
})

describe('parseTags', () => {
  it('splits on commas and spaces and drops duplicates and blanks', () => {
    expect(parseTags('a, b  c,,  a')).toEqual(['a', 'b', 'c'])
    expect(parseTags('')).toEqual([])
    expect(parseTags('   ')).toEqual([])
    expect(parseTags('one')).toEqual(['one'])
  })
})

describe('the material palette', () => {
  it('starts with the §2 defaults', () => {
    expect(DEFAULT_MATERIAL.density).toBe(1)
    expect(DEFAULT_MATERIAL.restitution).toBe(0.2)
    expect(DEFAULT_MATERIAL.friction).toBe(0.3)
  })

  it('merges a scene table, with the scene winning on a name clash', () => {
    const palette = paletteFor({ rubber: { density: 9, restitution: 0.1 }, slime: { friction: 2 } })
    expect(findPreset(palette, 'rubber').density).toBe(9)
    // A field the table omits falls back to the §2 default, matching `resolveMaterial`.
    expect(findPreset(palette, 'rubber').friction).toBe(DEFAULT_MATERIAL.friction)
    expect(findPreset(palette, 'slime').friction).toBe(2)
  })

  it('survives a junk materials table', () => {
    for (const table of [null, undefined, [] as never, { a: null }, { b: 7 }] as never[]) {
      expect(() => paletteFor(table)).not.toThrow()
      expect(paletteFor(table).length).toBeGreaterThanOrEqual(PRESETS.length)
    }
  })

  it('falls back to the default for an unknown name', () => {
    expect(findPreset(PRESETS, 'nope')).toBe(DEFAULT_MATERIAL)
  })
})
