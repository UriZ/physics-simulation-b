#!/usr/bin/env node
/**
 * Check a task's ACCEPTANCE section against its boundary, before the task is dispatched.
 *
 *   node factory/bin/checkbrief.mjs T021
 *   node factory/bin/checkbrief.mjs --all
 *
 * SECOND ATTEMPT. The first scanned the whole brief for backticked paths and produced 20 warnings
 * across 21 tasks, almost all of them briefs correctly *prohibiting* a path. I narrowed it to
 * paragraphs with an instruction verb, got 16 warnings with ~3 real, and deleted it: a 5:1
 * false-positive check is worse than none because it trains you to skim past it.
 *
 * `solver-surgeon` then supplied the signal I had been missing, and it is better than anything I
 * came up with:
 *
 *   "The conflict is not in the brief and not in the boundary; it is that the two are written in
 *    different languages and never compared. Check `allowed:` against the file paths the brief's
 *    own `## Acceptance` section names. Acceptance criteria are where a brief states the
 *    deliverable, so a path appearing there is a declared intent to change it — which is exactly
 *    the signal your deleted tool lacked. I would expect near-zero false positives, because it
 *    only looks where you have already committed to an outcome, not at every path mentioned in
 *    prose."
 *
 * That is right, and it is right for a reason worth keeping: prose is argumentative and a path in
 * it may be an instruction, a prohibition or a cross-reference. An **acceptance criterion is a
 * commitment**. Scanning only commitments gives a clean signal from the same raw material.
 *
 * It would have caught all three occurrences of the mistake — T011's joints tests, T015's README,
 * T021's oracle file — at authoring time rather than at the gate.
 */
import { readdirSync } from 'node:fs'
import { parseTask, globMatch } from '../gates/lib/util.mjs'

const argv = process.argv.slice(2)
const all = argv.includes('--all')
const one = argv.find(a => /^T\d{3}$/.test(a))
if (!one && !all) {
  console.error('usage: checkbrief.mjs T021 | --all')
  process.exit(2)
}

/** Paths an acceptance item may legitimately name without the task writing to them. */
const READ_ONLY = [
  'SPEC.md', 'factory/PREAMBLE.md', 'factory/PROTOCOL.md', 'factory/DESIGN.md',
  'factory/contracts/**', 'factory/decisions/**', 'factory/gates/**', 'factory/bin/**',
  'factory/state/BOARD.md', 'factory/state/TRAPS.md', 'factory/state/seals.json',
  'package.json', 'tsconfig.json', 'vite.config.ts', 'playwright.config.ts',
]

const ids = all
  ? readdirSync('factory/state/tasks').filter(n => n.endsWith('.md')).map(n => n.slice(0, 4)).sort()
  : [one]

let bad = 0
for (const id of ids) {
  const t = parseTask(id)
  if (!t) { console.error(`${id}: not found`); continue }

  // The Acceptance block only — a commitment, not prose. Stop at the first handoff/gate/note.
  const accept = t.raw.split('## Acceptance')[1]?.split(/\n## /)[0] ?? ''
  if (!accept.trim()) { if (!all) console.log(`${id}: no Acceptance section`); continue }

  const allowed = [...(Array.isArray(t.allowed) ? t.allowed : []),
    'factory/state/tasks/**', 'factory/state/DEFECTS.md']   // always writable: the handoff channel
  const forbidden = Array.isArray(t.forbidden) ? t.forbidden : []

  // Two kinds of acceptance item name a path WITHOUT committing to write it, and both are
  // correct as written:
  //   - a parenthesised aside: "(scoped: peers are writing X)"
  //   - a NEGATIVE item: "`src/core/collide/**` untouched", "still passes", "must not change"
  // Scanning them was the last of the false positives.
  const NEGATIVE = /\b(untouched|unchanged|not touched|still pass|still green|must not|unmodified|is excluded|test-only|without a|no .* changed)\b/i
  const committed = accept
    .split('\n')
    .filter(l => !NEGATIVE.test(l))
    .join('\n')
    .replace(/\([^)]*\)/g, ' ')

  const paths = [...new Set(
    [...committed.matchAll(/`([\w./*-]*\/[\w./*-]+|[\w.-]+\.(?:ts|tsx|md|json|html|css|mjs))`/g)]
      .map(m => m[1])
      .filter(p => !p.startsWith('node factory/') && !p.includes(' ')),
  )]

  const covered = (p) => {
    const clean = p.replace(/\*+$/, '').replace(/\/$/, '')
    const hit = (g) => globMatch(g, clean) || globMatch(g, clean + '/x.ts') ||
      clean.startsWith(g.replace(/\/\*\*$/, '/')) || g.replace(/\/\*\*$/, '') === clean
    if (allowed.some(hit) || READ_ONLY.some(hit)) return true
    // A bare filename in an acceptance item ("`tuning.test.ts` still passes") is shorthand for a
    // file the boundary already grants by directory. Resolve it by basename before warning.
    if (!clean.includes('/')) {
      const byBase = (g) => globMatch(g, g.replace(/\/\*\*$/, '') + '/' + clean)
      return allowed.some(byBase) || READ_ONLY.some(byBase)
    }
    return false
  }

  const uncovered = paths.filter(p => !covered(p))
  const hitsForbidden = paths.filter(p => forbidden.some(g => globMatch(g, p)))

  if (uncovered.length || hitsForbidden.length) {
    bad++
    console.log(`\n${id} (${t.owner}) — ACCEPTANCE names ${uncovered.length + hitsForbidden.length} path(s) the boundary does not grant:`)
    for (const p of uncovered) console.log(`    ${p}   (outside allowed:)`)
    for (const p of hitsForbidden) console.log(`    ${p}   (in forbidden:)`)
    console.log(`  allowed: ${allowed.slice(0, -2).join(' ') || '(none)'}`)
    console.log('  → widen the boundary, or move the item out of Acceptance and name its real owner.')
  } else if (!all) {
    console.log(`${id}: ${paths.length} path(s) in Acceptance, all granted`)
  }
}

console.log(bad
  ? `\n${bad} task(s) whose Acceptance section asks for work the boundary forbids`
  : '\nno Acceptance/boundary conflicts')
process.exit(bad ? 1 : 0)
