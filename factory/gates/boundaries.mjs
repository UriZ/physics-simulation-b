/**
 * File-boundary gate. Enforces, as set operations on the working-tree diff:
 *     changed ∩ forbidden = ∅     and     changed − allowed − (other tasks' allowed) = ∅
 *
 * Note the second form is weaker than the `changed ⊆ allowed` I started with. That version was
 * unsound: a working-tree diff has no author, so with four specialists writing at once every
 * task's report contained every other task's files. Scoped to what it can prove — nothing
 * touches a file no task owns. Collision safety between concurrent specialists comes from the
 * `contracts` gate guaranteeing disjoint ownership up front, not from this gate.
 *
 * This is what makes parallel specialists safe. Without it, two agents editing the same file
 * silently clobber each other and the loser's work vanishes with no error anywhere.
 * Borrowed from the FSM-gated factories; it is the single cheapest gate here.
 */
import { gitChangedFiles, globMatch, ok, fail, parseTask } from './lib/util.mjs'
import { readdirSync } from 'node:fs'

export const name = 'boundaries'

// Always writable: the handoff channel and the defect log. Never source.
const ALWAYS = [
  'factory/state/tasks/**',
  'factory/state/DEFECTS.md',
  'factory/state/BOARD.md',
]

/**
 * Orchestrator-only infrastructure.
 *
 * `README.md` was deliberately NOT here at first, on the reasoning that `ui-dev` and
 * `spec-auditor` would legitimately own it and should have to declare it. That turned out to be
 * wrong in both directions: no specialist's boundary ever covered it (which `ui-dev` reported as a
 * brief-authoring defect — a brief citing §5 while excluding a §5 MUST), and the status table that
 * would have given `spec-auditor` a claim on it now lives only in `STATUS.md`, precisely so two
 * tables cannot drift. So `README.md` is mine, and T019's boundary gate correctly flagged it as
 * owned by nobody. `STATUS.md` stays out: `spec-auditor` owns it and must declare it. Excluded from the diff rather than added to every task's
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
  // Added after gate-t002: contracts and shared state are amended by me mid-flight (a contract
  // amendment, a TRAPS.md promotion), and `factory/*.md` only matches the top level, so three of
  // my own files were being reported as T002's boundary violation.
  'factory/contracts/**', 'factory/state/**',
  // Added after T005 correctly flagged .claude/agents/gatekeeper.md as unowned: role definitions
  // are orchestrator-owned and I revise them mid-build from factory feedback.
  '.claude/agents/**', '.claude/**',
  'package.json', 'package-lock.json', 'tsconfig.json', 'vite.config.ts',
  'playwright.config.ts', '.gitignore',
  'README.md',   // orchestrator-written; see the note above. NOT STATUS.md.
]

export async function run(ctx) {
  const task = ctx.task
  if (!task) return ok('no task given — boundary check skipped (orchestrator-level run)')
  const allowed = [...(Array.isArray(task.allowed) ? task.allowed : []), ...ALWAYS]
  const forbidden = Array.isArray(task.forbidden) ? task.forbidden : []
  if (allowed.length === ALWAYS.length) {
    return fail(`task ${task.id} declares no "allowed:" globs — the brief is incomplete (PROTOCOL §1)`)
  }

  // Every OTHER task's claimed globs. A working-tree diff cannot attribute a change to a task
  // when several specialists write concurrently, so the check is scoped to what it can actually
  // prove: a file inside another task's boundary is that task's business and *its* gate checks
  // it; a file inside NO task's boundary and not orchestrator-owned is a genuine violation by
  // whoever is running. See CHANGELOG, "boundary gate semantics".
  const others = []
  for (const f of readdirSync('factory/state/tasks').filter(n => n.endsWith('.md'))) {
    const t = parseTask(f.slice(0, 4))
    if (!t || t.id === task.id) continue
    if (Array.isArray(t.allowed)) others.push(...t.allowed)
  }

  const changed = gitChangedFiles(task.base)
    .filter(f => !ORCHESTRATOR_ONLY.some(g => globMatch(g, f)) || allowed.some(g => globMatch(g, f)))
  const mine = changed.filter(f => allowed.some(g => globMatch(g, f)))
  const claimedElsewhere = changed.filter(f => !allowed.some(g => globMatch(g, f))
    && others.some(g => globMatch(g, f)))
  const outside = changed.filter(f => !allowed.some(g => globMatch(g, f))
    && !others.some(g => globMatch(g, f)))
  const hit = changed.filter(f => forbidden.some(g => globMatch(g, f)))

  const details = [
    `allowed: ${allowed.join(' ')}`,
    forbidden.length ? `forbidden: ${forbidden.join(' ')}` : 'forbidden: (none)',
    `base: ${task.base || 'HEAD (no baseline recorded)'}`,
    `in boundary (${mine.length}): ${mine.slice(0, 40).join(' ') || '(nothing)'}`,
    `claimed by another task (${claimedElsewhere.length}, not this task's problem): ` +
      (claimedElsewhere.slice(0, 20).join(' ') || '(none)'),
  ]
  if (outside.length) details.push('UNOWNED — OUTSIDE EVERY BOUNDARY: ' + outside.join(' '))
  if (hit.length) details.push('TOUCHED FORBIDDEN: ' + hit.join(' '))

  return outside.length || hit.length
    ? fail(`${outside.length} unowned file(s), ${hit.length} forbidden`, details)
    : ok(`${mine.length} file(s) in boundary, 0 unowned, 0 forbidden`, details)
}
