/**
 * `src/core/solver/tuning.ts` is the only place a solver constant may live (ADR-002). Three
 * numbers used to be duplicated elsewhere in the tree, because this file did not exist when
 * those modules were written; T016 folded all three in. These tests now pin the *structure* that
 * makes the fold-in real — the other two files must import `SOLVER` and must not restate a
 * literal — rather than comparing two copies, because there is no longer a second copy to
 * compare against.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { SOLVER } from '../../../src/core/solver/tuning'
import { COLLIDE } from '../../../src/core/collide/tuning'
import { LINEAR_SLOP } from '../joints/harness'

const ROOT = new URL('../../../', import.meta.url).pathname
const read = (p: string): string => readFileSync(ROOT + p, 'utf8')

describe('SOLVER', () => {
  it('exports exactly the contract surface, with no extra tunable hiding elsewhere', () => {
    expect(Object.keys(SOLVER).sort()).toEqual([
      'baumgarte', 'linearSlop', 'maxAngularCorrection', 'maxLinearCorrection',
      'positionIterations', 'relaxIterations', 'restitutionIterations', 'restitutionThreshold',
      'velocityIterations',
    ])
    for (const [k, v] of Object.entries(SOLVER)) {
      expect(Number.isFinite(v), `${k} = ${v}`).toBe(true)
      expect(v, `${k} = ${v}`).toBeGreaterThan(0)
    }
  })

  it('agrees with the tuned values T016 chose, and the contract values it left alone', () => {
    // Retuned by T016 against the ten-box stack and the §5 frame budget; the reasoning and the
    // measurement tables are in the comments on each field. Pinned exhaustively on purpose: a
    // change to any of them is a tuning decision and must come with a before/after measurement.
    expect(SOLVER.velocityIterations).toBe(24)
    expect(SOLVER.relaxIterations).toBe(4)
    // T018, against a five-disc chain struck from the end the `ContactArray` order runs away
    // from: 0.545 / 0.599 / 0.627 / 0.627 of the incident speed at 1 / 2 / 4 / 8 passes.
    expect(SOLVER.restitutionIterations).toBe(4)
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

  it('owns the correction limits the joint position pass uses', () => {
    // T005 could not import this file (it did not exist) and left two local copies with the
    // same values. T016 folded them in, so what there is to assert is that the fold-in holds:
    // the joint module reads SOLVER and restates no literal of its own.
    const src = read('src/core/joints/solve.ts')
    expect(src).toMatch(/import\s*\{\s*SOLVER\s*\}\s*from\s*'\.\.\/solver\/tuning'/)
    expect(src).toMatch(/MAX_LINEAR_CORRECTION\s*=\s*SOLVER\.maxLinearCorrection/)
    expect(src).toMatch(/MAX_ANGULAR_CORRECTION\s*=\s*SOLVER\.maxAngularCorrection/)
    expect(SOLVER.maxAngularCorrection).toBeCloseTo((8 / 180) * Math.PI, 15)
    // And that the joint tests' own slop is this one, not a third copy.
    const h = read('test/core/joints/harness.ts')
    expect(h).toMatch(/LINEAR_SLOP\s*=\s*SOLVER\.linearSlop/)
    expect(LINEAR_SLOP).toBe(SOLVER.linearSlop)
  })

  it('leaves no solver literal behind in either folded-in file', () => {
    // The failure this guards is a later retune of one side only: a literal reappearing here is
    // how the two silently drift apart again.
    expect(/MAX_LINEAR_CORRECTION\s*=\s*[\d.]/.test(read('src/core/joints/solve.ts'))).toBe(false)
    expect(/MAX_ANGULAR_CORRECTION\s*=\s*\(?[\d.]/.test(read('src/core/joints/solve.ts'))).toBe(false)
    expect(/LINEAR_SLOP\s*=\s*0?\.\d/.test(read('test/core/joints/harness.ts'))).toBe(false)
  })
})
