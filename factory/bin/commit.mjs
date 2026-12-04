#!/usr/bin/env node
/**
 * Orchestrator commit helper. Replaces `git add -A` during a wave.
 *
 *   node factory/bin/commit.mjs -m "message" <path>...
 *   node factory/bin/commit.mjs -m "message" --task T006        # the task's boundary + its file
 *   node factory/bin/commit.mjs -m "message" --factory          # factory infra only
 *
 * WHY. `git add -A` snapshots the whole working tree. During a wave that tree contains other
 * specialists' half-written files AND — the case that actually bit — transient mutation-
 * verification edits, where an agent has deliberately broken shipped code for a few seconds to
 * confirm a test catches it. One of mine swept `>=` → `>` in islands/sleep.ts into HEAD, silently,
 * past 257 green tests.
 *
 * PROTOCOL §4a already said gates are not concurrency-safe against a shared working tree. It did
 * not say `git commit` has exactly the same problem, because I had not noticed that a commit is
 * also a measurement of the tree. It is, and it is the one measurement that persists.
 *
 * So: explicit paths only, never `-A`, and the seals gate runs first and hard-blocks on a
 * sealed-file change that no open task claims.
 */
import { execFileSync, execSync } from 'node:child_process'
import { parseTask } from '../gates/lib/util.mjs'

const argv = process.argv.slice(2)
const mIdx = argv.indexOf('-m')
if (mIdx < 0 || !argv[mIdx + 1]) {
  console.error('usage: commit.mjs -m "message" <path>... | --task TNNN | --factory')
  process.exit(2)
}
const message = argv[mIdx + 1]
const rest = argv.filter((_, i) => i !== mIdx && i !== mIdx + 1)

const FACTORY = ['factory/', '.claude/', 'package.json', 'tsconfig.json',
  'vite.config.ts', 'playwright.config.ts', '.gitignore']

let paths = []
for (let i = 0; i < rest.length; i++) {
  const a = rest[i]
  if (a === '--factory') paths.push(...FACTORY)
  else if (a === '--task') {
    const t = parseTask(rest[++i])
    if (!t) { console.error('unknown task'); process.exit(2) }
    // Glob bases, not globs: git takes pathspecs. `src/core/x/**` -> `src/core/x`.
    paths.push(...(t.allowed ?? []).map(g => g.replace(/\/?\*\*?.*$/, '')), t.file)
  } else if (a.startsWith('-')) { console.error('unknown flag ' + a); process.exit(2) }
  else paths.push(a)
}
paths = [...new Set(paths)].filter(Boolean)
if (paths.length === 0) { console.error('no paths given — refusing to guess (this is the whole point)'); process.exit(2) }

if (rest.includes('-A') || rest.includes('--all')) {
  console.error('refusing -A: that is the failure this tool exists to prevent. Name the paths.')
  process.exit(2)
}

// Integrity first. A sealed-file change nobody claims is almost always a swept mutant.
const seal = (() => {
  try {
    execSync('node factory/gates/gate.mjs core-unit --only seals', { encoding: 'utf8', stdio: 'pipe' })
    return { ok: true, out: '' }
  } catch (e) { return { ok: false, out: `${e.stdout ?? ''}${e.stderr ?? ''}` } }
})()
if (!seal.ok) {
  console.error('\nSEALS GATE FAILED — refusing to commit.\n')
  console.error(seal.out.split('\n').filter(l => /CHANGED|DELETED|sealed|git diff/.test(l)).join('\n'))
  console.error('\nInspect with `git diff <file>` before anything else. If a specialist is mid')
  console.error('mutation-verification, wait for its handoff. Do NOT revert blind — reverting a')
  console.error('restoration re-installs the mutant.\n')
  process.exit(1)
}

console.log('seals: PASS')
execFileSync('git', ['add', '--', ...paths], { stdio: 'inherit' })
const staged = execSync('git diff --cached --name-only', { encoding: 'utf8' }).split('\n').filter(Boolean)
if (staged.length === 0) { console.log('nothing staged; no commit made'); process.exit(0) }
console.log(`staging ${staged.length} file(s):`)
for (const f of staged) console.log('  ' + f)

execFileSync('git', ['commit', '-q', '-m',
  message + '\n\nCo-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>'],
  { stdio: 'inherit' })
// NB: quote the format string — an unquoted `--format=%h %s` makes git read `%s` as a revision.
// My own tool's first run died here, which is a fair reminder that a helper is also code.
console.log('committed: ' + execFileSync('git', ['log', '-1', '--format=%h %s'], { encoding: 'utf8' }).trim())
