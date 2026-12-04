/**
 * Scene parsing and validation, with the malformed cases first.
 *
 * §7.3 makes this the highest-risk file in the application for the console-cleanliness
 * requirement: it is the only place the app parses untrusted JSON, and a `JSON.parse` that throws
 * out of a drop handler is an uncaught exception the evaluation records. Every case below asserts
 * a *returned* failure, and the whole suite is also a `console.error` watch — `vitest` is
 * configured with no setup file, so the spy here is local and explicit.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadScene } from '../../src/core'
import {
  isSceneStem, parseSceneJson, resolveSceneRef, saveSceneJson, sceneFilename, SCENE_STEMS,
  SCENE_TITLES, validateScene,
} from '../../src/app/scene-io'

let errorSpy: ReturnType<typeof vi.spyOn>
let warnSpy: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  // §7.3: not one `console.error` from any path in this file, including every malformed input.
  expect(errorSpy, 'scene parsing wrote to console.error').not.toHaveBeenCalled()
  expect(warnSpy, 'scene parsing wrote to console.warn').not.toHaveBeenCalled()
  vi.restoreAllMocks()
})

describe('the eight §6 stems', () => {
  it('are exactly the required filenames, in order', () => {
    expect([...SCENE_STEMS]).toEqual([
      '01-projectile', '02-stack', '03-ramp-friction', '04-pendulum',
      '05-newtons-cradle', '06-attractor', '07-domino-rules', '08-stress-300',
    ])
  })

  it('all have a menu title, so none can be unlabelled in the scene menu', () => {
    for (const stem of SCENE_STEMS) expect(SCENE_TITLES[stem]).toBeTruthy()
  })

  it('recognises a stem and rejects a near-miss', () => {
    expect(isSceneStem('02-stack')).toBe(true)
    expect(isSceneStem('2-stack')).toBe(false)
    expect(isSceneStem('02-stack.json')).toBe(false)
  })
})

describe('parseSceneJson on malformed input', () => {
  const bad: [string, string][] = [
    ['', 'empty'],
    ['   \n ', 'whitespace only'],
    ['{', 'truncated object'],
    ['}{', 'garbage'],
    ['[1, 2, 3]', 'a top-level array'],
    ['null', 'null'],
    ['42', 'a number'],
    ['"a string"', 'a string'],
    ['true', 'a boolean'],
    ['{"version": 1,}', 'a trailing comma'],
    ["{'version': 1}", 'single quotes'],
    ['{"version": 2, "bodies": []}', 'the wrong format version'],
    ['{"version": "1"}', 'a stringly-typed version'],
    ['<html>not json</html>', 'an HTML error page'],
  ]

  for (const [text, label] of bad) {
    it(`reports ${label} as a value and never throws`, () => {
      let result: ReturnType<typeof parseSceneJson> | null = null
      expect(() => { result = parseSceneJson(text) }).not.toThrow()
      expect(result!.scene).toBeNull()
      expect(result!.errors.length).toBeGreaterThan(0)
      // The message has to be usable in a status line, not a stack trace.
      expect(result!.errors[0].length).toBeGreaterThan(4)
    })
  }

  it('survives a deeply nested object without blowing the stack', () => {
    let text = '{"version": 1, "bodies": []'
    for (let i = 0; i < 200; i++) text = `{"version": 1, "nested": ${text}}`
    text += '}'
    expect(() => parseSceneJson(text)).not.toThrow()
  })

  it('survives a scene whose bodies are junk, and leaves the skipping to the core', () => {
    const result = parseSceneJson(JSON.stringify({
      version: 1,
      bodies: [null, 7, 'nope', {}, { shape: { kind: 'circle' } }, { position: { x: 0, y: 0 } }],
    }))
    expect(result.scene).not.toBeNull()
    // Six entries are handed over; `src/core/world/validate.ts` is what decides which survive,
    // and duplicating that judgement here would mean two validators to keep in step.
    expect(result.counts.bodies).toBe(6)

    // And the core really does take them without throwing, which is the point of not pre-filtering.
    const world = loadScene(result.scene!)
    expect(world.bodies().length).toBeLessThanOrEqual(6)
    expect(() => world.step()).not.toThrow()
  })

  it('survives NaN and Infinity arriving as strings or nulls', () => {
    const result = parseSceneJson(JSON.stringify({
      version: 1,
      world: { gravity: { x: null, y: 'down' }, fixedTimeStep: 0, seed: 'abc' },
      bodies: [{ shape: { kind: 'circle', radius: null }, position: { x: 1, y: 'high' } }],
    }))
    expect(result.scene).not.toBeNull()
    const world = loadScene(result.scene!)
    for (let i = 0; i < 10; i++) world.step()
    for (const b of world.bodies()) {
      expect(Number.isFinite(b.position.x) && Number.isFinite(b.position.y)).toBe(true)
    }
  })
})

describe('validateScene salvage and warnings', () => {
  it('loads a scene with no version and says so', () => {
    const result = validateScene({ bodies: [] })
    expect(result.scene?.version).toBe(1)
    expect(result.warnings.some(w => w.includes('version'))).toBe(true)
  })

  it('warns about a non-array bodies field rather than failing', () => {
    const result = validateScene({ version: 1, bodies: { a: 1 } })
    expect(result.scene).not.toBeNull()
    expect(result.counts.bodies).toBe(0)
    expect(result.warnings.some(w => w.includes('bodies'))).toBe(true)
  })

  it('warns about a bad world block, a bad materials table and a bad name', () => {
    const result = validateScene({ version: 1, world: 5, materials: [], name: 9, bodies: [] })
    expect(result.scene).not.toBeNull()
    expect(result.warnings.some(w => w.includes('world'))).toBe(true)
    expect(result.warnings.some(w => w.includes('materials'))).toBe(true)
    expect(result.warnings.some(w => w.includes('name'))).toBe(true)
    // The bad values are dropped, not forwarded.
    expect(result.scene?.world).toBeUndefined()
    expect(result.scene?.materials).toBeUndefined()
    expect(result.scene?.name).toBeUndefined()
  })

  it('notices an empty scene, because an empty one looks like a failed load', () => {
    expect(validateScene({ version: 1, bodies: [] }).warnings
      .some(w => w.includes('no bodies'))).toBe(true)
  })

  it('rebuilds the scene rather than passing the caller\'s object through', () => {
    const input = {
      version: 1, bodies: [], surprise: 'should not survive', __proto__: { evil: true },
    }
    const result = validateScene(input)
    expect(result.scene).not.toBeNull()
    expect((result.scene as unknown as Record<string, unknown>).surprise).toBeUndefined()
    expect(result.scene).not.toBe(input)
  })

  it('forwards the §3 state block verbatim, because the core validates it', () => {
    const state = { steps: 5, score: 2 }
    const result = validateScene({ version: 1, bodies: [], state })
    expect(result.scene?.state).toBe(state)
  })

  it('counts everything the core will be handed', () => {
    const result = validateScene({
      version: 1,
      bodies: [1, 2, 3],
      fields: [1],
      joints: [1, 2],
      rules: [1, 2, 3, 4],
    })
    expect(result.counts).toEqual({ bodies: 3, fields: 1, joints: 2, rules: 4 })
  })
})

describe('saveSceneJson', () => {
  const scene = {
    version: 1 as const,
    name: 'original',
    bodies: [{ shape: { kind: 'circle' as const, radius: 1 }, position: { x: 0, y: 0 } }],
    state: { steps: 99 },
  } as unknown as Parameters<typeof saveSceneJson>[0]

  it('drops the state block for a plain save, so reopening starts the scene', () => {
    const text = saveSceneJson(scene)
    expect(JSON.parse(text).state).toBeUndefined()
    expect(JSON.parse(text).bodies).toHaveLength(1)
    // And it did not mutate the caller's scene, which is still live in the world.
    expect((scene as unknown as { state?: unknown }).state).toBeDefined()
  })

  it('keeps the state block when asked, which is what undo and reset use', () => {
    expect(JSON.parse(saveSceneJson(scene, { exact: true })).state.steps).toBe(99)
  })

  it('renames when given a name', () => {
    expect(JSON.parse(saveSceneJson(scene, { name: 'renamed' })).name).toBe('renamed')
  })

  it('round-trips back through the parser', () => {
    const again = parseSceneJson(saveSceneJson(scene))
    expect(again.scene).not.toBeNull()
    expect(again.scene?.name).toBe('original')
  })
})

describe('sceneFilename', () => {
  it('produces a safe filename', () => {
    expect(sceneFilename('Box Stack')).toBe('box-stack.json')
    expect(sceneFilename('02-stack')).toBe('02-stack.json')
    expect(sceneFilename(undefined)).toBe('scene.json')
    // Dots survive (they are legal in a filename); the path separators do not, which is the
    // part that matters for a download name.
    expect(sceneFilename('../../etc/passwd')).toBe('..-..-etc-passwd.json')
    expect(sceneFilename('../../etc/passwd')).not.toContain('/')
    expect(sceneFilename('!!!')).toBe('scene.json')
    expect(sceneFilename('')).toBe('scene.json')
  })
})

describe('resolveSceneRef', () => {
  it('recognises a bare stem in every spelling the URL might use', () => {
    for (const param of ['02-stack', 'scenes/02-stack', '/scenes/02-stack.json',
                         './scenes/02-stack.json', '02-stack.json', '02-STACK.JSON'
                           .toLowerCase()]) {
      expect(resolveSceneRef(param), param).toEqual({ kind: 'stem', stem: '02-stack' })
    }
  })

  it('treats a path or a .json filename as something to fetch', () => {
    expect(resolveSceneRef('my/scene.json')).toEqual({ kind: 'path', path: 'my/scene.json' })
    expect(resolveSceneRef('/other/x.json')).toEqual({ kind: 'path', path: '/other/x.json' })
    expect(resolveSceneRef('local.json')).toEqual({ kind: 'path', path: 'local.json' })
  })

  it('names the real scenes for an unknown bareword instead of fetching the SPA fallback', () => {
    // A dev server answers an unknown path with index.html, so fetching `99-nope` produced
    // "not valid JSON — Unexpected token '<'": technically true, useless to the user.
    const result = resolveSceneRef('99-nope')
    expect(result.kind).toBe('rejected')
    expect(result.kind === 'rejected' ? result.reason : '').toContain('02-stack')
    expect(resolveSceneRef('typo').kind).toBe('rejected')
  })

  it('refuses path traversal', () => {
    for (const param of ['../../etc/passwd', '..', 'a/../../b.json', 'scenes/../../x.json']) {
      const result = resolveSceneRef(param)
      expect(result.kind, param).toBe('rejected')
    }
  })

  it('refuses a cross-origin URL rather than letting the browser log a CORS error', () => {
    const result = resolveSceneRef('https://evil.example/scene.json', 'http://localhost:4173')
    expect(result.kind).toBe('rejected')
    expect(resolveSceneRef('//evil.example/s.json').kind).toBe('rejected')
    expect(resolveSceneRef('javascript:alert(1)').kind).toBe('rejected')
    expect(resolveSceneRef('data:application/json,{}').kind).toBe('rejected')
  })

  it('allows a same-origin absolute URL', () => {
    const result = resolveSceneRef('http://localhost:4173/a.json', 'http://localhost:4173')
    expect(result).toEqual({ kind: 'path', path: 'http://localhost:4173/a.json' })
  })

  it('rejects an empty parameter', () => {
    expect(resolveSceneRef('').kind).toBe('rejected')
    expect(resolveSceneRef('   ').kind).toBe('rejected')
  })
})
