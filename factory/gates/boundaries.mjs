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

export async function run(ctx) {
  const task = ctx.task
  if (!task) return ok('no task given — boundary check skipped (orchestrator-level run)')
  const allowed = [...(Array.isArray(task.allowed) ? task.allowed : []), ...ALWAYS]
  const forbidden = Array.isArray(task.forbidden) ? task.forbidden : []
  if (allowed.length === ALWAYS.length) {
    return fail(`task ${task.id} declares no "allowed:" globs — the brief is incomplete (PROTOCOL §1)`)
  }

  const changed = gitChangedFiles()
  const outside = changed.filter(f => !allowed.some(g => globMatch(g, f)))
  const hit = changed.filter(f => forbidden.some(g => globMatch(g, f)))

  const details = [
    `allowed: ${allowed.join(' ')}`,
    forbidden.length ? `forbidden: ${forbidden.join(' ')}` : 'forbidden: (none)',
    `changed (${changed.length}): ${changed.slice(0, 40).join(' ') || '(nothing)'}`,
  ]
  if (outside.length) details.push('OUTSIDE BOUNDARY: ' + outside.join(' '))
  if (hit.length) details.push('TOUCHED FORBIDDEN: ' + hit.join(' '))

  return outside.length || hit.length
    ? fail(`${outside.length} file(s) outside boundary, ${hit.length} forbidden`, details)
    : ok(`${changed.length} changed file(s), all within boundary`, details)
}
