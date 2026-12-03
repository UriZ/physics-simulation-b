/** §1.1: typecheck, production build and the test suite must all be green. */
import { has, sh, ok, fail } from './lib/util.mjs'

export const name = 'build'

export async function run() {
  if (!has('package.json')) return fail('package.json missing')
  if (!has('node_modules')) return fail('node_modules missing — run npm install')

  const steps = [
    ['typecheck', 'npx tsc --noEmit -p tsconfig.json'],
    ['build', 'npm run build --silent'],
    ['test', 'npm test --silent'],
  ]
  const details = []
  const red = []
  for (const [label, cmd] of steps) {
    const r = sh(cmd, { timeout: 600000 })
    if (r.code === 0) {
      const tail = r.out.split('\n').filter(Boolean).slice(-3).join(' | ')
      details.push(`${label}: PASS  ${tail.slice(0, 220)}`)
    } else {
      red.push(label)
      details.push(`${label}: FAIL (exit ${r.code})`)
      details.push(...r.out.split('\n').filter(Boolean).slice(-45))
    }
  }
  return red.length === 0
    ? ok('typecheck + build + test all pass', details)
    : fail(`red: ${red.join(', ')}`, details)
}
