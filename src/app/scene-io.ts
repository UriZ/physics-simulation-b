/**
 * Scene text in, `Scene` out — the only place the application parses untrusted JSON.
 *
 * §7.3 is the reason this file is strict about *reporting* and lenient about *rejecting*: a
 * malformed drop must produce no `console.error` and no uncaught exception, and the user must be
 * told what was wrong. So every failure here is a value — a message in `errors` or `warnings` —
 * and `JSON.parse` is called in exactly one guarded place.
 *
 * The validation is deliberately shallow: `src/core/world/validate.ts` already checks every body,
 * field, joint and rule entry and skips the unusable ones into `diagnostics()`, and duplicating
 * that here would mean two validators to keep in step. What this file adds is the level above
 * which the core has nothing to say — "this file is not JSON", "this is not a scene object",
 * "version 7 is not version 1" — plus a count of what the core will be handed, so the UI can say
 * "loaded 12 bodies" and the user can tell an empty scene from a failed one.
 *
 * DOM-free: file pickers, drops and `fetch` live in `scene-files.ts`.
 */
import type { Scene } from '../core'

/** §6, in menu order. Hard-coded rather than read from the filesystem: these filenames are
 *  required by the spec, so the menu is a contract, not a directory listing. */
export const SCENE_STEMS = [
  '01-projectile',
  '02-stack',
  '03-ramp-friction',
  '04-pendulum',
  '05-newtons-cradle',
  '06-attractor',
  '07-domino-rules',
  '08-stress-300',
] as const

export type SceneStem = (typeof SCENE_STEMS)[number]

export const SCENE_TITLES: Record<string, string> = {
  '01-projectile': 'Projectile',
  '02-stack': 'Box stack',
  '03-ramp-friction': 'Ramp friction',
  '04-pendulum': 'Pendulum',
  '05-newtons-cradle': "Newton's cradle",
  '06-attractor': 'Attractor',
  '07-domino-rules': 'Dominoes & rules',
  '08-stress-300': 'Stress: 300 bodies',
}

export const isSceneStem = (s: string): s is SceneStem =>
  (SCENE_STEMS as readonly string[]).includes(s)

export interface SceneParseResult {
  scene: Scene | null
  errors: string[]
  warnings: string[]
  /** What the core will be handed, for the "loaded N bodies" confirmation. */
  counts: { bodies: number; fields: number; joints: number; rules: number }
}

const emptyCounts = (): SceneParseResult['counts'] =>
  ({ bodies: 0, fields: 0, joints: 0, rules: 0 })

const failure = (message: string): SceneParseResult =>
  ({ scene: null, errors: [message], warnings: [], counts: emptyCounts() })

/** The one `JSON.parse` in the application. Everything about it is a return value. */
export function parseSceneJson(text: string): SceneParseResult {
  if (typeof text !== 'string' || text.trim() === '') return failure('the file is empty')
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return failure(`not valid JSON — ${message}`)
  }
  return validateScene(raw)
}

/**
 * Structural validation of a parsed value. Returns a `Scene` whenever one can be salvaged, with
 * a warning per salvage, because a hand-authored scene missing `"version": 1` is far more likely
 * to be a typo than a different format — and refusing it would be less useful than loading it
 * and saying so.
 */
export function validateScene(raw: unknown): SceneParseResult {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return failure(`a scene must be a JSON object, got ${describe(raw)}`)
  }
  const obj = raw as Record<string, unknown>
  const errors: string[] = []
  const warnings: string[] = []

  if (obj.version === undefined) warnings.push('no "version" field; assuming version 1')
  else if (obj.version !== 1) {
    // §3 fixes the format at version 1. A different number is a real incompatibility rather than
    // a typo, so it is an error and nothing is loaded.
    errors.push(`scene format version ${describe(obj.version)} is not supported (expected 1)`)
  }

  const arrayOf = (key: 'bodies' | 'fields' | 'joints' | 'rules'): unknown[] => {
    const value = obj[key]
    if (value === undefined) return []
    if (!Array.isArray(value)) {
      warnings.push(`"${key}" is ${describe(value)}, not an array; ignored`)
      return []
    }
    return value
  }

  const bodies = arrayOf('bodies')
  const fields = arrayOf('fields')
  const joints = arrayOf('joints')
  const rules = arrayOf('rules')

  if (obj.world !== undefined && (obj.world === null || typeof obj.world !== 'object')) {
    warnings.push(`"world" is ${describe(obj.world)}, not an object; the §2 defaults are used`)
  }
  if (obj.materials !== undefined &&
      (obj.materials === null || typeof obj.materials !== 'object' || Array.isArray(obj.materials))) {
    warnings.push(`"materials" is ${describe(obj.materials)}, not a table; ignored`)
  }
  if (obj.name !== undefined && typeof obj.name !== 'string') {
    warnings.push(`"name" is ${describe(obj.name)}, not a string; ignored`)
  }

  if (errors.length > 0) return { scene: null, errors, warnings, counts: emptyCounts() }

  // Rebuilt rather than passed through, so a scene object cannot carry a surprise `__proto__` or
  // an unexpected key into the core. `state` is forwarded verbatim because it is the §3 exactness
  // block and the core validates it itself.
  const scene = { version: 1 } as Scene
  if (typeof obj.name === 'string') scene.name = obj.name
  if (obj.world !== null && typeof obj.world === 'object' && !Array.isArray(obj.world)) {
    scene.world = obj.world as Scene['world']
  }
  if (obj.materials !== null && typeof obj.materials === 'object' && !Array.isArray(obj.materials)) {
    scene.materials = obj.materials as Scene['materials']
  }
  scene.bodies = bodies as Scene['bodies']
  scene.fields = fields as Scene['fields']
  scene.joints = joints as Scene['joints']
  scene.rules = rules as Scene['rules']
  if (obj.state !== null && typeof obj.state === 'object' && !Array.isArray(obj.state)) {
    scene.state = obj.state as Scene['state']
  }

  if (bodies.length === 0) warnings.push('the scene contains no bodies')

  return {
    scene,
    errors,
    warnings,
    counts: {
      bodies: bodies.length, fields: fields.length, joints: joints.length, rules: rules.length,
    },
  }
}

/**
 * Scene → file text. `state` is dropped on purpose for a *named* save: §3's authored form is what
 * a human edits, and a `state` block would pin velocities, sleep timers and warm-start impulses
 * so that reopening the file resumes mid-run instead of starting the scene. `saveSceneJson` with
 * `exact: true` keeps it, which is what undo/redo and `reset()` use internally.
 */
export function saveSceneJson(
  scene: Scene,
  opts: { exact?: boolean; name?: string } = {},
): string {
  const out: Scene = { ...scene }
  if (opts.name !== undefined) out.name = opts.name
  if (opts.exact !== true) delete out.state
  return JSON.stringify(out, null, 2)
}

/** A filesystem-safe filename for a scene, e.g. `box-stack.json`. */
export function sceneFilename(name: string | undefined): string {
  const base = (name ?? 'scene').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '')
  return `${base === '' ? 'scene' : base}.json`
}

/**
 * How a `?scene=` parameter is to be fetched. A bare §6 stem is a bundled benchmark scene; a
 * path or URL is fetched as given. Same-origin only — a cross-origin scene URL is refused rather
 * than fetched, because the app would be acting as an open proxy for whatever is at the other
 * end and the failure would land in the console as a CORS error (§7.3).
 */
export type SceneRef =
  | { kind: 'stem'; stem: string }
  | { kind: 'path'; path: string }
  | { kind: 'rejected'; reason: string }

export function resolveSceneRef(param: string, origin = ''): SceneRef {
  const raw = param.trim()
  if (raw === '') return { kind: 'rejected', reason: 'empty ?scene= parameter' }

  const stem = raw.replace(/^\.?\/?(?:scenes\/)?/, '').replace(/\.json$/i, '')
  if (isSceneStem(stem)) return { kind: 'stem', stem }

  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) {
    if (origin !== '' && raw.startsWith(origin)) return { kind: 'path', path: raw }
    return { kind: 'rejected', reason: `cross-origin scene URL refused: ${raw}` }
  }
  if (raw.startsWith('//')) {
    return { kind: 'rejected', reason: `protocol-relative scene URL refused: ${raw}` }
  }
  // Path traversal. There is nothing above the served root worth reaching, and a dev server
  // happily resolves `../../` to somewhere outside the project.
  if (raw.split('/').includes('..')) {
    return { kind: 'rejected', reason: `scene path may not contain "..": ${raw}` }
  }

  /*
   * A bareword that is not one of the eight is an **unknown scene name**, not a path to fetch.
   *
   * Fetching it is what the earlier version did, and the result was actively misleading: a
   * single-page app's dev server and `vite preview` both answer an unknown path with
   * `index.html`, so `?scene=99-nope` produced `not valid JSON — Unexpected token '<'`. The user
   * asked for a scene by name; the honest answer names the ones that exist.
   *
   * A `/` or a `.json` is what distinguishes "I mean a file" from "I mean a scene name".
   */
  if (!raw.includes('/') && !/\.json$/i.test(raw)) {
    return {
      kind: 'rejected',
      reason: `unknown scene "${raw}" — the benchmark scenes are ${SCENE_STEMS.join(', ')}` +
              '; use a path or a .json filename to load a file',
    }
  }
  return { kind: 'path', path: raw }
}

const describe = (v: unknown): string => {
  if (v === null) return 'null'
  if (Array.isArray(v)) return 'an array'
  if (typeof v === 'string') return JSON.stringify(v)
  if (typeof v === 'object') return 'an object'
  return String(v)
}
