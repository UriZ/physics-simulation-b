/**
 * §5 MUST — "60 fps with 200 interacting dynamic bodies on a 2019-era laptop."
 *
 * This file **measures and reports; it does not grade.** The judgement call about whether a
 * number clears the §5 bar belongs to whoever reads the report, for one reason worth stating: a
 * measurement taken under Playwright, in a headless Chromium, with a test harness polling the
 * page, is not the same as a measurement of the shipped application, and an assertion would
 * quietly convert that difference into a pass or a fail.
 *
 * What it does assert is the part that is unambiguous: the scene loads, 300 bodies step, nothing
 * goes non-finite, and the frame loop keeps running. The numbers go to stdout.
 *
 * **The host is the §5 target hardware** — Intel i9-9880H, MacBookPro16,1, a 2019 16-inch
 * MacBook Pro — so nothing here is derated. A previous task derated by 3.5x on the assumption of
 * Apple silicon and was wrong by one shell command.
 */
import { TARGET, bodySnapshot, expect, gotoApp, loadStem, percentiles, test } from './helpers'
import type { Page } from '@playwright/test'

interface Trace {
  frameMs: number[]
  stepMs: number[]
  fps: number[]
  /** Per-frame, not end-of-window: a pile that has gone to sleep reports zero contacts, so a
   *  single reading at the end of a trace describes the moment after the interesting part. */
  contacts: number[]
  awake: number[]
  bodies: number
  steps: number
  canvas: { w: number; h: number; dpr: number }
}

/**
 * Records real `requestAnimationFrame` intervals and `stats().stepTimeMs` for `seconds`.
 *
 * Frame intervals come from the rAF timestamp rather than from the app's own `frameMs`, so the
 * figure includes everything between frames and is not the app grading itself.
 */
async function trace(page: Page, seconds: number): Promise<Trace> {
  return page.evaluate(duration => new Promise<Trace>(resolve => {
    const frameMs: number[] = []
    const stepMs: number[] = []
    const fps: number[] = []
    const contacts: number[] = []
    const awake: number[] = []
    let last = 0
    const t0 = performance.now()
    const tick = (now: number): void => {
      if (last !== 0) frameMs.push(now - last)
      last = now
      const s = window.__sim!.stats()
      stepMs.push(s.stepTimeMs)
      fps.push(s.fps)
      contacts.push(s.contactCount)
      awake.push(window.__sim!.world.bodies()
        .reduce((n, b) => n + (Number.isFinite(b.mass) && !b.asleep ? 1 : 0), 0))
      if (performance.now() - t0 < duration * 1000) {
        requestAnimationFrame(tick)
        return
      }
      const stats = window.__sim!.stats()
      const c = window.__sim!.canvas()
      resolve({
        frameMs, stepMs, fps, contacts, awake,
        bodies: stats.bodyCount,
        steps: stats.steps,
        canvas: { w: Math.round(c.getBoundingClientRect().width),
                  h: Math.round(c.getBoundingClientRect().height),
                  dpr: window.devicePixelRatio },
      })
    }
    requestAnimationFrame(tick)
  }), seconds)
}

/**
 * Prints a trace.
 *
 * `activeAwake` is the honest part: a pile that has gone to sleep costs almost nothing, so
 * percentiles over a whole window understate the cost of the configuration §5 actually names.
 * When given, the same statistics are printed again over only the frames in which at least that
 * many dynamic bodies were awake — "60 fps with 200 interacting dynamic bodies" is a claim about
 * those frames and no others.
 */
function report(label: string, t: Trace, activeAwake?: number): void {
  const frame = percentiles(t.frameMs)
  const step = percentiles(t.stepMs)
  const fps = percentiles(t.fps)
  const contacts = percentiles(t.contacts)
  const awake = percentiles(t.awake)
  const lines = [
    `[perf] ${label} — ${TARGET}, Intel i9-9880H / MacBookPro16,1 (the §5 target machine), RAW, NOT DERATED`,
    `[perf]   canvas ${t.canvas.w}x${t.canvas.h} css, dpr ${t.canvas.dpr}; ` +
      `${t.bodies} bodies, ${t.steps} sub-steps at the end of the window`,
    `[perf]   live contacts over the window: p50 ${contacts.p50}  p95 ${contacts.p95}  max ${contacts.max}`,
    `[perf]   awake dynamic bodies over the window: p50 ${awake.p50}  max ${awake.max}`,
    `[perf]   frame interval ms: p50 ${frame.p50}  p95 ${frame.p95}  max ${frame.max}  (n=${frame.n})`,
    `[perf]   implied fps from frame interval: p50 ${(1000 / Math.max(frame.p50, 1e-9)).toFixed(1)}` +
      `  p5-equivalent ${(1000 / Math.max(frame.p95, 1e-9)).toFixed(1)}` +
      `  worst ${(1000 / Math.max(frame.max, 1e-9)).toFixed(1)}`,
    `[perf]   app-reported fps (EMA): p50 ${fps.p50}  min ${t.fps.reduce((a, b) => Math.min(a, b), Infinity).toFixed(1)}`,
    `[perf]   stats().stepTimeMs: p50 ${step.p50}  p95 ${step.p95}  max ${step.max}` +
      `  = ${(step.p50 / 16.67 * 100).toFixed(1)}% / ${(step.max / 16.67 * 100).toFixed(1)}% of a 16.67 ms frame`,
  ]
  if (activeAwake !== undefined) {
    // `frameMs` is one shorter than the other arrays (the first frame has no interval), so the
    // awake count for interval i is sampled at i + 1.
    const active = t.frameMs.filter((_, i) => (t.awake[i + 1] ?? 0) >= activeAwake)
    const activeStep = t.stepMs.filter((_, i) => (t.awake[i] ?? 0) >= activeAwake)
    const af = percentiles(active)
    const as = percentiles(activeStep)
    lines.push(
      `[perf]   --- only the frames with >= ${activeAwake} awake dynamic bodies (n=${af.n}) ---`,
      `[perf]   frame interval ms: p50 ${af.p50}  p95 ${af.p95}  max ${af.max}` +
        `  => fps p50 ${(1000 / Math.max(af.p50, 1e-9)).toFixed(1)}, worst ${(1000 / Math.max(af.max, 1e-9)).toFixed(1)}`,
      `[perf]   stats().stepTimeMs: p50 ${as.p50}  p95 ${as.p95}  max ${as.max}` +
        `  = ${(as.p50 / 16.67 * 100).toFixed(1)}% / ${(as.max / 16.67 * 100).toFixed(1)}% of a 16.67 ms frame`,
    )
  }
  // eslint-disable-next-line no-console
  for (const l of lines) console.log(l)
}

test(`§5 08-stress-300 frame and step times — ${TARGET}`, async ({ page }) => {
  test.setTimeout(180_000)
  await gotoApp(page)
  await loadStem(page, '08-stress-300')
  expect(await page.evaluate(() => window.__sim!.stats().bodyCount)).toBe(303)

  await page.evaluate(() => window.__sim!.play())
  // The pour is the worst case: everything awake, contacts forming and breaking. Measured from
  // the start rather than after a settle, deliberately.
  const pour = await trace(page, 6)
  report('08-stress-300, first 6 s (the pour)', pour, 200)

  // And again once it has had time to pile up and start sleeping, which is the steady state a
  // user actually looks at.
  await page.waitForTimeout(6000)
  const settled = await trace(page, 4)
  report('08-stress-300, after 12 s (piled up, islands sleeping)', settled)
  await page.evaluate(() => window.__sim!.pause())

  // With all three §7.2 overlay layers on, which is the configuration the debug overlay MUST
  // supports and the one that costs the renderer the most.
  for (const id of ['debug-toggle-contacts', 'debug-toggle-aabb', 'debug-toggle-velocity'] as const) {
    await page.getByTestId(id).check()
  }
  await page.getByTestId('reset').click()
  await page.evaluate(() => window.__sim!.play())
  const overlays = await trace(page, 5)
  report('08-stress-300, first 5 s with contacts + AABB + velocity overlays on', overlays)
  await page.evaluate(() => window.__sim!.pause())

  // The only assertions: it ran, and it is still sane.
  expect(pour.steps, 'the stress scene must actually step').toBeGreaterThan(200)
  expect(pour.frameMs.length, 'frames must have been produced').toBeGreaterThan(100)
  const bodies = await bodySnapshot(page)
  const bad = bodies.filter(b => ![b.x, b.y, b.vx, b.vy, b.angle].every(Number.isFinite))
  expect(bad.map(b => b.id), '08-stress-300 produced non-finite state').toEqual([])
  // The max over the traced window, not a single reading: ~20% of frames run zero sub-steps and
  // `step(dt)` overwrites `stepTimeMs` with 0 regardless (D037), so one sample is a coin flip.
  expect(pour.stepMs.reduce((a, b) => Math.max(a, b), 0),
    'stepTimeMs was 0 on every frame — the clock injection is missing').toBeGreaterThan(0)
})

test('§5 a 200-body dense pile — the exact MUST configuration', async ({ page }) => {
  test.setTimeout(180_000)
  await gotoApp(page)
  // §5 names 200 *interacting dynamic* bodies, which `08-stress-300` overshoots and the other
  // seven scenes undershoot. Built here so the number is the spec's number.
  await page.evaluate(() => {
    const bodies: unknown[] = [
      { id: 'floor', shape: { kind: 'box', width: 24, height: 1 }, position: { x: 0, y: -0.5 }, static: true, friction: 0.6, restitution: 0 },
      { id: 'left', shape: { kind: 'box', width: 1, height: 30 }, position: { x: -6.5, y: 15 }, static: true, friction: 0.6, restitution: 0 },
      { id: 'right', shape: { kind: 'box', width: 1, height: 30 }, position: { x: 6.5, y: 15 }, static: true, friction: 0.6, restitution: 0 },
    ]
    // 200 dynamic bodies in a 20-wide, 10-row lattice inside the box, half circles half boxes.
    // The rows are spaced 1.4 m rather than 0.6 m on purpose: a lattice spawned already touching
    // settles and sleeps within a second, and a sleeping island produces no constraints at all,
    // so the measurement would be of 200 bodies doing nothing. Dropped from a height they
    // collapse into a dense awake pile and stay interacting for several seconds.
    for (let i = 0; i < 200; i++) {
      const col = i % 20
      const rowIdx = Math.floor(i / 20)
      const x = -5.7 + col * 0.6 + (rowIdx % 2) * 0.1
      const y = 0.35 + rowIdx * 1.4
      bodies.push(i % 2 === 0
        ? { shape: { kind: 'circle', radius: 0.26 }, position: { x, y }, friction: 0.4, restitution: 0 }
        : { shape: { kind: 'box', width: 0.5, height: 0.5 }, position: { x, y }, friction: 0.4, restitution: 0 })
    }
    window.__sim!.loadScene({ version: 1, name: 'pile-200', world: { gravity: { x: 0, y: -9.81 } }, bodies } as never)
  })
  expect(await page.evaluate(() => window.__sim!.stats().bodyCount)).toBe(203)

  await page.evaluate(() => window.__sim!.play())
  const t = await trace(page, 8)
  report('200 dynamic bodies collapsing into a dense pile (§5 MUST configuration)', t, 200)
  await page.evaluate(() => window.__sim!.pause())

  const peak = t.contacts.reduce((a, b) => Math.max(a, b), 0)
  const peakAwake = t.awake.reduce((a, b) => Math.max(a, b), 0)
  expect(peakAwake, 'all 200 dynamic bodies must have been awake at some point').toBeGreaterThanOrEqual(200)
  expect(peak, 'the 200 bodies must actually be interacting').toBeGreaterThan(100)
  expect(t.frameMs.length).toBeGreaterThan(100)
})
