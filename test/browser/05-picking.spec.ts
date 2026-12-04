/**
 * §7.1 `worldToScreen` fidelity — the single most load-bearing hook member.
 *
 * It is what lets the grading script put the mouse on a specific body, so an offset or scale
 * error there does not fail "the worldToScreen test": it makes every interaction test in the
 * grader flaky, with a symptom (the wrong body gets selected, sometimes) that reads as a bug in
 * picking or in the physics. The method is therefore the round trip through the *real* mouse:
 * map a body's centre, click there, and assert the hook reports that body as selected.
 *
 * Repeated after a pan and after a zoom, because a transform that is only correct at the
 * identity camera passes every test that never moves the camera.
 */
import { TARGET, expect, gotoApp, clickWorld, loadStem, mapWorld, nextFrames,
  panByPixels, pixelsPerMetre, test, zoomByWheel } from './helpers'

test.beforeEach(async ({ page }) => {
  await gotoApp(page)
  await loadStem(page, '02-stack')
  await page.getByTestId('tool-select').click()
})

/**
 * Clicks a body's centre through `worldToScreen` and returns what the hook says is selected.
 *
 * The on-screen precondition is not padding: a camera gesture that puts the target outside the
 * canvas makes the click land on the page, not on the viewport, and the test would then report a
 * picking failure that is really a badly chosen gesture. Failing with the pixel in the message
 * keeps the two distinguishable.
 */
async function clickBody(page: import('@playwright/test').Page, id: string): Promise<string | null> {
  const centre = await page.evaluate(bodyId => {
    const b = window.__sim!.world.getBody(bodyId)!
    return { x: b.position.x, y: b.position.y }
  }, id)
  const m = await mapWorld(page, centre)
  const onScreen = m.screen.x >= 0 && m.screen.y >= 0
    && m.screen.x <= m.rect.width && m.screen.y <= m.rect.height
  expect(onScreen, `${id} mapped to ${JSON.stringify(m.screen)}, outside the ` +
    `${Math.round(m.rect.width)}x${Math.round(m.rect.height)} canvas — the fixture's camera ` +
    `gesture moved it off screen`).toBe(true)
  await clickWorld(page, centre)
  return page.evaluate(() => window.__sim!.selected())
}

test(`§7.1 clicking a mapped body selects that body — ${TARGET}`, async ({ page }) => {
  for (const id of ['box0', 'box4', 'box9']) {
    expect.soft(await clickBody(page, id), `clicking the mapped centre of ${id}`).toBe(id)
  }
})

test('§7.1 the mapping survives a pan', async ({ page }) => {
  const before = await mapWorld(page, { x: 0, y: 1.25 })
  await panByPixels(page, 180, -90)
  const after = await mapWorld(page, { x: 0, y: 1.25 })

  // A pan must move the mapping by the pan amount; a mapping that ignores the camera would
  // return the same pixel and the click would still "work" by accident.
  expect(after.screen.x - before.screen.x, 'worldToScreen must follow a pan in x').toBeCloseTo(180, 0)
  expect(after.screen.y - before.screen.y, 'worldToScreen must follow a pan in y').toBeCloseTo(-90, 0)

  for (const id of ['box1', 'box6']) {
    expect.soft(await clickBody(page, id), `after a pan, clicking ${id}`).toBe(id)
  }
})

test('§7.1 the mapping survives a zoom', async ({ page }) => {
  const scaleBefore = await pixelsPerMetre(page)
  await zoomByWheel(page, -400)
  const scaleAfter = await pixelsPerMetre(page)
  expect(scaleAfter, 'a wheel-up must zoom in').toBeGreaterThan(scaleBefore * 1.1)

  for (const id of ['box2', 'box7']) {
    expect.soft(await clickBody(page, id), `after a zoom-in, clicking ${id}`).toBe(id)
  }

  await zoomByWheel(page, 1200)
  const zoomedOut = await pixelsPerMetre(page)
  expect(zoomedOut, 'a wheel-down must zoom out').toBeLessThan(scaleAfter)
  for (const id of ['box3', 'box8']) {
    expect.soft(await clickBody(page, id), `after a zoom-out, clicking ${id}`).toBe(id)
  }
})

test('§7.1 the mapping survives a pan and a zoom together', async ({ page }) => {
  await panByPixels(page, -100, 40)
  await zoomByWheel(page, -300)
  await panByPixels(page, 50, -25)
  for (const id of ['box1', 'box5']) {
    expect.soft(await clickBody(page, id), `after pan+zoom+pan, clicking ${id}`).toBe(id)
  }
})

test('a click on a box centre selects that box, not its neighbour', async ({ page }) => {
  // Regression for the pick-slop defect `ui-dev` reported: a screen-space tolerance converted to
  // world units is 0.31 m at 13 px/m, which is larger than half of this scene's 0.5 m boxes, so
  // every click matched the box *above* as well and the topmost candidate won. The hook reported
  // the correct pixel throughout, which is exactly why this needs a browser to catch.
  const wrong: string[] = []
  for (let i = 0; i < 10; i++) {
    const id = `box${i}`
    const got = await clickBody(page, id)
    if (got !== id) wrong.push(`${id} -> ${got}`)
  }
  expect(wrong, 'clicking a box centre selected a different box').toEqual([])
})

test('a click on empty space selects nothing', async ({ page }) => {
  await clickBody(page, 'box4')
  expect(await page.evaluate(() => window.__sim!.selected())).toBe('box4')
  // Well clear of the 20 m x 1 m ground and the stack.
  await clickWorld(page, { x: 7.5, y: 6 })
  expect(await page.evaluate(() => window.__sim!.selected()),
    'clicking empty space must clear the selection').toBeNull()
})

test('screenToWorld maps the canvas corners to a sane world rect', async ({ page }) => {
  const rect = await page.evaluate(() => {
    const sim = window.__sim!
    const r = sim.canvas().getBoundingClientRect()
    const tl = sim.screenToWorld({ x: 0, y: 0 })
    const br = sim.screenToWorld({ x: r.width, y: r.height })
    return { tl, br, w: r.width, h: r.height }
  })
  // +Y up: the canvas's top-left corner is the world rect's top-left, so its y is the larger.
  expect(rect.tl.y, 'the top of the canvas must be higher in the world than the bottom')
    .toBeGreaterThan(rect.br.y)
  expect(rect.br.x, 'the right of the canvas must be further right in the world')
    .toBeGreaterThan(rect.tl.x)

  // Aspect ratio must be preserved — a non-uniform scale makes a circle an ellipse and makes
  // every pick near the edges wrong by a different amount.
  const worldW = rect.br.x - rect.tl.x
  const worldH = rect.tl.y - rect.br.y
  expect(worldW / worldH).toBeCloseTo(rect.w / rect.h, 3)
})

test('the mapping still holds after the window is resized', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 620 })
  await nextFrames(page, 5)
  const size = await page.evaluate(() => {
    const r = window.__sim!.canvas().getBoundingClientRect()
    return { w: Math.round(r.width), h: Math.round(r.height) }
  })
  expect(size).not.toEqual({ w: 300, h: 150 })
  for (const id of ['box2', 'box8']) {
    expect.soft(await clickBody(page, id), `after a resize, clicking ${id}`).toBe(id)
  }
})
