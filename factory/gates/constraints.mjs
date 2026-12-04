/**
 * SPEC.md §1 hard-constraint gate. This is the one gate that can never be waived:
 * every item here is a stated non-negotiable, so a violation is a project failure,
 * not a quality opinion. Fails closed.
 */
import { read, has, walk, ok, fail, globMatch } from './lib/util.mjs'
import { dirname, normalize } from 'node:path'

const BANNED = [
  'matter-js', 'planck-js', 'planck', 'box2d-wasm', 'box2d.js', 'rapier', 'rapier2d',
  '@dimforge/rapier2d', '@dimforge/rapier2d-compat', '@dimforge/rapier3d', 'cannon-es',
  'cannon', 'p2', 'p2-es', 'physx-js', 'physx-js-webidl', 'three', 'p5', 'ammo.js', 'ammojs-typed',
  // linear algebra / spatial index / geometry — §1.2 bans the whole category, not just the list
  'gl-matrix', 'ml-matrix', 'mathjs', 'vectorious', 'ndarray', 'numeric', 'sylvester',
  'rbush', 'kdbush', 'quadtree-js', 'd3-quadtree', 'flatbush', 'rtree',
  'poly-decomp', 'polygon-clipping', 'martinez-polygon-clipping', 'clipper-lib', 'earcut',
  'sat', 'sat-js', 'collisions', 'detect-collisions', 'intersects', 'polybooljs',
  'verlet-js', 'oimo', 'js-quadtree', 'robust-predicates',
]

// Identifiers that prove a browser dependency. §1.3: core runs in plain Node, no DOM.
const DOM = [
  'window', 'document', 'navigator', 'localStorage', 'sessionStorage', 'requestAnimationFrame',
  'cancelAnimationFrame', 'HTMLCanvasElement', 'CanvasRenderingContext2D', 'OffscreenCanvas',
  'WebGLRenderingContext', 'WebGL2RenderingContext', 'Image', 'ImageData', 'DOMMatrix',
  'getComputedStyle', 'MouseEvent', 'KeyboardEvent', 'PointerEvent', 'alert', 'fetch',
]

// §1.4: the only entropy in the step path is the seeded PRNG from the world seed.
const NONDET = ['Math.random', 'Date.now', 'performance.now', 'new Date', 'crypto.getRandomValues', 'process.hrtime']

// Weaker signals: unordered iteration. Reported, not fatal — too many false positives to block on.
const ORDER_SMELL = ['Object.keys', 'Object.values', 'Object.entries', 'JSON.stringify(']

const importsOf = (src) => {
  const out = []
  const re = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*)['"]([^'"]+)['"]/g
  let m
  while ((m = re.exec(src))) out.push(m[1])
  const side = /^\s*import\s+['"]([^'"]+)['"]/gm
  while ((m = side.exec(src))) out.push(m[1])
  return out
}

// Strip comments and string literals so identifier scans do not trip on prose.
const strip = (src) => src
  .replace(/\/\*[\s\S]*?\*\//g, ' ')
  .replace(/(^|[^:])\/\/[^\n]*/g, '$1 ')
  .replace(/'(?:[^'\\\n]|\\.)*'/g, "''")
  .replace(/"(?:[^"\\\n]|\\.)*"/g, '""')
  .replace(/`(?:[^`\\]|\\.)*`/g, '``')

export const name = 'constraints'

export async function run(ctx) {
  const bad = []
  const notes = []

  // --- 1. No banned runtime dependencies (dev deps are unrestricted by §1.2) ---
  const pkgRaw = read('package.json')
  if (!pkgRaw) {
    bad.push('package.json missing — §1.1 requires an npm project')
  } else {
    let pkg
    try { pkg = JSON.parse(pkgRaw) } catch (e) { bad.push('package.json is not valid JSON: ' + e.message) }
    const runtime = { ...(pkg?.dependencies ?? {}), ...(pkg?.optionalDependencies ?? {}), ...(pkg?.peerDependencies ?? {}) }
    for (const dep of Object.keys(runtime).sort()) {
      if (BANNED.includes(dep) || BANNED.some(b => dep === b || dep.startsWith(b + '/'))) {
        bad.push(`banned runtime dependency "${dep}" in package.json (§1.2)`)
      }
    }
    notes.push(`runtime deps: ${Object.keys(runtime).length ? Object.keys(runtime).sort().join(', ') : '(none)'}`)
    for (const s of ['dev', 'build', 'test']) {
      if (!pkg?.scripts?.[s]) bad.push(`package.json scripts.${s} missing — §1.1 requires npm run ${s}`)
    }
  }

  // --- 2..5. src/core purity ---
  const coreFiles = walk('src/core', ['.ts', '.tsx', '.js', '.mjs'])
  if (coreFiles.length === 0) {
    bad.push('src/core/ has no source files — §1.3 requires the core to live there')
  }
  // The public surface is the DAG *sink*: world.md owns src/core/index.ts and is implemented
  // last, so demanding it at a bottom-of-DAG stage forces an honest agent to hand off a red
  // gate on an instruction its own brief gave it. (dev-foundation T002 feedback.)
  // Require the surface from the task that OWNS it, or at a terminal stage — not from every task
  // that happens to run before the DAG sink. Keying on stage name was the narrower earlier fix and
  // I then made the same mistake again on `stability`.
  const ownsSurface = Array.isArray(ctx?.task?.allowed) &&
    ctx.task.allowed.some(g => globMatch(g, 'src/core/index.ts'))
  const terminal = ctx?.stage === 'report' || ctx?.stage === 'all'
  if (!has('src/core/index.ts')) {
    if (ownsSurface || terminal) bad.push('src/core/index.ts missing — §1.3 requires the public surface there')
    else notes.push('src/core/index.ts absent — owned by world.md, which has not run; not this task\'s gate')
  }

  for (const f of coreFiles) {
    const src = read(f) ?? ''
    const code = strip(src)

    for (const spec of importsOf(src)) {
      if (spec.startsWith('.')) {
        const resolved = normalize(dirname(f) + '/' + spec).split('\\').join('/')
        if (!resolved.startsWith('src/core/') && resolved !== 'src/core') {
          bad.push(`${f}: imports "${spec}" which resolves outside src/core (§1.3)`)
        }
      } else {
        bad.push(`${f}: imports bare module "${spec}" — the core may import nothing outside src/core (§1.3)`)
      }
    }

    for (const id of DOM) {
      const re = new RegExp('(?<![\\w$.])' + id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\w$])')
      if (re.test(code)) bad.push(`${f}: references browser global "${id}" — core must run with no DOM (§1.3)`)
    }
    for (const id of NONDET) {
      if (code.includes(id)) bad.push(`${f}: uses "${id}" — forbidden in the core, use the seeded PRNG (§1.4)`)
    }
    for (const id of ORDER_SMELL) {
      if (code.includes(id)) notes.push(`advisory ${f}: "${id}" — confirm the iteration order is deterministic (§1.4)`)
    }
  }

  // --- 6. Units and frame: default gravity must be -9.81 on Y (§1.5) ---
  // Scan STRIPPED source: the previous version grepped raw text, so the §2 doc comment
  // "default { x: 0, y: -9.81 }" satisfied a behavioural constraint. A check a comment can
  // pass is not a check. (dev-foundation T002 feedback.)
  if (has('src/core/index.ts')) {
    const all = coreFiles.map(f => strip(read(f) ?? '')).join('\n')
    if (!/-9\.81/.test(all)) bad.push('no -9.81 default gravity in src/core CODE (comments do not count) — §1.5')
    if (/\by:\s*9\.81\b/.test(all)) bad.push('found a positive 9.81 on Y in the core — world space is +Y up (§1.5)')
  } else {
    notes.push('§1.5 gravity-default check deferred: src/core/index.ts does not exist yet')
  }

  // --- 7. The core must never import the UI, and the UI must not be reached from it ---
  const outside = walk('src', ['.ts', '.tsx']).filter(f => !f.startsWith('src/core/'))
  notes.push(`core files: ${coreFiles.length}, non-core src files: ${outside.length}`)

  const summary = bad.length
    ? `${bad.length} hard-constraint violation(s)`
    : `clean: ${coreFiles.length} core files, no banned deps, no DOM/entropy in core`
  return bad.length ? fail(summary, [...bad, ...notes]) : ok(summary, notes)
}
