#!/usr/bin/env node
/**
 * Seal a task's boundary files at their gate-verified state.
 *
 *   node factory/bin/seal.mjs T006 [--note "..."]
 *
 * Records a sha256 per file in the task's `allowed:` globs into factory/state/seals.json.
 * The `seals` gate then fails if any sealed file changes without the owning task being
 * re-opened for a new attempt.
 *
 * WHY THIS EXISTS. T010 caught a silent corruption: a `git add -A` of mine snapshotted the
 * working tree while a specialist held a mutation-verification window open, sweeping a live
 * mutant (`>=` flipped to `>`) into HEAD. It passed all 257 tests, because at h=1/60 the sleep
 * timer never lands exactly on 0.5 — so nothing would have caught it until the constant was
 * retuned. No gate could have seen it: every gate asks "does the tree pass?", and the tree did.
 *
 * The missing question is "has anything changed in a module that was already verified, without
 * being re-verified?". That needs a recorded baseline, which is the one idea I read in the FSM
 * factory (HMAC-signed evidence records binding a gate result to a content digest) and rejected
 * in DESIGN.md as over-engineering for a non-adversarial team. It is not about adversaries. It
 * is about concurrency, and I was wrong.
 *
 * Deliberately simpler than that factory's version: plain sha256, no HMAC, no hash chain. A
 * worker here has no incentive to forge a seal, and the threat model is an accident.
 */
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { parseTask, globMatch, walk } from '../gates/lib/util.mjs'

const SEALS = 'factory/state/seals.json'

const argv = process.argv.slice(2)
const all = argv.includes('--all')
const taskId = argv.find(a => /^T\d{3}$/.test(a))
const noteIdx = argv.indexOf('--note')
const note = noteIdx >= 0 ? argv[noteIdx + 1] : ''

if (!taskId && !all) {
  console.error('usage: seal.mjs T006 [--note "..."]   |   seal.mjs --all [--note "..."]')
  process.exit(2)
}

/**
 * `--all` re-seals every task whose status is `done`.
 *
 * Needed because a later task legitimately edits files an earlier task sealed — T011 touched
 * files sealed by T003, T004, T005, T006, T007 and T008 to close their coverage defects. While
 * T011 was open the gate authorised those changes ("claimed by open task T011"); the moment I
 * marked it done the authorisation vanished and the gate correctly blocked my own commit.
 *
 * So accepting a task's work means re-sealing every task it touched, not just itself. Doing that
 * by hand is six commands I would eventually forget, which is how an integrity check rots.
 */
const ids = all
  ? readdirSync('factory/state/tasks').filter(n => n.endsWith('.md')).map(n => n.slice(0, 4))
      .filter(id => { const t = parseTask(id); return t && t.status === 'done' }).sort()
  : [taskId]

for (const id of ids) sealOne(id)
process.exit(0)

function sealOne(taskId) {
const task = parseTask(taskId)
if (!task) { console.error(`task ${taskId} not found`); return }

const globs = (Array.isArray(task.allowed) ? task.allowed : [])
  .filter(g => g.startsWith('src/') || g.startsWith('test/') || g.startsWith('scenes/') || g.startsWith('tools/'))
if (globs.length === 0) { console.log(`${taskId}: owns no source files; nothing to seal`); return }

// Candidate files = everything under the repo's source roots that matches a boundary glob.
const roots = ['src', 'test', 'scenes', 'tools'].filter(existsSync)
const candidates = roots.flatMap(r => walk(r))   // NB: not `all` — that is the --all flag
const files = candidates.filter(f => globs.some(g => globMatch(g, f))).sort()

const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex').slice(0, 16)

const db = existsSync(SEALS) ? JSON.parse(readFileSync(SEALS, 'utf8')) : { version: 1, seals: {} }
db.seals[taskId] = {
  attempt: task.attempt ?? '1',
  note,
  globs,
  files: Object.fromEntries(files.map(f => [f, sha(f)])),
}
// Stable key order so the file does not churn in diffs.
db.seals = Object.fromEntries(Object.keys(db.seals).sort().map(k => [k, db.seals[k]]))
writeFileSync(SEALS, JSON.stringify(db, null, 2) + '\n')

console.log(`sealed ${taskId}: ${files.length} file(s) at attempt ${task.attempt}`)
if (!all) for (const f of files) console.log(`  ${sha(f)}  ${f}`)
}
