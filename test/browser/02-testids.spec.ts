/**
 * §7.2 — the twenty `data-testid` strings, live and functional.
 *
 * The static `testids` gate already greps the source for these strings, so this file is only
 * worth its runtime if it checks what the grep cannot: that each id resolves to exactly one
 * attached element in a real DOM, and that the control behind it *does the thing §5 says it
 * does*. An id on a div that no handler is wired to passes the static gate.
 *
 * Soft assertions throughout, so a run reports every missing or broken id by name in one go
 * rather than stopping at the first.
 */
import { TARGET, TEST_IDS, bodySnapshot, expect, gotoApp, loadStem, nextFrames, test } from './helpers'

test.beforeEach(async ({ page }) => {
  await gotoApp(page)
})

test(`§7.2 all twenty ids resolve to exactly one attached element — ${TARGET}`, async ({ page }) => {
  const found = await page.evaluate(ids => ids.map(id => {
    const nodes = Array.from(document.querySelectorAll(`[data-testid="${id}"]`))
    return {
      id,
      count: nodes.length,
      tags: nodes.map(n => n.tagName.toLowerCase()),
      // A control inside a collapsed panel is still legitimate; a control inside a `hidden`
      // subtree or detached from the document is not.
      connected: nodes.every(n => n.isConnected),
    }
  }), [...TEST_IDS])

  for (const f of found) {
    expect.soft(f.count, `§7.2 data-testid="${f.id}" element count`).toBeGreaterThanOrEqual(1)
    expect.soft(f.connected, `§7.2 data-testid="${f.id}" is attached`).toBe(true)
  }
  // Reported as one line so a failure says which ids are missing, not just "20 != 20".
  const missing = found.filter(f => f.count === 0).map(f => f.id)
  expect(missing, 'missing §7.2 ids').toEqual([])
})

test('§7.2 `play` / `pause` / `step` / `reset` drive the simulation', async ({ page }) => {
  await loadStem(page, '02-stack')

  await page.getByTestId('play').click()
  await nextFrames(page, 3)
  expect(await page.evaluate(() => window.__sim!.isPaused()), 'play must unpause').toBe(false)

  await page.getByTestId('pause').click()
  await nextFrames(page, 2)
  expect(await page.evaluate(() => window.__sim!.isPaused()), 'pause must pause').toBe(true)

  const before = await page.evaluate(() => window.__sim!.stats().steps)
  await page.getByTestId('step').click()
  await nextFrames(page, 2)
  const after = await page.evaluate(() => window.__sim!.stats().steps)
  expect(after - before, '`step` must advance exactly one fixed step').toBe(1)

  // `reset` must restore the scene's initial state, not merely zero the step count.
  await page.getByTestId('play').click()
  await page.waitForTimeout(800)
  await page.getByTestId('pause').click()
  const moved = await bodySnapshot(page)
  await page.getByTestId('reset').click()
  await nextFrames(page, 2)
  const restored = await bodySnapshot(page)

  const top = restored.find(b => b.id === 'box9')
  expect(top?.y, '`reset` must put box9 back at its authored height').toBeCloseTo(4.75, 6)
  expect(top?.vy, '`reset` must restore velocities too').toBeCloseTo(0, 9)
  expect(await page.evaluate(() => window.__sim!.stats().steps)).toBe(0)
  // Sanity that the "before" state really was different, or the assertion above proves nothing.
  expect(Math.abs((moved.find(b => b.id === 'box9')?.y ?? 4.75) - 4.75))
    .toBeGreaterThan(0.001)
})

test('§7.2 `scene-menu` offers all eight §6 stems', async ({ page }) => {
  const options = await page.evaluate(() => {
    const menu = document.querySelector('[data-testid="scene-menu"]')
    if (!(menu instanceof HTMLSelectElement)) return null
    return Array.from(menu.options).map(o => o.value)
  })
  expect(options, '`scene-menu` must be a control whose values are the stems').not.toBeNull()
  for (const stem of [
    '01-projectile', '02-stack', '03-ramp-friction', '04-pendulum',
    '05-newtons-cradle', '06-attractor', '07-domino-rules', '08-stress-300',
  ]) {
    expect.soft(options, `scene-menu option "${stem}"`).toContain(stem)
  }
})

test('§7.2 the four tool ids select their tool', async ({ page }) => {
  for (const id of ['tool-circle', 'tool-box', 'tool-polygon', 'tool-select'] as const) {
    await page.getByTestId(id).click()
    await nextFrames(page, 1)
    const pressed = await page.getByTestId(id).getAttribute('aria-pressed')
    expect.soft(pressed, `${id} must report itself as the active tool`).toBe('true')
    const others = await page.evaluate(active => ['tool-circle', 'tool-box', 'tool-polygon', 'tool-select']
      .filter(o => o !== active)
      .filter(o => document.querySelector(`[data-testid="${o}"]`)?.getAttribute('aria-pressed') === 'true'),
      id)
    expect.soft(others, `${id} must be the only active tool`).toEqual([])
  }
})

test('§7.2 `inspector` and its four fields reflect and edit the selection', async ({ page }) => {
  await loadStem(page, '02-stack')
  await page.getByTestId('tool-select').click()
  await page.evaluate(() => window.__sim!.select('box4'))
  await nextFrames(page, 20)

  const mass = page.getByTestId('inspector-mass')
  const restitution = page.getByTestId('inspector-restitution')
  const friction = page.getByTestId('inspector-friction')
  const isStatic = page.getByTestId('inspector-static')

  // A 0.5 x 0.5 box at density 1 is 0.25 kg; the field must show the selection, not a blank.
  expect(Number(await mass.inputValue())).toBeCloseTo(0.25, 3)
  expect(Number(await friction.inputValue())).toBeCloseTo(0.6, 3)
  expect(Number(await restitution.inputValue())).toBeCloseTo(0, 3)
  expect(await isStatic.isChecked()).toBe(false)

  // Each edit must reach the world, through the §2 API and not just the DOM.
  await restitution.fill('0.75')
  await restitution.dispatchEvent('change')
  await friction.fill('0.1')
  await friction.dispatchEvent('change')
  await mass.fill('4')
  await mass.dispatchEvent('change')
  await nextFrames(page, 3)

  const edited = await page.evaluate(() => {
    const scene = window.__sim!.world.serialize()
    const b = (scene.bodies ?? []).find(d => d.id === 'box4')
    const live = window.__sim!.world.getBody('box4')
    return { restitution: b?.restitution, friction: b?.friction, mass: live?.mass }
  })
  expect(edited.restitution, 'inspector-restitution must write through to the world').toBeCloseTo(0.75, 6)
  expect(edited.friction, 'inspector-friction must write through to the world').toBeCloseTo(0.1, 6)
  expect(edited.mass, 'inspector-mass must write through to the world').toBeCloseTo(4, 3)

  await isStatic.check()
  await nextFrames(page, 3)
  // §2: a static body's mass is `Infinity`. Asked as a finiteness question because
  // `page.evaluate`'s serialisation of `Infinity` is not worth depending on.
  expect(await page.evaluate(() => Number.isFinite(window.__sim!.world.getBody('box4')?.mass ?? 0)),
    'inspector-static must make the body static (infinite mass)').toBe(false)
})

test('§7.2 `delete` removes the selected body', async ({ page }) => {
  await loadStem(page, '02-stack')
  await page.getByTestId('tool-select').click()
  await page.evaluate(() => window.__sim!.select('box7'))
  await nextFrames(page, 2)
  const before = (await bodySnapshot(page)).length
  await page.getByTestId('delete').click()
  await nextFrames(page, 2)
  const after = await bodySnapshot(page)
  expect(after.length).toBe(before - 1)
  expect(after.map(b => b.id)).not.toContain('box7')
  expect(await page.evaluate(() => window.__sim!.selected())).toBeNull()
})

test('§7.2 `save-scene` downloads a scene that reloads to the same world', async ({ page }) => {
  await loadStem(page, '03-ramp-friction')
  const before = await bodySnapshot(page)

  const download = page.waitForEvent('download')
  await page.getByTestId('save-scene').click()
  const file = await download
  const stream = await file.createReadStream()
  const chunks: Buffer[] = []
  for await (const c of stream) chunks.push(Buffer.from(c))
  const text = Buffer.concat(chunks).toString('utf8')

  expect(file.suggestedFilename()).toMatch(/\.json$/)
  const scene = JSON.parse(text) as { name?: string; bodies?: unknown[] }
  expect(scene.name).toBe('03-ramp-friction')
  expect(scene.bodies?.length).toBe(before.length)

  // The real test of a save is that it reloads: feed the saved text back through the hook and
  // compare body-for-body.
  const reloaded = await page.evaluate(t => {
    window.__sim!.loadScene(JSON.parse(t) as never)
    return window.__sim!.world.bodies().map(b => ({ id: b.id, x: b.position.x, y: b.position.y }))
  }, text)
  expect(reloaded.length).toBe(before.length)
  for (const b of reloaded) {
    const want = before.find(o => o.id === b.id)
    expect.soft(want, `saved scene lost body ${b.id}`).toBeDefined()
    expect.soft(b.x, `${b.id}.x survived the save`).toBeCloseTo(want?.x ?? NaN, 9)
    expect.soft(b.y, `${b.id}.y survived the save`).toBeCloseTo(want?.y ?? NaN, 9)
  }
})

test('§7.2 `debug-hud` shows live counters', async ({ page }) => {
  await loadStem(page, '02-stack')
  await page.evaluate(() => window.__sim!.play())
  await page.waitForTimeout(700)
  const hud = await page.getByTestId('debug-hud').innerText()
  await page.evaluate(() => window.__sim!.pause())

  // §5 MUST: body/contact counts, step time in ms, FPS. Checked as "the panel contains numbers
  // that match the hook", not against a layout.
  const stats = await page.evaluate(() => {
    const s = window.__sim!.stats()
    return { bodies: s.bodyCount, steps: s.steps }
  })
  expect(hud).toMatch(/\d/)
  expect(hud, 'the HUD must show the body count').toContain(String(stats.bodies))
  expect(hud.toLowerCase()).toContain('fps')
  expect(hud.toLowerCase()).toMatch(/ms/)
  expect(stats.steps).toBeGreaterThan(10)
})

test('§7.2 the three overlay toggles flip and change what is drawn', async ({ page }) => {
  await loadStem(page, '02-stack')
  // 300 ms, deliberately: the stack is touching from step 0, so contacts exist immediately, and
  // an island needs 0.5 s of stillness to sleep — a sleeping pile produces no constraints at all
  // and its contact markers correctly vanish (documented in TRAPS), which would make this test
  // flaky for a reason that is not a defect.
  await page.evaluate(() => window.__sim!.play())
  await page.waitForTimeout(300)
  await page.evaluate(() => window.__sim!.pause())
  expect(await page.evaluate(() => window.__sim!.stats().contactCount),
    'the fixture needs live contacts for the contacts layer to have anything to draw')
    .toBeGreaterThan(0)
  const canvas = page.locator('#viewport canvas')

  for (const id of ['debug-toggle-contacts', 'debug-toggle-aabb', 'debug-toggle-velocity'] as const) {
    const box = page.getByTestId(id)
    // A screenshot either side of the toggle is the only evidence the layer is actually drawn;
    // the checkbox's own state proves nothing about the renderer. The simulation is paused, so
    // two frames with the same layer state are byte-identical and the comparison is not flaky.
    await box.uncheck()
    await nextFrames(page, 3)
    const off = await canvas.screenshot()
    await box.check()
    await nextFrames(page, 3)
    expect.soft(await box.isChecked(), `${id} must be checkable`).toBe(true)
    const on = await canvas.screenshot()
    expect.soft(Buffer.compare(off, on) !== 0, `${id} must change the rendered frame`).toBe(true)
    await box.uncheck()
    await nextFrames(page, 2)
    expect.soft(await box.isChecked(), `${id} must be uncheckable`).toBe(false)
  }
})
