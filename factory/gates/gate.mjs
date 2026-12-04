#!/usr/bin/env node
/**
 * Deterministic gate runner.
 *
 *   node factory/gates/gate.mjs <stage> [--task T007] [--json] [--only name,name]
 *
 * Stages map to gate sets. Gates fail closed: a gate that throws is a FAIL, never a skip,
 * because "the check did not run" and "the check passed" must never look the same.
 *
 * Exit code 0 = every gate in the set passed. Non-zero = at least one FAIL.
 * The gatekeeper agent runs this first and has no discretion to pass a red result.
 */
import { parseTask } from './lib/util.mjs'

// `seals` runs FIRST in every stage. It is the 29 ms gate, it is the one that catches a
// brief/boundary conflict, and — solver-surgeon's point — `boundaries` *passing* reads as
// permission, so a specialist that saw the seals objection in the first second would have asked
// before doing the work rather than after. Ordering is free; the information arrives 30 s earlier.
const STAGES = {
  design: ['contracts'],
  // 'core-unit' is for modules not yet reachable from src/core/index.ts (no api/vite-build yet).
  'core-unit': ['seals', 'boundaries', 'constraints', 'unit'],
  'core-impl': ['seals', 'boundaries', 'constraints', 'api', 'build'],
  oracle: ['seals', 'boundaries', 'constraints', 'invariants', 'build'],
  stability: ['seals', 'boundaries', 'constraints', 'unit', 'api', 'invariants'],
  'app-impl': ['seals', 'boundaries', 'constraints', 'testids', 'build'],
  'browser-qa': ['boundaries', 'constraints', 'testids', 'browser'],
  scenes: ['seals', 'boundaries', 'constraints', 'scenes', 'build'],
  report: ['seals', 'constraints', 'api', 'build', 'invariants', 'scenes'],
  all: ['seals', 'constraints', 'api', 'build', 'invariants', 'scenes', 'testids', 'browser'],
  // 'quick' is for the orchestrator's own mid-flight sanity checks, not for a handoff.
  quick: ['constraints', 'api'],
}

const LOADERS = {
  boundaries: () => import('./boundaries.mjs'),
  constraints: () => import('./constraints.mjs'),
  api: () => import('./api.mjs'),
  build: () => import('./build.mjs'),
  unit: () => import('./unit.mjs'),
  seals: () => import('./seals.mjs'),
  invariants: () => import('./invariants.mjs'),
  scenes: () => import('./scenes.mjs'),
  testids: () => import('./testids.mjs'),
  browser: () => import('./browser.mjs'),
  contracts: () => import('./contracts.mjs'),
}

const argv = process.argv.slice(2)
const stage = argv.find(a => !a.startsWith('-')) ?? 'quick'
const flag = (n) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : null }
const asJson = argv.includes('--json')
const only = flag('only')?.split(',').map(s => s.trim())
const taskId = flag('task')

if (!STAGES[stage]) {
  console.error(`unknown stage "${stage}". known: ${Object.keys(STAGES).join(', ')}`)
  process.exit(2)
}

const task = taskId ? parseTask(taskId) : null
if (taskId && !task) {
  console.error(`task ${taskId} not found under factory/state/tasks/ — the task file is the handoff channel (PROTOCOL §1)`)
  process.exit(2)
}

const set = (only ?? STAGES[stage]).filter(g => LOADERS[g])
const ctx = { stage, task, taskId }
const results = []

for (const g of set) {
  const t0 = Date.now()
  try {
    const mod = await LOADERS[g]()
    const r = await mod.run(ctx)
    results.push({ gate: g, ok: !!r.ok, skipped: !!r.skipped, summary: r.summary, details: r.details ?? [], ms: Date.now() - t0 })
  } catch (e) {
    // Fail closed.
    results.push({ gate: g, ok: false, summary: `gate crashed: ${e.message}`, details: [String(e.stack ?? e)], ms: Date.now() - t0 })
  }
}

// Terminal stages must have every artifact; a SKIP there is a FAIL.
const terminal = stage === 'report' || stage === 'all'
const verdict = (r) => (r.skipped ? (terminal ? 'FAIL' : 'SKIP') : r.ok ? 'PASS' : 'FAIL')
const allOk = results.every(r => verdict(r) === 'PASS' || verdict(r) === 'SKIP')
const line = results.map(r => `${r.gate}:${verdict(r)}`).join(' ')

if (asJson) {
  console.log(JSON.stringify({ stage, task: taskId ?? null, ok: allOk, line, results }, null, 2))
} else {
  console.log(`\n=== GATE ${stage}${taskId ? ' / ' + taskId : ''} ===`)
  for (const r of results) {
    console.log(`\n[${verdict(r)}] ${r.gate} (${r.ms}ms) — ${r.summary}`)
    for (const d of r.details) console.log('    ' + d)
  }
  console.log(`\nGATE_RESULT ${allOk ? 'PASS' : 'FAIL'} :: ${line}`)
  console.log('(paste the GATE_RESULT line into your handoff)\n')
}

process.exit(allOk ? 0 : 1)
