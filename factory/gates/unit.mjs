/**
 * Narrow build gate for core modules that are not yet reachable from the public surface:
 * typecheck + the vitest suite, but NOT `vite build`.
 *
 * Added mid-build (see CHANGELOG). The `build` gate runs `npm run build`, which bundles the app
 * through index.html — so it cannot pass until `ui-dev` has created src/app/main.ts, and the
 * `api` gate cannot pass until world.md is implemented and src/core/index.ts exists. Forcing an
 * early core module through those would make every slice-1 handoff red for reasons that have
 * nothing to do with the work, which trains agents to hand off red gates. That is the failure
 * this stage exists to prevent.
 */
import { has, sh, ok, fail } from './lib/util.mjs'

export const name = 'unit'

export async function run() {
  if (!has('node_modules')) return fail('node_modules missing — run npm install')
  const details = []
  const red = []

  const tsc = sh('npx tsc --noEmit -p tsconfig.json')
  if (tsc.code === 0) details.push('typecheck: PASS')
  else { red.push('typecheck'); details.push('typecheck: FAIL'); details.push(...tsc.out.split('\n').filter(Boolean).slice(0, 40)) }

  const vt = sh('npx vitest run --reporter=basic', { timeout: 600000 })
  const lines = vt.out.split('\n').filter(l => /Test Files|Tests |×|✗|FAIL|AssertionError|expected/.test(l)).slice(-40)
  if (vt.code === 0) details.push('tests: PASS', ...lines.slice(-4))
  else { red.push('tests'); details.push('tests: FAIL', ...lines) }

  return red.length === 0 ? ok('typecheck + unit tests pass', details) : fail(`red: ${red.join(', ')}`, details)
}
