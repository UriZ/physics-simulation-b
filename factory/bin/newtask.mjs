#!/usr/bin/env node
/**
 * Scaffold a task file — the factory's only legal handoff envelope.
 *
 *   node factory/bin/newtask.mjs --title "..." --stage core-impl --owner physics-dev \
 *        --allowed "src/core/collide/**,test/core/collide/**" [--forbidden "src/core/index.ts"] \
 *        [--contracts "factory/contracts/collide.md"] [--depends T003,T004] [--budget 3]
 *
 * Exists so that a task can never be created without a stage, an owner and a file boundary —
 * the three fields every gate depends on. Prints the new task's path.
 */
import { readdirSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { execSync } from 'node:child_process'

const argv = process.argv.slice(2)
const flag = (n, d = null) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d }
const list = (n) => (flag(n) ?? '').split(',').map(s => s.trim()).filter(Boolean)

const title = flag('title')
const stage = flag('stage')
const owner = flag('owner')
const allowed = list('allowed')
const STAGES = ['design', 'core-unit', 'core-impl', 'oracle', 'stability', 'app-impl', 'browser-qa', 'scenes', 'report']

if (!title || !stage || !owner || allowed.length === 0) {
  console.error('usage: newtask.mjs --title T --stage S --owner O --allowed "glob,glob" [--forbidden g] [--contracts c] [--depends T001] [--budget 3]')
  console.error('stages: ' + STAGES.join(', '))
  process.exit(2)
}
if (!STAGES.includes(stage)) { console.error(`unknown stage "${stage}"; one of: ${STAGES.join(', ')}`); process.exit(2) }

const dir = 'factory/state/tasks'
mkdirSync(dir, { recursive: true })
const nums = readdirSync(dir).map(f => parseInt(f.slice(1, 4), 10)).filter(Number.isInteger)
const id = 'T' + String((nums.length ? Math.max(...nums) : 0) + 1).padStart(3, '0')
const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48)
const path = `${dir}/${id}-${slug}.md`
if (existsSync(path)) { console.error('already exists: ' + path); process.exit(1) }

const base = (() => {
  try { return execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim() } catch { return '' }
})()

const yamlList = (k, v) => v.length ? `${k}:\n${v.map(x => '  - ' + x).join('\n')}\n` : `${k}: []\n`

writeFileSync(path, `---
id: ${id}
title: ${title}
stage: ${stage}
owner: ${owner}
status: ready
attempt: 1
base: ${base}
budget: ${flag('budget', '3')}
${yamlList('allowed', allowed)}${yamlList('forbidden', list('forbidden'))}${yamlList('depends_on', list('depends'))}${yamlList('contracts', list('contracts'))}---

## Brief

<!-- Written by the orchestrator. What to build, in terms of the contract. -->

## Acceptance

<!-- Falsifiable statements only: each must be checkable by a command or a number. -->
- [ ] \`node factory/gates/gate.mjs ${stage} --task ${id}\` exits 0

<!-- Agents append "## Handoff — role — timestamp"; the gatekeeper appends "## Gate — attempt N". -->
`)
console.log(path)
