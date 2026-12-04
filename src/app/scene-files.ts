/**
 * Getting scene text in and out of the browser: the bundled benchmark scenes, a dropped file, a
 * file picker, a `?scene=` fetch, and a save.
 *
 * The benchmark scenes are pulled in with `import.meta.glob` rather than fetched from `/scenes/`,
 * and that is the one decision here worth explaining. Vite's dev server happens to serve the
 * project root, so a `fetch('/scenes/02-stack.json')` works in `npm run dev` — and then 404s in
 * `npm run build` output, because `scenes/` is not under `public/` and nothing copies it into
 * `dist/`. The §7 browser contract is graded against the production bundle, so a dev-only path
 * would pass every manual check and fail the gate. Globbing makes each scene a lazily-imported
 * chunk that exists in both.
 *
 * The glob is also allowed to match nothing: `scenes/` is authored by another task and may be
 * empty while this one runs, so a missing scene is a message in the UI, never a throw.
 *
 * Every entry point here returns a result object. Nothing in this file writes to the console or
 * throws — §7.3 counts a `console.error` from a failed drop as a failure of the application.
 */
import type { Scene } from '../core'
import type { SceneParseResult } from './scene-io'
import { parseSceneJson, resolveSceneRef, sceneFilename, saveSceneJson, SCENE_STEMS } from './scene-io'

/**
 * The eight §6 scenes, bundled. `?raw` keeps them as text so they go through the same
 * `parseSceneJson` path as a dropped file — one validator, one set of error messages, and the
 * untrusted-input path is the one that is actually exercised by normal use.
 */
const BUNDLED = import.meta.glob('/scenes/*.json', {
  query: '?raw',
  import: 'default',
  eager: false,
}) as Record<string, () => Promise<string>>

const stemOf = (path: string): string =>
  path.replace(/^.*\//, '').replace(/\.json$/i, '')

/** Which §6 stems are actually present in the bundle. The menu offers all eight regardless. */
export function bundledStems(): string[] {
  return Object.keys(BUNDLED).map(stemOf).sort()
}

export interface LoadResult extends SceneParseResult {
  /** What the UI calls this scene: the stem, the filename, or the fetched path. */
  source: string
}

const failed = (source: string, message: string): LoadResult => ({
  source, scene: null, errors: [message], warnings: [],
  counts: { bodies: 0, fields: 0, joints: 0, rules: 0 },
})

/** Loads a §6 benchmark scene by its filename stem, e.g. `02-stack`. */
export async function loadBundledScene(stem: string): Promise<LoadResult> {
  const key = Object.keys(BUNDLED).find(p => stemOf(p) === stem)
  if (key === undefined) {
    // The expected state while `scenes/` is being authored, and a real error afterwards. Both
    // read the same to the user, which is correct: the scene is not there.
    return failed(stem, `scene "${stem}.json" is not in this build`)
  }
  try {
    const text = await BUNDLED[key]()
    return { ...parseSceneJson(text), source: stem }
  } catch (err) {
    return failed(stem, `could not read "${stem}.json" — ${messageOf(err)}`)
  }
}

/** Reads a dropped or picked `File`. */
export async function loadSceneFile(file: File): Promise<LoadResult> {
  if (!/\.json$/i.test(file.name)) {
    return failed(file.name, `"${file.name}" is not a .json file`)
  }
  try {
    const text = await file.text()
    return { ...parseSceneJson(text), source: file.name }
  } catch (err) {
    return failed(file.name, `could not read "${file.name}" — ${messageOf(err)}`)
  }
}

/**
 * Resolves a `?scene=` parameter: a §6 stem comes from the bundle, anything else is fetched
 * same-origin. A cross-origin URL is refused by `resolveSceneRef` rather than fetched, because
 * the browser would log the CORS failure to the console and §7.3 counts that.
 */
export async function loadSceneParam(param: string, origin: string): Promise<LoadResult> {
  const ref = resolveSceneRef(param, origin)
  if (ref.kind === 'rejected') return failed(param, ref.reason)
  if (ref.kind === 'stem') return loadBundledScene(ref.stem)

  try {
    const response = await fetch(ref.path, { credentials: 'omit' })
    if (!response.ok) {
      return failed(ref.path, `could not fetch "${ref.path}" — HTTP ${response.status}`)
    }
    const text = await response.text()
    return { ...parseSceneJson(text), source: ref.path }
  } catch (err) {
    return failed(ref.path, `could not fetch "${ref.path}" — ${messageOf(err)}`)
  }
}

/** The `?scene=` value, or `null`. Guarded: a malformed query string must not throw. */
export function sceneParam(search: string): string | null {
  try {
    return new URLSearchParams(search).get('scene')
  } catch {
    return null
  }
}

/**
 * Downloads the scene as a `.json` file. The object URL is revoked on the next task rather than
 * immediately, because Chrome needs it alive for the duration of the click it is handling.
 */
export function downloadScene(scene: Scene, name: string | undefined): string {
  const filename = sceneFilename(name ?? scene.name)
  const text = saveSceneJson(scene, { name: name ?? scene.name })
  const blob = new Blob([text], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.rel = 'noopener'
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 0)
  return filename
}

/** Opens the file picker and resolves with whatever was chosen, or `null` on cancel. */
export function pickSceneFile(): Promise<File | null> {
  return new Promise(resolve => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'application/json,.json'
    input.style.display = 'none'
    // `cancel` does not fire in every browser that supports the picker, so the element is also
    // removed on `change`; a leaked hidden input per cancel would otherwise accumulate.
    const finish = (file: File | null): void => {
      input.remove()
      resolve(file)
    }
    input.addEventListener('change', () => finish(input.files?.[0] ?? null))
    input.addEventListener('cancel', () => finish(null))
    document.body.append(input)
    input.click()
  })
}

/** The eight stems, re-exported so the menu has one import. */
export { SCENE_STEMS }

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err))
