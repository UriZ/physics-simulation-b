#!/usr/bin/env node
/**
 * Regenerate factory/state/BOARD.md from the task files. BOARD.md is derived data — the task
 * files are the truth — so it can always be rebuilt and never needs to be hand-reconciled.
 *
 *   node factory/bin/board.mjs
 */
import { readdirSync, writeFileSync } from 'node:fs'
import { parseTask } from '../gates/lib/util.mjs'

const dir = 'factory/state/tasks'
const ids = readdirSync(dir).filter(f => f.endsWith('.md')).map(f => f.slice(0, 4)).sort()
const tasks = ids.map(parseTask).filter(Boolean)

const ICON = { done: 'done', ready: 'ready', 'in-progress': 'WIP', gated: 'gated', blocked: 'BLOCKED', abandoned: 'cut' }
const rows = tasks.map(t => {
  const gates = (t.raw.match(/^\*\*Verdict\*\*: (PASS|FAIL)/gm) ?? []).map(s => s.endsWith('PASS') ? 'P' : 'F').join('')
  return `| ${t.id} | ${t.title} | ${t.stage} | ${t.owner} | ${ICON[t.status] ?? t.status} | ${t.attempt}/${t.budget} | ${gates || '-'} |`
})

const byStatus = {}
for (const t of tasks) byStatus[t.status] = (byStatus[t.status] ?? 0) + 1

writeFileSync('factory/state/BOARD.md', `# Board

Derived from \`factory/state/tasks/\`. Regenerate with \`node factory/bin/board.mjs\` — never
hand-edit, because the task files are the source of truth and this would drift.

**${tasks.length} tasks** — ${Object.entries(byStatus).map(([k, v]) => `${v} ${k}`).join(', ') || 'none'}

| id | title | stage | owner | status | att | gates |
|---|---|---|---|---|---|---|
${rows.join('\n')}

Gates column: one character per gatekeeper verdict in order, P=PASS F=FAIL. \`FP\` means it was
sent back once and passed on the second attempt.
`)
console.log(`BOARD.md: ${tasks.length} tasks`)
