/**
 * Design-stage gate. Contracts are prose, so this checks the mechanical properties that make a
 * contract usable rather than its content: every contract has the sections implementers rely on,
 * the dependency graph between contracts is acyclic, and no two contracts claim the same files.
 *
 * The overlapping-ownership check is the valuable one — two contracts both owning
 * src/core/collide/** is how you get two agents writing the same module in parallel.
 */
import { walk, read, globMatch, ok, fail } from './lib/util.mjs'

export const name = 'contracts'

const SECTIONS = ['## Exports', '## Invariants', '## Conventions', '## Ownership', '## Dependencies', '## Out of scope']

export async function run() {
  const files = walk('factory/contracts', ['.md'])
  if (files.length === 0) return fail('factory/contracts/ is empty — implementers have no seam definitions')

  const bad = []
  const details = []
  const owns = new Map()
  const deps = new Map()

  for (const f of files) {
    const src = read(f) ?? ''
    const lines = src.split('\n').length
    const missing = SECTIONS.filter(s => !src.includes(s))
    if (missing.length) bad.push(`${f}: missing section(s) ${missing.join(', ')}`)

    // Globs come ONLY from list items in the Ownership section. Taking any backticked token
    // containing "/" turned a path mentioned in prose into a phantom glob (arch1 T001 feedback).
    const ownSection = src.split('## Ownership')[1]?.split('\n## ')[0] ?? ''
    const globs = [...ownSection.matchAll(/^\s*[-*]\s*`([^`]+)`/gm)].map(m => m[1]).filter(g => g.includes('/'))
    owns.set(f, globs)
    if (globs.length === 0) bad.push(`${f}: Ownership section declares no file globs — the task's allowed: list comes from here`)

    const depSection = src.split('## Dependencies')[1]?.split('\n## ')[0] ?? ''
    deps.set(f, [...depSection.matchAll(/`?(factory\/contracts\/[\w.-]+\.md)`?/g)].map(m => m[1]))
    if (lines > 160) bad.push(`${f}: ${lines} lines — a contract over 160 lines is a seam in the wrong place (brief says ~120)`)
    else if (lines > 120) details.push(`advisory ${f}: ${lines} lines — brief targets ~120`)
    details.push(`${f}: ${lines}L owns ${globs.join(' ') || '(nothing)'}${deps.get(f).length ? ' | deps ' + deps.get(f).map(d => d.split('/').pop()).join(',') : ''}`)
  }

  // Overlapping ownership between contracts.
  const names = [...owns.keys()]
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      for (const a of owns.get(names[i])) {
        for (const b of owns.get(names[j])) {
          if (a === b || globMatch(a, b.replace(/\*+/g, 'x')) || globMatch(b, a.replace(/\*+/g, 'x'))) {
            bad.push(`ownership overlap: ${names[i]} (${a}) and ${names[j]} (${b}) — two agents would edit the same files`)
          }
        }
      }
    }
  }

  // Cycle detection over the declared contract DAG.
  const colour = new Map()
  const cycle = (n, path) => {
    if (colour.get(n) === 'black') return false
    if (colour.get(n) === 'grey') { bad.push('contract dependency cycle: ' + [...path, n].join(' -> ')); return true }
    colour.set(n, 'grey')
    for (const d of deps.get(n) ?? []) if (cycle(d, [...path, n])) break
    colour.set(n, 'black')
    return false
  }
  for (const n of names) cycle(n, [])

  return bad.length
    ? fail(`${bad.length} contract problem(s)`, [...bad, ...details])
    : ok(`${files.length} contract(s), sections complete, ownership disjoint, DAG acyclic`, details)
}
