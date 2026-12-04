/** §1.1: typecheck, production build and the test suite must all be green. */
import { has, sh, ok, fail, globMatch } from './lib/util.mjs'

export const name = 'build'

export async function run(ctx) {
  if (!has('package.json')) return fail('package.json missing')
  if (!has('node_modules')) return fail('node_modules missing — run npm install')

  // `vite build` bundles through index.html, so it cannot pass before ui-dev creates
  // src/app/main.ts. Same owner-aware treatment as the api and invariants gates: skip with a
  // named owner rather than reddening every core task's gate.
  const appExists = has('src/app/main.ts')
  const ownsApp = Array.isArray(ctx?.task?.allowed) &&
    ctx.task.allowed.some(g => globMatch(g, 'src/app/main.ts'))
  const terminal = ctx?.stage === 'report' || ctx?.stage === 'all'
  const bundle = appExists || ownsApp || terminal

  const steps = [
    ['typecheck', 'npx tsc --noEmit -p tsconfig.json'],
    ...(bundle ? [['build', 'npm run build --silent']] : []),
    ['test', 'npm test --silent'],
  ]
  const details = bundle ? [] : ['vite bundle SKIPPED — src/app/main.ts absent [assigned ui-dev / T015]']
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
