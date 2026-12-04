/**
 * SPEC.md §2 conformance gate: the public surface, enforced twice.
 *  - compile time: type-check factory/gates/fixtures/api.conformance.ts, a transcription of §2
 *  - run time:     execute factory/gates/fixtures/runtime-probe.ts in BARE NODE via tsx,
 *                  which also proves §1.3 (the core imports with no DOM present)
 */
import { has, sh, ok, fail, skip, globMatch } from './lib/util.mjs'
import { writeFileSync, mkdirSync } from 'node:fs'

export const name = 'api'

const TSCONFIG = {
  compilerOptions: {
    target: 'ES2022', module: 'ESNext', moduleResolution: 'bundler',
    strict: true, noEmit: true, skipLibCheck: true, esModuleInterop: true,
    forceConsistentCasingInFileNames: true, exactOptionalPropertyTypes: false,
    types: ['node'],
  },
  include: ['factory/gates/fixtures/api.conformance.ts', 'src/core/**/*.ts'],
}

export async function run(ctx) {
  if (!has('src/core/index.ts')) {
    const owns = Array.isArray(ctx?.task?.allowed) &&
      ctx.task.allowed.some(g => globMatch(g, 'src/core/index.ts'))
    const terminal = ctx?.stage === 'report' || ctx?.stage === 'all'
    if (owns || terminal) return fail('src/core/index.ts does not exist yet')
    return skip('§2 surface not built yet — nothing to conform to', 'world.md / T012')
  }
  if (!has('node_modules')) return fail('node_modules missing — run npm install')

  const details = []
  let bad = 0

  mkdirSync('factory/gates/.tmp', { recursive: true })
  writeFileSync('factory/gates/.tmp/tsconfig.conformance.json', JSON.stringify(TSCONFIG, null, 2))
  // tsconfig lives in .tmp but paths are repo-relative, so point rootDir back at the repo.
  writeFileSync('factory/gates/.tmp/tsconfig.json', JSON.stringify(
    { ...TSCONFIG, include: TSCONFIG.include.map(p => '../../../' + p) }, null, 2))

  const tsc = sh('npx tsc -p factory/gates/.tmp/tsconfig.json')
  if (tsc.code !== 0) {
    bad++
    details.push('TYPE CONFORMANCE FAIL — §2 surface does not type-check against the fixture:')
    details.push(...tsc.out.split('\n').filter(Boolean).slice(0, 40))
  } else {
    details.push('type conformance: §2 fixture type-checks clean')
  }

  const probe = sh('npx tsx factory/gates/fixtures/runtime-probe.ts')
  const lines = probe.out.split('\n').filter(l => l.startsWith('PROBE'))
  if (lines.length === 0) {
    bad++
    details.push('RUNTIME PROBE did not run — core probably failed to import in bare Node (§1.3):')
    details.push(...probe.out.split('\n').filter(Boolean).slice(0, 25))
  } else {
    details.push(...lines)
    if (probe.code !== 0) bad++
  }

  return bad === 0
    ? ok('§2 surface conforms (types + bare-Node runtime probe)', details)
    : fail(`§2 conformance failed (${bad} of 2 checks red)`, details)
}
