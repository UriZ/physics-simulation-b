/**
 * §7.1 — the `window.__sim` hook, in whichever target this run is driving.
 *
 * The expensive failure mode this file exists for is a hook that is present in `npm run dev` and
 * absent from `dist/`: a conditional mount, a tree-shaken module, or a `declare`-only type. The
 * suite is run twice (`npm run test:browser`, then again with `SIM_TARGET=dev`) because §7.1
 * requires the hook in both and a single run proves only one.
 */
import { HOOK_SHAPE, TARGET, bodySnapshot, expect, gotoApp, loadStem, nextFrames, test } from './helpers'

test.beforeEach(async ({ page }) => {
  await gotoApp(page)
})

test(`§7.1 the hook is mounted with every member — ${TARGET}`, async ({ page }) => {
  const shape = await page.evaluate(() => {
    const sim = window.__sim as unknown as Record<string, unknown> | undefined
    if (sim === undefined) return null
    const out: Record<string, string> = {}
    for (const k of Object.keys(sim)) out[k] = typeof sim[k]
    // `world` is a getter on the prototype-free object literal, so it is enumerable; the loop
    // above already covers it. Read the §7.1 names explicitly so a *missing* one is reported by
    // name rather than as an absence from a list.
    for (const k of ['version', 'world', 'loadScene', 'reset', 'play', 'pause', 'stepOnce',
      'isPaused', 'stats', 'select', 'selected', 'canvas', 'worldToScreen', 'screenToWorld']) {
      out[k] = typeof sim[k]
    }
    return out
  })

  expect(shape, 'window.__sim is not mounted at all').not.toBeNull()
  for (const [member, want] of Object.entries(HOOK_SHAPE)) {
    expect.soft(shape?.[member], `§7.1 member "${member}"`).toBe(want)
  }
  expect(await page.evaluate(() => window.__sim!.version)).toBe(1)
})

test('§7.1 `world` is the live core world, and §2 shaped', async ({ page }) => {
  const api = await page.evaluate(() => {
    const w = window.__sim!.world as unknown as Record<string, unknown>
    const names = ['addBody', 'removeBody', 'getBody', 'bodies', 'addField', 'addJoint',
      'addRule', 'remove', 'step', 'on', 'score', 'serialize', 'stats']
    const out: Record<string, string> = {}
    for (const n of names) out[n] = typeof w[n]
    return out
  })
  for (const [name, kind] of Object.entries(api)) {
    expect.soft(kind, `§2 World.${name}`).toBe('function')
  }

  // Live, not a snapshot: stepping through the hook must be visible through `world`.
  const steps = await page.evaluate(() => {
    const before = window.__sim!.world.stats().steps
    window.__sim!.pause()
    window.__sim!.stepOnce()
    return { before, after: window.__sim!.world.stats().steps }
  })
  expect(steps.after).toBe(steps.before + 1)

  // `world` must be a getter: `loadScene`/`reset` replace the world object, and a script that
  // captured the old reference would otherwise be holding a detached world.
  const replaced = await page.evaluate(() => {
    const first = window.__sim!.world
    window.__sim!.reset()
    return window.__sim!.world !== first
  })
  expect(replaced, '`world` must follow a reset, not stay pinned to the old world').toBe(true)
})

test('§7.1 `canvas()` returns the real, laid-out viewport canvas', async ({ page }) => {
  const info = await page.evaluate(() => {
    const c = window.__sim!.canvas()
    const r = c.getBoundingClientRect()
    return {
      tag: c.tagName,
      isCanvas: c instanceof HTMLCanvasElement,
      inDocument: document.contains(c),
      css: { w: Math.round(r.width), h: Math.round(r.height) },
      backing: { w: c.width, h: c.height },
    }
  })
  expect(info.tag).toBe('CANVAS')
  expect(info.isCanvas).toBe(true)
  expect(info.inDocument).toBe(true)
  // Regression for the trap `ui-dev` hit and asked to have pinned: `position:absolute; inset:0`
  // leaves a canvas at its *intrinsic* 300x150, and every round-trip test still passes because
  // the hook and the renderer agree with each other at the wrong size.
  expect(info.css, 'the canvas must not be at its intrinsic 300x150 size').not.toEqual({ w: 300, h: 150 })
  expect(info.css.w).toBeGreaterThan(600)
  expect(info.css.h).toBeGreaterThan(400)
  expect(info.backing.w).toBeGreaterThanOrEqual(info.css.w)
})

test('§7.1 `stats()` is `WorldStats & { fps }` with live numbers', async ({ page }) => {
  await loadStem(page, '02-stack')
  await page.evaluate(() => window.__sim!.play())
  await page.waitForTimeout(600)
  const stats = await page.evaluate(() => {
    const s = window.__sim!.stats() as unknown as Record<string, unknown>
    const out: Record<string, { type: string; value: number }> = {}
    for (const k of ['bodyCount', 'contactCount', 'steps', 'stepTimeMs', 'fps']) {
      out[k] = { type: typeof s[k], value: Number(s[k]) }
    }
    return out
  })
  for (const k of ['bodyCount', 'contactCount', 'steps', 'stepTimeMs', 'fps']) {
    expect.soft(stats[k]?.type, `stats().${k} type`).toBe('number')
    expect.soft(Number.isFinite(stats[k]?.value), `stats().${k} finite`).toBe(true)
  }
  expect(stats.bodyCount?.value).toBe(11)
  expect(stats.steps?.value).toBeGreaterThan(10)
  expect(stats.fps?.value).toBeGreaterThan(10)
  // ADR-012: the core may not read a clock, so a non-zero `stepTimeMs` is the only evidence the
  // app injected one. A confident `0.00 ms` in the overlay is a missing injection, not a fast frame.
  //
  // Sampled over a window rather than once, because a single reading is genuinely a coin flip:
  // ~20% of frames run zero sub-steps and `step(dt)` overwrites the measurement with 0 anyway
  // (D037), and a further handful land under the 100 µs granularity of `performance.now()` in
  // Chromium. Asserting on one sample is how this test was flaky before it was this shape.
  const clock = await page.evaluate(() => new Promise<{ zero: number; n: number; max: number }>(resolve => {
    let zero = 0, n = 0, max = 0
    const t0 = performance.now()
    const tick = (): void => {
      const v = window.__sim!.stats().stepTimeMs
      n++
      if (v === 0) zero++
      if (v > max) max = v
      if (performance.now() - t0 < 1500) requestAnimationFrame(tick)
      else resolve({ zero, n, max })
    }
    requestAnimationFrame(tick)
  }))
  // eslint-disable-next-line no-console
  console.log(`[hook] stats().stepTimeMs over ${clock.n} frames: max ${clock.max.toFixed(3)} ms, ` +
    `${clock.zero} frames (${(100 * clock.zero / clock.n).toFixed(0)}%) reported exactly 0 — see D037`)
  expect(clock.max, 'stepTimeMs was 0 on every frame — the clock injection is missing').toBeGreaterThan(0)
})

test('§7.1 `select`/`selected` address bodies by id', async ({ page }) => {
  await loadStem(page, '02-stack')
  const ids = (await bodySnapshot(page)).map(b => b.id)
  expect(ids).toContain('box4')

  expect(await page.evaluate(() => {
    window.__sim!.select('box4')
    return window.__sim!.selected()
  })).toBe('box4')

  expect(await page.evaluate(() => {
    window.__sim!.select(null)
    return window.__sim!.selected()
  })).toBeNull()

  // A nonexistent id must leave nothing selected rather than selecting a ghost or throwing.
  expect(await page.evaluate(() => {
    window.__sim!.select('no-such-body')
    return window.__sim!.selected()
  })).toBeNull()
})

test('§7.1 `worldToScreen`/`screenToWorld` round-trip and follow the camera', async ({ page }) => {
  const result = await page.evaluate(() => {
    const sim = window.__sim!
    const probes = [{ x: 0, y: 0 }, { x: 3.5, y: -2.25 }, { x: -7, y: 11 }, { x: 0.001, y: 1e4 }]
    return probes.map(p => {
      const back = sim.screenToWorld(sim.worldToScreen(p))
      return { p, back, dx: Math.abs(back.x - p.x), dy: Math.abs(back.y - p.y) }
    })
  })
  for (const r of result) {
    expect.soft(r.dx, `round-trip x at ${JSON.stringify(r.p)}`).toBeLessThan(1e-6 * (1 + Math.abs(r.p.x)))
    expect.soft(r.dy, `round-trip y at ${JSON.stringify(r.p)}`).toBeLessThan(1e-6 * (1 + Math.abs(r.p.y)))
  }

  // +Y is up in world space (§1) and down in screen space, so a point higher in the world must
  // map to a *smaller* screen y. Getting this backwards is the classic Y-flip bug and every
  // round-trip test above still passes with it.
  const orientation = await page.evaluate(() => {
    const sim = window.__sim!
    const lo = sim.worldToScreen({ x: 0, y: 0 })
    const hi = sim.worldToScreen({ x: 0, y: 1 })
    const right = sim.worldToScreen({ x: 1, y: 0 })
    return { dyScreen: hi.y - lo.y, dxScreen: right.x - lo.x }
  })
  expect(orientation.dyScreen, '+Y up in world must be -Y in screen space').toBeLessThan(0)
  expect(orientation.dxScreen, '+X right in world must be +X in screen space').toBeGreaterThan(0)
})

test('§7.3 junk through every hook entry point is a no-op, not an exception', async ({ page }) => {
  // Not an `allowErrors` test: §7.1 says nothing here throws, and the fixture's end-of-test
  // assertion is exactly the check. The hook swallows its own errors; an uncaught one escapes.
  const outcome = await page.evaluate(() => {
    const sim = window.__sim! as unknown as Record<string, (...a: unknown[]) => unknown>
    const junk: unknown[] = [null, undefined, 0, NaN, '', 'nope', [], {}, { x: 'a' }, () => 0]
    const thrown: string[] = []
    for (const name of ['loadScene', 'select', 'worldToScreen', 'screenToWorld']) {
      for (const j of junk) {
        try { sim[name]!(j) } catch (e) { thrown.push(`${name}(${String(j)}): ${String(e)}`) }
      }
    }
    for (const name of ['reset', 'play', 'pause', 'stepOnce', 'isPaused', 'stats', 'selected', 'canvas']) {
      try { sim[name]!() } catch (e) { thrown.push(`${name}(): ${String(e)}`) }
    }
    return { thrown, stillAlive: window.__sim!.version === 1 }
  })
  expect(outcome.thrown).toEqual([])
  expect(outcome.stillAlive).toBe(true)
  await nextFrames(page, 3)
  // The frame loop must still be running after all of that.
  const advanced = await page.evaluate(() => {
    window.__sim!.pause()
    const before = window.__sim!.stats().steps
    window.__sim!.stepOnce()
    return window.__sim!.stats().steps - before
  })
  expect(advanced).toBe(1)
})
