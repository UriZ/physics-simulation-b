/**
 * §6 benchmark-scene gate. Checks the eight required filenames exist, parse as §3 scenes,
 * load into a real world, and survive 600 steps without throwing or producing a non-finite value.
 * The *behavioural* assertions (does 04 actually swing with the right period) belong to
 * scene-author's test/scenes/ suite — this gate only proves the corpus is present and sane.
 */
import { has, read, sh, ok, fail } from './lib/util.mjs'
import { writeFileSync, mkdirSync } from 'node:fs'

export const name = 'scenes'

export const REQUIRED = [
  '01-projectile', '02-stack', '03-ramp-friction', '04-pendulum',
  '05-newtons-cradle', '06-attractor', '07-domino-rules', '08-stress-300',
]

const DRIVER = `
import { loadScene } from '../../../src/core/index'
import { readFileSync } from 'node:fs'
const stems = ${JSON.stringify(REQUIRED)}
let bad = 0
for (const stem of stems) {
  try {
    const scene = JSON.parse(readFileSync('scenes/' + stem + '.json', 'utf8'))
    if (scene.version !== 1) throw new Error('version is ' + scene.version + ', expected 1')
    // The clock is injected from OUTSIDE src/core: SPEC §1.4 bans Date.now/performance.now
    // inside the core, so WorldStats.stepTimeMs is only non-zero when a caller supplies one.
    const w = loadScene(scene, { clock: () => performance.now() } as never)
    const n0 = w.bodies().length
    if (n0 === 0) throw new Error('loaded 0 bodies')
    for (let i = 0; i < 600; i++) w.step()
    for (const b of w.bodies()) {
      const v = [b.position.x, b.position.y, b.angle, b.velocity.x, b.velocity.y, b.angularVelocity]
      if (!v.every(Number.isFinite)) throw new Error('non-finite state on ' + b.id + ': ' + JSON.stringify(v))
    }
    console.log('SCENE ' + stem + ' PASS bodies=' + n0 + ' after600=' + w.bodies().length +
                ' stepMs=' + w.stats().stepTimeMs.toFixed(3) + ' score=' + w.score())
  } catch (e) {
    bad++
    console.log('SCENE ' + stem + ' FAIL ' + (e && e.message ? e.message : String(e)))
  }
}
console.log('SCENES_TOTAL ' + (bad === 0 ? 'PASS' : 'FAIL') + ' ' + bad + ' failing')
process.exit(bad === 0 ? 0 : 1)
`

export async function run() {
  const missing = REQUIRED.filter(s => !has(`scenes/${s}.json`))
  if (missing.length === REQUIRED.length) return fail('no benchmark scenes exist yet (§6 requires all eight)')

  const details = []
  let bad = missing.length
  if (missing.length) details.push('MISSING (§6 filenames are required): ' + missing.map(s => s + '.json').join(' '))

  // Parse everything that does exist, even if the core cannot load it yet.
  for (const stem of REQUIRED.filter(s => has(`scenes/${s}.json`))) {
    try { JSON.parse(read(`scenes/${stem}.json`)) } catch (e) { bad++; details.push(`${stem}.json: invalid JSON — ${e.message}`) }
  }

  if (has('src/core/index.ts') && has('node_modules')) {
    mkdirSync('factory/gates/.tmp', { recursive: true })
    writeFileSync('factory/gates/.tmp/scene-driver.ts', DRIVER)
    const r = sh('npx tsx factory/gates/.tmp/scene-driver.ts', { timeout: 300000 })
    const lines = r.out.split('\n').filter(l => l.startsWith('SCENE'))
    details.push(...(lines.length ? lines : r.out.split('\n').filter(Boolean).slice(0, 25)))
    if (r.code !== 0) bad++
  } else {
    details.push('core not importable yet — ran filename + JSON checks only')
    bad++
  }

  return bad === 0
    ? ok('all eight §6 scenes present, load, and step 600 times cleanly', details)
    : fail(`scene corpus not sound (${bad} problem group(s))`, details)
}
