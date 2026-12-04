/**
 * Physics oracle gate. Runs test/oracle/ — the suite owned by invariant-engineer.
 *
 * Kept separate from the `build` gate deliberately: `npm test` going green tells you the code
 * does what its author expected, while this suite tells you the simulation obeys physics.
 * They fail for different reasons and the orchestrator needs to see which one went red.
 */
import { has, sh, walk, ok, fail, skip, globMatch } from './lib/util.mjs'

export const name = 'invariants'

export async function run(ctx) {
  if (!has('node_modules')) return fail('node_modules missing — run npm install')
  const files = walk('test/oracle', ['.ts'])
  if (files.length === 0) {
    const owns = Array.isArray(ctx?.task?.allowed) &&
      ctx.task.allowed.some(g => globMatch(g, 'test/oracle/x.ts'))
    const terminal = ctx?.stage === 'report' || ctx?.stage === 'all'
    if (owns || terminal) return fail('test/oracle/ is empty — no physics oracle exists, so correctness is unverified')
    return skip('no physics oracle exists yet — correctness unverified', 'invariant-engineer / T014')
  }
  const r = sh('npx vitest run test/oracle --reporter=basic', { timeout: 600000 })
  const out = r.out.split('\n')
  const interesting = out.filter(l =>
    /Tests|Test Files|✓|×|✗|FAIL|AssertionError|expected|Duration/.test(l)).slice(-60)
  const details = [`oracle files: ${files.length} (${files.map(f => f.split('/').pop()).join(' ')})`, ...interesting]
  return r.code === 0
    ? ok(`oracle suite green (${files.length} files)`, details)
    : fail('oracle suite RED — a physical invariant is violated', details)
}
