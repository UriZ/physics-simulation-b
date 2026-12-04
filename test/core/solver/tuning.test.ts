/**
 * `src/core/solver/tuning.ts` is the only place a solver constant may live (ADR-002), and two
 * numbers in it are duplicated elsewhere in the tree because this file did not exist when those
 * modules were written. These tests are the mechanism that keeps the duplicates honest: they
 * read the other files and compare, so a drift is a red test rather than a mystery.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { SOLVER } from '../../../src/core/solver/tuning'
import { COLLIDE } from '../../../src/core/collide/tuning'

const ROOT = new URL('../../../', import.meta.url).pathname
const read = (p: string): string => readFileSync(ROOT + p, 'utf8')

/** The first numeric literal on the line that defines `name`. */
function literal(src: string, name: string): number {
  const m = new RegExp(`${name}[^\\n]*?=\\s*([^\\n]+)`).exec(src)
  if (!m) throw new Error(`no definition of ${name}`)
  const n = /\(?\s*(-?\d+(?:\.\d+)?)/.exec(m[1])
  if (!n) throw new Error(`no numeric literal on "${m[0]}"`)
  return Number(n[1])
}

describe('SOLVER', () => {
  it('exports exactly the contract surface, with no extra tunable hiding elsewhere', () => {
    expect(Object.keys(SOLVER).sort()).toEqual([
      'baumgarte', 'linearSlop', 'maxAngularCorrection', 'maxLinearCorrection',
      'positionIterations', 'restitutionThreshold', 'velocityIterations',
    ])
    for (const [k, v] of Object.entries(SOLVER)) {
      expect(Number.isFinite(v), `${k} = ${v}`).toBe(true)
      expect(v, `${k} = ${v}`).toBeGreaterThan(0)
    }
  })

  it('agrees with the contract starting values', () => {
    expect(SOLVER.velocityIterations).toBe(8)
    expect(SOLVER.positionIterations).toBe(3)
    expect(SOLVER.baumgarte).toBe(0.2)
    expect(SOLVER.maxLinearCorrection).toBe(0.2)
    expect(SOLVER.maxAngularCorrection).toBeCloseTo((8 / 180) * Math.PI, 15)
    expect(SOLVER.restitutionThreshold).toBe(0.5)
  })

  it('takes linearSlop from COLLIDE rather than restating it', () => {
    expect(SOLVER.linearSlop).toBe(COLLIDE.linearSlop)
    // Structural, not coincidental: the value is read from the narrowphase's tuning file, so
    // there is exactly one literal in the tree and no way for the two to drift.
    const src = read('src/core/solver/tuning.ts')
    expect(src).toMatch(/import\s*\{\s*COLLIDE\s*\}\s*from\s*'\.\.\/collide\/tuning'/)
    expect(src).toMatch(/linearSlop:\s*COLLIDE\.linearSlop/)
    expect(/linearSlop:\s*0?\.\d/.test(src), 'tuning.ts restates linearSlop as a literal').toBe(false)
  })

  it('matches the correction limits still duplicated in src/core/joints/solve.ts', () => {
    // T005 could not import this file (it did not exist) and left two local copies. Until they
    // are folded in, this test is what stops them drifting; if it fails, fold the joint locals
    // into SOLVER rather than editing the numbers to match.
    const src = read('src/core/joints/solve.ts')
    expect(literal(src, 'MAX_LINEAR_CORRECTION')).toBe(SOLVER.maxLinearCorrection)
    expect(literal(src, 'MAX_ANGULAR_CORRECTION')).toBe(8)
    expect(SOLVER.maxAngularCorrection).toBeCloseTo((8 / 180) * Math.PI, 15)
  })

  it('matches the slop still duplicated in test/core/joints/harness.ts', () => {
    expect(literal(read('test/core/joints/harness.ts'), 'LINEAR_SLOP')).toBe(SOLVER.linearSlop)
  })
})
