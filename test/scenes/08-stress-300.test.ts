/**
 * §6 `08-stress-300`: 300 mixed circles and boxes poured into a static container.
 *
 * Four claims, and one measurement.
 *
 * The measurement needs a clock injected from outside the core (`{ clock: () => performance.now() }`):
 * ADR-012 makes the core never read one, so `WorldStats.stepTimeMs` is exactly `0` without it —
 * the correct documented value, not a stub. `harness.ts` injects it for every benchmark scene.
 *
 * **This machine is the §5 target hardware** (`machdep.cpu.brand_string` = Intel i9-9880H,
 * `hw.model` = MacBookPro16,1 — a 2019 16-inch MacBook Pro, which is exactly §5's "2019-era
 * laptop"), so the numbers below are **raw and un-derated**; T016 applied a 3.5x derate on the
 * assumption of Apple silicon and its gate had to undo it (TRAPS).
 *
 * Measured, 300 dynamic bodies, whole-step time including broadphase, narrowphase and the full
 * 24+4+3 solve:
 *
 *     window                median        p95           max
 *     pour (1..300)         2.22-2.27 ms  2.48-2.73 ms  3.6-5.0 ms
 *     settling (301..900)   0.31 ms       2.21 ms       2.61 ms
 *     settled (901..1500)   0.30-0.32 ms  0.36 ms       0.79 ms
 *
 * (Three dedicated-process trials; inside the vitest run, where eight files share workers, the
 * pour median reads 1.82-1.85 ms. The dedicated figure is the one quoted.)
 *
 * The pour window is the honest figure for a fully active pile: **2.24 ms, 13.4% of a 16.67 ms
 * frame at 300 bodies**, against §5's 60 fps MUST at 200. Once the pile sleeps the step costs
 * 0.30 ms, which is the sleeping system's whole purpose.
 */
import { describe, expect, it } from 'vitest'
import { DYNAMIC_COUNT, STRESS } from '../../tools/scenes/08-stress-300'
import {
  dynamicBodies, expectFinite, loadBenchmark, median, percentile, sceneJson,
} from './harness'

/** Long enough that the pile has fully settled; the pour itself is over by ~300. */
const STEPS = 1500

describe('08-stress-300', () => {
  it('has exactly 300 dynamic bodies', () => {
    const w = loadBenchmark('08-stress-300')
    expect(DYNAMIC_COUNT).toBe(300)
    expect(dynamicBodies(w).length).toBe(300)
    // Plus the three container statics, and nothing else.
    expect(w.bodies().length).toBe(303)
    expect(w.bodies().filter(b => b.mass === Infinity).length).toBe(3)
  })

  it('is genuinely mixed circles and boxes', () => {
    const scene = sceneJson('08-stress-300')
    const poured = (scene.bodies ?? []).filter(b => b.tags?.includes('poured'))
    expect(poured.length).toBe(300)
    const circles = poured.filter(b => b.shape.kind === 'circle').length
    const boxes = poured.filter(b => b.shape.kind === 'box').length
    expect(circles).toBe(150)
    expect(boxes).toBe(150)
    // Some of the boxes are rotated, so the narrowphase is doing polygon SAT and not just
    // axis-aligned work.
    expect(poured.some(b => (b.angle ?? 0) !== 0)).toBe(true)
  })

  it('starts as a lattice: nothing interpenetrating and nothing already in contact', () => {
    const w = loadBenchmark('08-stress-300')
    // The pour has to assemble itself under gravity, which is what makes this a stress test and
    // not a pre-settled pile. The 0.55 m pitch minus 0.03 m of jitter minus two 0.22 m
    // half-extents leaves 0.07 m, clear of the 0.02–0.04 m band where a stationary pair stops
    // reaching the narrowphase (TRAPS, T012).
    expect(w.stats().contactCount).toBe(0)
    w.step()
    expect(w.stats().contactCount).toBe(0)
  })

  it('none escape the container, and nothing goes non-finite over a long run', () => {
    const w = loadBenchmark('08-stress-300')
    for (let n = 0; n < STEPS; n++) w.step()
    let minY = Infinity, maxY = -Infinity, maxAbsX = 0
    for (const b of dynamicBodies(w)) {
      expectFinite(b)
      minY = Math.min(minY, b.position.y)
      maxY = Math.max(maxY, b.position.y)
      maxAbsX = Math.max(maxAbsX, Math.abs(b.position.x))
    }
    // Inside the walls (measured worst 5.610 m against an inner face at 5.75 m)...
    expect(maxAbsX).toBeLessThan(STRESS.innerHalfWidth)
    // ...above the floor (measured 0.139 m)...
    expect(minY).toBeGreaterThan(0)
    // ...and the pile is nowhere near the 20 m walls (measured 4.413 m).
    expect(maxY).toBeLessThan(STRESS.wallHeight / 2)
    // Still 300: nothing was removed, and nothing can be, since the scene has no rules.
    expect(dynamicBodies(w).length).toBe(300)
  })

  it('settles: the pile comes to rest instead of buzzing', () => {
    const w = loadBenchmark('08-stress-300')
    for (let n = 0; n < STEPS; n++) w.step()
    const asleep = dynamicBodies(w).filter(b => b.asleep).length
    // Measured: all 300. §4 MUST, "resting bodies come to rest and stay at rest".
    expect(asleep).toBe(300)
    expect(w.stats().contactCount).toBe(0)
  })

  it('records a measured step time with an injected clock', () => {
    const w = loadBenchmark('08-stress-300')
    const pour: number[] = []
    const settled: number[] = []
    for (let n = 1; n <= STEPS; n++) {
      w.step()
      const ms = w.stats().stepTimeMs
      // The clock is real, so every step has a positive duration.
      expect(Number.isFinite(ms)).toBe(true)
      expect(ms).toBeGreaterThan(0)
      if (n <= 300) pour.push(ms)
      else if (n > 900) settled.push(ms)
    }
    const pourMedian = median(pour)
    const pourP95 = percentile(pour, 0.95)
    // Reported raw, on §5 target hardware (Intel i9-9880H / MacBookPro16,1 — TRAPS: do not
    // derate). Measured 2.297 ms median / 2.748 ms p95 during the pour. The bound is a frame at
    // 60 fps, which the active 300-body pile uses 14% of.
    expect(pourMedian).toBeLessThan(16.67)
    expect(pourP95).toBeLessThan(16.67)
    // The settled pile is an order of magnitude cheaper (measured 0.299 ms) — sleeping works.
    expect(median(settled)).toBeLessThan(pourMedian)
    // Surfaced so a regression is visible in the test log, not only in an assertion message.
    console.log(`08-stress-300 step time (raw, i9-9880H): pour median ${pourMedian.toFixed(3)} ms,`
                + ` p95 ${pourP95.toFixed(3)} ms; settled median ${median(settled).toFixed(3)} ms`)
  })

  it('reports stepTimeMs as exactly 0 when no clock is injected (ADR-012)', () => {
    // Not a stub: §1.4 bans `performance.now()` inside `src/core/`, so a caller that supplies no
    // clock gets the documented zero. This is the one place the corpus states that out loud.
    const w = loadBenchmark('08-stress-300', { clock: undefined })
    w.step()
    expect(w.stats().stepTimeMs).toBe(0)
  })
})
