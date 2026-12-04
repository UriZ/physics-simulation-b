/**
 * The §5 MUST items that only a browser can check, and that §7.2 gives no `data-testid` for.
 *
 * §7.2 names ids for three of the seven debug layers §5 requires, and none at all for the grid,
 * the scale indicator or the in-app shortcut reference. Those three are still MUSTs, and a
 * "present in the source" grep says nothing about whether they draw. Each check here is either a
 * rendered-frame comparison or a measurement through the hook, never a source read.
 */
import { TARGET, expect, gotoApp, loadStem, nextFrames, pixelsPerMetre, test } from './helpers'

test.beforeEach(async ({ page }) => {
  await gotoApp(page)
  await loadStem(page, '02-stack')
})

test(`§5 a visible scale indicator that tracks the zoom — ${TARGET}`, async ({ page }) => {
  const read = async (): Promise<{ text: string; visible: boolean }> => page.evaluate(() => {
    const n = document.querySelector('.scale') as HTMLElement | null
    return { text: n?.innerText ?? '', visible: n !== null && n.offsetParent !== null }
  })
  const before = await read()
  expect(before.visible, 'the §5 scale indicator must be visible over the viewport').toBe(true)
  expect(before.text, 'the scale indicator must be labelled in metres').toMatch(/\d/)

  const scaleBefore = await pixelsPerMetre(page)
  // Enough zoom to force the indicator onto a different round number.
  await page.mouse.move(500, 400)
  await page.mouse.wheel(0, -1200)
  await nextFrames(page, 3)
  const after = await read()
  expect(await pixelsPerMetre(page)).toBeGreaterThan(scaleBefore * 2)
  expect(after.text, 'the scale indicator must change with the zoom').not.toBe(before.text)
})

test('§5 every debug layer §5 lists changes the rendered frame', async ({ page }) => {
  // The simulation is stopped at a fixed sub-step, so two frames with the same layer state are
  // byte-identical and the only variable is the layer.
  await page.evaluate(() => window.__sim!.play())
  await page.waitForTimeout(300)
  await page.evaluate(() => window.__sim!.pause())
  await page.evaluate(() => {
    for (const d of Array.from(document.querySelectorAll('details'))) d.open = true
  })

  const canvas = page.locator('#viewport canvas')
  // §5 MUST: "contact points and normals, AABBs or broadphase cells, velocity vectors,
  // body/contact counts, step time in ms, FPS, sleep state." The counts, step time and FPS are
  // the `debug-hud` panel and are checked in 02-testids; these are the drawn layers plus the
  // §5 MUST world-space grid.
  const layers = [
    { label: 'contact points & normals', selector: '[data-testid="debug-toggle-contacts"]' },
    { label: 'AABBs', selector: '[data-testid="debug-toggle-aabb"]' },
    { label: 'velocity vectors', selector: '[data-testid="debug-toggle-velocity"]' },
    { label: 'sleep state', selector: 'input[type=checkbox][title^="Sleep state"]' },
    { label: 'joints & fields', selector: 'input[type=checkbox][title^="Joints & fields"]' },
    { label: 'world-space grid', selector: 'input[type=checkbox][title^="Grid"]' },
  ]

  for (const layer of layers) {
    const box = page.locator(layer.selector)
    expect.soft(await box.count(), `§5 layer "${layer.label}" has no toggle`).toBe(1)
    if (await box.count() !== 1) continue
    const was = await box.isChecked()
    if (was) await box.uncheck()
    else await box.check()
    await nextFrames(page, 3)
    const a = await canvas.screenshot()
    if (was) await box.check()
    else await box.uncheck()
    await nextFrames(page, 3)
    const b = await canvas.screenshot()
    expect.soft(Buffer.compare(a, b) !== 0,
      `§5 layer "${layer.label}" toggles but changes nothing on screen`).toBe(true)
  }
})

test('§5 the world-space grid is world-space: it moves with a pan', async ({ page }) => {
  // A screen-space grid looks identical to a world-space one and is wrong: it must translate
  // with the camera. The isolation is the empty scene — with no bodies on the canvas the grid is
  // the *only* thing drawn, so a changed frame after a pan can only be the grid moving. Panning
  // with bodies present proves nothing, because the bodies move too.
  await page.evaluate(() => {
    window.__sim!.loadScene({ version: 1, name: 'grid-only', bodies: [] } as never)
    for (const d of Array.from(document.querySelectorAll('details'))) d.open = true
  })
  const grid = page.locator('input[type=checkbox][title^="Grid"]')
  await grid.check()
  await nextFrames(page, 4)

  const canvas = page.locator('#viewport canvas')
  const blank = await canvas.screenshot()
  await grid.uncheck()
  await nextFrames(page, 4)
  const noGrid = await canvas.screenshot()
  expect(Buffer.compare(blank, noGrid) !== 0,
    'the grid toggle changed nothing on an otherwise empty canvas — the §5 grid is not drawn')
    .toBe(true)

  await grid.check()
  await nextFrames(page, 4)
  const before = await canvas.screenshot()
  const pxPerM = await pixelsPerMetre(page)
  const m = await page.evaluate(() => {
    const r = window.__sim!.canvas().getBoundingClientRect()
    return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 }
  })
  // Half a grid cell, so the lines land between where they were.
  await page.mouse.move(m.cx, m.cy)
  await page.mouse.down({ button: 'right' })
  await page.mouse.move(m.cx + Math.max(3, Math.round(pxPerM * 0.5)), m.cy, { steps: 4 })
  await page.mouse.up({ button: 'right' })
  await nextFrames(page, 4)
  const after = await canvas.screenshot()
  expect(Buffer.compare(before, after) !== 0,
    'the grid did not move with the pan — it is drawn in screen space, not world space').toBe(true)
})

test('§5 keyboard shortcuts are discoverable from inside the app', async ({ page }) => {
  await page.locator('#viewport').click({ position: { x: 6, y: 6 } })
  await page.keyboard.press('Shift+Slash')
  await nextFrames(page, 3)
  const help = await page.evaluate(() => {
    const nodes = Array.from(document.querySelectorAll('kbd'))
      .filter(n => (n as HTMLElement).offsetParent !== null)
    return { count: nodes.length, sample: nodes.slice(0, 6).map(n => n.textContent ?? '') }
  })
  // eslint-disable-next-line no-console
  console.log(`[musts] in-app shortcut help lists ${help.count} bindings: ${help.sample.join(' ')}`)
  expect(help.count, 'the §5 shortcut reference must be reachable and populated').toBeGreaterThan(10)

  // And the shortcuts themselves must work, or the reference is a lie.
  await page.keyboard.press('Escape')
  await nextFrames(page, 2)
  const paused = await page.evaluate(() => window.__sim!.isPaused())
  await page.keyboard.press('Space')
  await nextFrames(page, 3)
  expect(await page.evaluate(() => window.__sim!.isPaused()),
    'Space is documented as play/pause and must toggle it').toBe(!paused)
})

test('§5 the HUD reports every counter §5 names', async ({ page }) => {
  await page.evaluate(() => window.__sim!.play())
  await page.waitForTimeout(700)
  const hud = (await page.getByTestId('debug-hud').innerText()).toLowerCase()
  await page.evaluate(() => window.__sim!.pause())
  // eslint-disable-next-line no-console
  console.log('[musts] debug-hud: ' + hud.replace(/\s+/g, ' '))
  for (const needle of ['bodies', 'contacts', 'step ms', 'fps', 'awake', 'sub-steps']) {
    expect.soft(hud, `§5 the debug overlay must report "${needle}"`).toContain(needle)
  }
})
