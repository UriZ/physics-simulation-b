import { execSync } from 'node:child_process'
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

export const ROOT = process.cwd()

export const ok = (summary, details = []) => ({ ok: true, summary, details })
export const fail = (summary, details = []) => ({ ok: false, summary, details })

/**
 * The artifact this gate checks does not exist yet and is assigned to a task that has not run.
 * NOT the same as a pass, and printed distinctly — "the check did not run" and "the check passed"
 * must never look alike. Terminal stages (`report`, `all`) treat SKIP as a FAIL, because by then
 * everything must exist.
 *
 * Added after I made the same stage-design mistake twice: `core-impl` demanded `src/core/index.ts`
 * from the first bottom-of-DAG task, and `stability` demanded the public surface, the oracle and a
 * vite build from a solver-tuning task. Both times an honest agent had to hand off red gates for
 * reasons its brief had caused. A reason and an owner, rather than a new stage each time.
 */
export const skip = (summary, owner, details = []) =>
  ({ ok: true, skipped: true, summary: `${summary} [assigned ${owner}]`, details })

/** Run a shell command. Never throws; returns {code, out}. */
export function sh(cmd, opts = {}) {
  try {
    const out = execSync(cmd, {
      cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
      timeout: opts.timeout ?? 300000, maxBuffer: 64 * 1024 * 1024,
    })
    return { code: 0, out }
  } catch (e) {
    return { code: e.status ?? 1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` || String(e.message) }
  }
}

export function read(p) {
  try { return readFileSync(join(ROOT, p), 'utf8') } catch { return null }
}
export const has = (p) => existsSync(join(ROOT, p))

/** Recursively list files under dir (repo-relative), skipping noise. */
export function walk(dir, exts = null, out = []) {
  const abs = join(ROOT, dir)
  if (!existsSync(abs)) return out
  const entries = readdirSync(abs, { withFileTypes: true })
  entries.sort((a, b) => (a.name < b.name ? -1 : 1))
  for (const e of entries) {
    if (e.name === 'node_modules' || e.name === '.git' || e.name === 'dist') continue
    const rel = dir + '/' + e.name
    if (e.isDirectory()) walk(rel, exts, out)
    else if (!exts || exts.some(x => e.name.endsWith(x))) out.push(rel)
  }
  return out
}

/** Minimal glob: supports slash-star-star and star segments, on posix repo-relative paths. */
export function globMatch(pattern, path) {
  const A = String.fromCharCode(1), B = String.fromCharCode(2)
  let p = pattern.split('**/').join(A).split('**').join(B)
  p = p.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  p = p.split('*').join('[^/]*').split(A).join('(?:.*/)?').split(B).join('.*')
  return new RegExp('^' + p + '$').test(path)
}

/** Parse the YAML-ish frontmatter of a task file. Scalars, inline lists, and dash lists. */
export function parseTask(taskId) {
  const dir = 'factory/state/tasks'
  const abs = join(ROOT, dir)
  if (!existsSync(abs)) return null
  const f = readdirSync(abs).find(n => n.startsWith(taskId + '-') || n === taskId + '.md')
  if (!f) return null
  const raw = readFileSync(join(abs, f), 'utf8')
  const m = raw.match(/^---\n([\s\S]*?)\n---\n/)
  if (!m) return null
  const fm = {}
  let key = null
  for (const line of m[1].split('\n')) {
    const li = line.match(/^([A-Za-z][\w-]*):\s*(.*)$/)
    if (li) {
      key = li[1]
      const v = li[2].trim()
      if (v === '') fm[key] = []
      else if (v.startsWith('[')) fm[key] = v.slice(1, -1).split(',').map(s => s.trim()).filter(Boolean)
      else fm[key] = v
    } else {
      const item = line.match(/^\s*-\s*(.+)$/)
      if (item && key) {
        if (!Array.isArray(fm[key])) fm[key] = []
        fm[key].push(item[1].trim())
      }
    }
  }
  return { id: taskId, file: dir + '/' + f, raw, ...fm }
}

/** Staged + unstaged + untracked files, repo-relative, since `base` (default HEAD). */
export function gitChangedFiles(base) {
  const ref = base && /^[0-9a-f]{7,40}$/.test(base) ? base : 'HEAD'
  const a = sh(`git diff --name-only ${ref}`).out
  const b = sh('git ls-files --others --exclude-standard').out
  return [...new Set((a + '\n' + b).split('\n').map(s => s.trim()).filter(Boolean))]
}
