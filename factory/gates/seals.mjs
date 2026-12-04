/**
 * Integrity gate: has a gate-verified module changed without being re-verified?
 *
 * Every other gate asks "does the tree pass right now?". That question cannot catch a change
 * that passes — which is exactly what happened when a `git add -A` of mine swept a specialist's
 * transient mutation-verification edit into HEAD (`>=` flipped to `>` in islands/sleep.ts,
 * silent against all 257 tests). This gate asks the complementary question, and it is the only
 * gate here that compares against a recorded baseline rather than against the spec.
 *
 * A changed sealed file is a FAIL unless its owning task is open for a new attempt — i.e. the
 * change is authorised work rather than drift. Fails closed.
 */
import { read, ok, fail, parseTask, globMatch } from './lib/util.mjs'
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'

export const name = 'seals'

const SEALS = 'factory/state/seals.json'

export async function run(ctx) {
  if (!existsSync(SEALS)) return ok('no seals recorded yet — nothing to verify')
  let db
  try { db = JSON.parse(read(SEALS)) } catch (e) { return fail('seals.json is unreadable: ' + e.message) }

  const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex').slice(0, 16)

  // Files currently claimed by an OPEN task. A sealed file may legitimately be edited later by a
  // different task that owns it — T002 sealed src/core/bodies/**, then T010 was assigned a defect
  // fix in exactly those files. Without this, every follow-up task trips the gate on day one and
  // the gate gets ignored, which is the usual way an integrity check dies.
  const claimed = []
  if (existsSync('factory/state/tasks')) {
    for (const n of readdirSync('factory/state/tasks').filter(x => x.endsWith('.md'))) {
      const t = parseTask(n.slice(0, 4))
      if (!t || !['ready', 'in-progress'].includes(t.status)) continue
      if (Array.isArray(t.allowed)) claimed.push(...t.allowed.map(g => ({ glob: g, id: t.id })))
    }
  }
  const claimedBy = (f) => claimed.find(c => globMatch(c.glob, f))

  const bad = []
  const notes = []
  let checked = 0

  for (const [taskId, seal] of Object.entries(db.seals ?? {})) {
    const task = parseTask(taskId)
    // A task reopened for a later attempt is authorised to change its own sealed files.
    const reopened = task && String(task.attempt) !== String(seal.attempt) &&
      ['ready', 'in-progress'].includes(task.status)
    // The task currently being gated is likewise allowed to differ from an older seal.
    const isSubject = ctx?.task?.id === taskId

    for (const [f, want] of Object.entries(seal.files ?? {})) {
      checked++
      if (!existsSync(f)) {
        bad.push(`${taskId}: sealed file DELETED — ${f}`)
        continue
      }
      const got = sha(f)
      if (got === want) continue
      const owner = claimedBy(f)
      if (reopened || isSubject || owner) {
        const why = isSubject ? 'subject of this gate'
          : reopened ? `task reopened at attempt ${task.attempt}`
          : `claimed by open task ${owner.id} (${owner.glob})`
        notes.push(`${taskId}: ${f} changed, authorised — ${why}; re-seal after it passes`)
      } else {
        bad.push(`${taskId}: sealed file CHANGED without a new attempt — ${f} (sealed ${want}, now ${got})`)
      }
    }
  }

  if (bad.length) {
    bad.push('')
    bad.push('A sealed file is one a gatekeeper already verified. If this change is intended,')
    bad.push('reopen the owning task (bump `attempt`, set status: ready), do the work, re-gate,')
    bad.push('and re-seal with `node factory/bin/seal.mjs <TASK>`. If it is NOT intended, you are')
    bad.push('probably looking at a mutation-verification edit or a stray commit: inspect with')
    bad.push('`git diff <file>` before doing anything else, and do not "fix" it by reverting blind.')
  }

  const summary = bad.length
    ? `${bad.length} sealed-file integrity violation(s)`
    : `${checked} sealed file(s) across ${Object.keys(db.seals ?? {}).length} task(s) intact`
  return bad.length ? fail(summary, [...bad, ...notes]) : ok(summary, notes)
}
