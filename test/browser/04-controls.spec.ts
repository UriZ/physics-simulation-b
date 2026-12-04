/**
 * §7.1 control semantics, driven through the hook rather than the toolbar.
 *
 * `02-testids.spec.ts` checks that the *buttons* work. This file checks the hook's own
 * contract, which is what the grading script actually calls, and pins the two clauses that are
 * easy to get almost right: `stepOnce` advances **exactly** one fixed step, and `reset` reloads
 * the current scene from its **initial state**, velocities and all — not just zeroes the clock.
 */
import { TARGET, bodySnapshot, expect, gotoApp, loadStem, nextFrames, runFor, test } from './helpers'

test.beforeEach(async ({ page }) => {
  await gotoApp(page)
  await loadStem(page, '02-stack')
})

test(`§7.1 isPaused / play / pause — ${TARGET}`, async ({ page }) => {
  // The app boots paused, so a driving script that reads `isPaused()` first sees a settled state.
  expect(await page.evaluate(() => window.__sim!.isPaused())).toBe(true)

  await page.evaluate(() => window.__sim!.play())
  expect(await page.evaluate(() => window.__sim!.isPaused())).toBe(false)
  const a = await page.evaluate(() => window.__sim!.stats().steps)
  await page.waitForTimeout(400)
  const b = await page.evaluate(() => window.__sim!.stats().steps)
  expect(b, 'the world must advance while playing').toBeGreaterThan(a)

  await page.evaluate(() => window.__sim!.pause())
  expect(await page.evaluate(() => window.__sim!.isPaused())).toBe(true)
  const c = await page.evaluate(() => window.__sim!.stats().steps)
  await page.waitForTimeout(400)
  expect(await page.evaluate(() => window.__sim!.stats().steps),
    'the world must not advance while paused').toBe(c)
})

test('§7.1 stepOnce advances stats().steps by exactly one, repeatedly', async ({ page }) => {
  await page.evaluate(() => window.__sim!.pause())
  const deltas = await page.evaluate(() => {
    const out: number[] = []
    for (let i = 0; i < 12; i++) {
      const before = window.__sim!.stats().steps
      window.__sim!.stepOnce()
      out.push(window.__sim!.stats().steps - before)
    }
    return out
  })
  expect(deltas).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1])
})

test('§7.1 stepOnce while paused does not also run the frame loop', async ({ page }) => {
  await page.evaluate(() => window.__sim!.pause())
  const before = await page.evaluate(() => window.__sim!.stats().steps)
  await page.evaluate(() => window.__sim!.stepOnce())
  // Several real animation frames pass here; a paused app must contribute none of its own.
  await nextFrames(page, 10)
  expect(await page.evaluate(() => window.__sim!.stats().steps)).toBe(before + 1)
})

test('§7.1 reset restores the current scene, not the default one', async ({ page }) => {
  const initial = await bodySnapshot(page)
  await runFor(page, 1.0)
  const moved = await bodySnapshot(page)
  expect(Math.abs((moved.find(b => b.id === 'box9')?.y ?? 0) - 4.75),
    'the scene must actually have moved for this test to mean anything').toBeGreaterThan(1e-4)

  await page.evaluate(() => window.__sim!.reset())
  await nextFrames(page, 2)
  const back = await bodySnapshot(page)

  expect(back.length).toBe(initial.length)
  expect(await page.evaluate(() => window.__sim!.stats().steps)).toBe(0)
  expect(await page.evaluate(() => window.__sim!.world.serialize().name)).toBe('02-stack')
  for (const b of back) {
    const want = initial.find(o => o.id === b.id)!
    expect.soft(b.x, `${b.id}.x restored`).toBeCloseTo(want.x, 9)
    expect.soft(b.y, `${b.id}.y restored`).toBeCloseTo(want.y, 9)
    expect.soft(b.vx, `${b.id}.vx restored`).toBeCloseTo(want.vx, 9)
    expect.soft(b.vy, `${b.id}.vy restored`).toBeCloseTo(want.vy, 9)
    expect.soft(b.angle, `${b.id}.angle restored`).toBeCloseTo(want.angle, 9)
  }
})

test('§7.1 loadScene replaces the scene, and reset then returns to the new one', async ({ page }) => {
  const replaced = await page.evaluate(() => {
    window.__sim!.loadScene({
      version: 1,
      name: 'injected',
      world: { gravity: { x: 0, y: -9.81 } },
      bodies: [
        { id: 'floor', shape: { kind: 'box', width: 10, height: 1 }, position: { x: 0, y: -0.5 }, static: true, restitution: 0 },
        { id: 'ball', shape: { kind: 'circle', radius: 0.2 }, position: { x: 0, y: 3 }, restitution: 0 },
      ],
    } as never)
    const s = window.__sim!.world.serialize()
    return { name: s.name, bodies: (s.bodies ?? []).map(b => b.id) }
  })
  expect(replaced.name).toBe('injected')
  expect(replaced.bodies).toEqual(['floor', 'ball'])

  await runFor(page, 1.0)
  const landed = (await bodySnapshot(page)).find(b => b.id === 'ball')!
  expect(landed.y, 'the injected ball must fall').toBeLessThan(2.9)

  await page.evaluate(() => window.__sim!.reset())
  await nextFrames(page, 2)
  const reset = (await bodySnapshot(page)).find(b => b.id === 'ball')!
  expect(reset.y, 'reset must restore the injected scene, not the menu scene').toBeCloseTo(3, 9)
  expect(await page.evaluate(() => window.__sim!.world.serialize().name)).toBe('injected')
})
