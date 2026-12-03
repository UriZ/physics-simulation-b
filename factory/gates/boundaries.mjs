/**
 * File-boundary gate. Enforces, as set operations on the working-tree diff:
 *     changed ⊆ allowed   and   changed ∩ forbidden = ∅
 *
 * This is what makes parallel specialists safe. Without it, two agents editing the same file
 * silently clobber each other and the loser's work vanishes with no error anywhere.
 * Borrowed from the FSM-gated factories; it is the single cheapest gate here.
 */
import { gitChangedFiles, globMatch, ok, fail } from './lib/util.mjs'

export const name = 'boundaries'

// Always writable: the handoff channel and the defect log. Never source.
const ALWAYS = [
  'factory/state/tasks/**',
  'factory/state/DEFECTS.md',
  'factory/state/BOARD.md',
]

/**
 * Orchestrator-only infrastructure. Excluded from the diff rather than added to every task's
 * boundary, because these paths are never in any specialist's `allowed:` list — so a change here
 * is the orchestrator's by construction (gates, protocol, briefs, build config all change while
 * specialists are mid-flight). Without this the gate reported MY gate fixes as T002's violation,
 * which is a false positive that would cost a real agent an attempt.
 *
 * Narrow on purpose: README.md, index.html and STATUS.md are NOT here, because `ui-dev` and
 * `spec-auditor` legitimately own them and must declare them.
 */
const ORCHESTRATOR_ONLY = [
  'factory/gates/**', 'factory/bin/**', 'factory/*.md', 'factory/decisions/**',
  'package.json', 'package-lock.json', 'tsconfig.json', 'vite.config.ts',
  'playwright.config.ts', '.gitignore',
]

export async function run(ctx) {
  const task = ctx.task
  if (!task) return ok('no task given — boundary check skipped (orchestrator-level run)')
  const allowed = [...(Array.isArray(task.allowed) ? task.allowed : []), ...ALWAYS]
  const forbidden = Array.isArray(task.forbidden) ? task.forbidden : []
  if (allowed.length === ALWAYS.length) {
    return fail(`task ${task.id} declares no "allowed:" globs — the brief is incomplete (PROTOCOL §1)`)
  }

  // Diff from the task's own baseline commit when it has one, so commits made for OTHER tasks
  // after this one started are not attributed to it.
  const changed = gitChangedFiles(task.base)
    .filter(f => !ORCHESTRATOR_ONLY.some(g => globMatch(g, f)) || allowed.some(g => globMatch(g, f)))
  const outside = changed.filter(f => !allowed.some(g => globMatch(g, f)))
  const hit = changed.filter(f => forbidden.some(g => globMatch(g, f)))

  const details = [
    `allowed: ${allowed.join(' ')}`,
    forbidden.length ? `forbidden: ${forbidden.join(' ')}` : 'forbidden: (none)',
    `base: ${task.base || 'HEAD (no baseline recorded)'}`,
    `changed (${changed.length}): ${changed.slice(0, 40).join(' ') || '(nothing)'}`,
  ]
  if (outside.length) details.push('OUTSIDE BOUNDARY: ' + outside.join(' '))
  if (hit.length) details.push('TOUCHED FORBIDDEN: ' + hit.join(' '))

  return outside.length || hit.length
    ? fail(`${outside.length} file(s) outside boundary, ${hit.length} forbidden`, details)
    : ok(`${changed.length} changed file(s), all within boundary`, details)
}
