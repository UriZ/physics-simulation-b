/**
 * §7 browser gate. Runs browser-qa's Playwright suite against the real app.
 * Reports "not implemented yet" as a FAIL rather than a skip, because §7 is graded by a
 * browser script and an unrun browser check is indistinguishable from a broken one.
 */
import { has, sh, walk, read, ok, fail } from './lib/util.mjs'

export const name = 'browser'

export async function run() {
  if (!has('node_modules')) return fail('node_modules missing — run npm install')
  const files = walk('test/browser', ['.ts', '.mjs', '.js'])
  if (files.length === 0) return fail('test/browser/ is empty — the §7 automation contract is unverified')

  const pkg = JSON.parse(read('package.json') ?? '{}')
  const cmd = pkg.scripts?.['test:browser'] ? 'npm run test:browser --silent' : 'npx playwright test'
  const r = sh(cmd, { timeout: 900000 })
  const out = r.out.split('\n')
  const details = [`command: ${cmd}`, `browser test files: ${files.length}`,
    ...out.filter(l => /passed|failed|flaky|Error|✘|✓|console\.error|testid/i.test(l)).slice(-60)]
  return r.code === 0
    ? ok('§7 browser contract verified', details)
    : fail('§7 browser contract RED', details)
}
