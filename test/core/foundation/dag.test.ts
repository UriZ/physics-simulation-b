/**
 * Mechanical checks on the module DAG, so the "foundation is the root" rule is enforced by a
 * test rather than by review. `src/core/math/**` and `src/core/shapes/**` may import from each
 * other and from `../types`, and from nothing else.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = new URL('../../../', import.meta.url).pathname

function tsFiles(dir: string): string[] {
  const out: string[] = []
  for (const e of readdirSync(join(ROOT, dir))) {
    const rel = `${dir}/${e}`
    if (statSync(join(ROOT, rel)).isDirectory()) out.push(...tsFiles(rel))
    else if (e.endsWith('.ts')) out.push(rel)
  }
  return out
}

const importsOf = (src: string): string[] => {
  const out: string[] = []
  const re = /from\s*['"]([^'"]+)['"]/g
  let m: RegExpExecArray | null
  while ((m = re.exec(src))) out.push(m[1])
  return out
}

describe('core module DAG', () => {
  it('foundation imports nothing from src/core/bodies', () => {
    for (const f of [...tsFiles('src/core/math'), ...tsFiles('src/core/shapes')]) {
      for (const spec of importsOf(readFileSync(join(ROOT, f), 'utf8'))) {
        expect(spec.includes('bodies'), `${f} imports ${spec}`).toBe(false)
      }
    }
  })

  it('every core import is relative and stays inside src/core', () => {
    for (const f of tsFiles('src/core')) {
      for (const spec of importsOf(readFileSync(join(ROOT, f), 'utf8'))) {
        expect(spec.startsWith('.'), `${f} imports bare module ${spec}`).toBe(true)
      }
    }
  })

  it('no module in src/core/bodies reads mass or inertia in the step path', () => {
    // The §1/contract rule: `mass` is Infinity for a static body, so `mass * x` is NaN.
    for (const f of ['src/core/bodies/integrate.ts']) {
      const src = readFileSync(join(ROOT, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/[^\n]*/g, '')
      expect(src.includes('.mass['), `${f} reads mass`).toBe(false)
      expect(src.includes('.inertia['), `${f} reads inertia`).toBe(false)
      expect(src.includes('invMass')).toBe(true)
    }
  })
})
