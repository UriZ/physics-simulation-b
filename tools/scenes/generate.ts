#!/usr/bin/env -S npx tsx
/**
 * Emits all eight §6 benchmark scenes into `scenes/`.
 *
 *   npx tsx tools/scenes/generate.ts
 *
 * Deterministic by construction: no clock, no `Math.random()`, and the one scene that scatters
 * (`08-stress-300`) draws from a literal-seeded LCG. Running it twice produces byte-identical
 * files, which is what makes the committed JSON reviewable — a diff in `scenes/` without a diff
 * in `tools/scenes/` means somebody hand-edited generated output.
 */
import { mkdirSync } from 'node:fs'
import { OUT_DIR } from './lib'
import * as s01 from './01-projectile'
import * as s02 from './02-stack'
import * as s03 from './03-ramp-friction'
import * as s04 from './04-pendulum'
import * as s05 from './05-newtons-cradle'
import * as s06 from './06-attractor'
import * as s07 from './07-domino-rules'
import * as s08 from './08-stress-300'

const GENERATORS = [s01, s02, s03, s04, s05, s06, s07, s08]

mkdirSync(OUT_DIR, { recursive: true })
for (const g of GENERATORS) {
  g.emit()
  console.log(`wrote ${OUT_DIR}/${g.stem}.json`)
}
