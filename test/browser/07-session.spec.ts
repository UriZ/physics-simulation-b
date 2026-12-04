/**
 * §7.3 — "Normal operation … must produce no `console.error` and no uncaught exceptions. The
 * evaluation records every one."
 *
 * Every other file in this suite already asserts this through the `console73` fixture, so this
 * one exists for the part they do not cover: a **single uninterrupted session** that does all of
 * it in one page, in the order a person would, including the paths that are *supposed* to fail.
 * A per-test page reload hides exactly the class of bug §7.3 is aimed at — a stale listener, a
 * leaked object URL, a diagnostics cursor that never resets, a handler that throws only on the
 * second scene.
 *
 * The malformed-input half is the part worth arguing for. §7.3 says *normal operation*, and a
 * user dropping the wrong file is normal operation: the application must put a message in the UI
 * and keep going. It is also the easiest place to leave a `console.error(err)` behind, which is
 * why every one of these inputs is fed through the real UI path rather than only through the hook.
 */
import { SCENE_STEMS, TARGET, expect, gotoApp, dropText, loadStem, nextFrames, test } from './helpers'

/** Deliberately broken scene input. Each one must become a UI message, not a console error. */
const MALFORMED: { label: string; text: string }[] = [
  { label: 'empty file', text: '' },
  { label: 'truncated json', text: '{"version":1,"bodies":[' },
  { label: 'not json at all', text: 'this is not json, it is a sentence' },
  { label: 'json but not an object', text: '[1,2,3]' },
  { label: 'json null', text: 'null' },
  { label: 'no version', text: '{"bodies":[]}' },
  { label: 'wrong version', text: '{"version":99,"bodies":[]}' },
  { label: 'bodies not an array', text: '{"version":1,"bodies":"ten boxes"}' },
  { label: 'body with no shape', text: '{"version":1,"bodies":[{"position":{"x":0,"y":0}}]}' },
  { label: 'unknown shape kind', text: '{"version":1,"bodies":[{"shape":{"kind":"trapezoid"},"position":{"x":0,"y":0}}]}' },
  {
    label: 'non-finite pose',
    text: '{"version":1,"bodies":[{"shape":{"kind":"circle","radius":1},"position":{"x":null,"y":0},"angle":1e400}]}',
  },
  {
    label: 'negative radius',
    text: '{"version":1,"bodies":[{"shape":{"kind":"circle","radius":-5},"position":{"x":0,"y":0}}]}',
  },
  {
    label: 'overflowing extents',
    text: '{"version":1,"bodies":[{"shape":{"kind":"box","width":1e200,"height":1e200},"position":{"x":0,"y":0}}]}',
  },
  {
    label: 'joint to a body that is not there',
    text: '{"version":1,"bodies":[],"joints":[{"kind":"distance","a":"ghost","b":null}]}',
  },
  {
    label: 'rule with an unknown action',
    text: '{"version":1,"bodies":[],"rules":[{"when":{"event":"contact","a":"x","b":"y"},"then":[{"do":"explode"}]}]}',
  },
  {
    label: 'non-convex polygon',
    text: '{"version":1,"bodies":[{"shape":{"kind":"polygon","points":[{"x":0,"y":0},{"x":2,"y":0},{"x":1,"y":1},{"x":2,"y":2},{"x":0,"y":2}]},"position":{"x":0,"y":3}}]}',
  },
  { label: 'a megabyte of nothing', text: `{"version":1,"bodies":[],"junk":"${'x'.repeat(1_000_000)}"}` },
]

test(`§7.3 one uninterrupted session stays console-clean — ${TARGET}`, async ({ page, console73 }) => {
  test.setTimeout(240_000)
  await gotoApp(page)

  // --- 1. every scene, loaded and run, with every overlay layer on ---------------------------
  for (const id of ['debug-toggle-contacts', 'debug-toggle-aabb', 'debug-toggle-velocity'] as const) {
    await page.getByTestId(id).check()
  }
  for (const stem of SCENE_STEMS) {
    await loadStem(page, stem)
    await page.evaluate(() => window.__sim!.play())
    await page.waitForTimeout(stem === '08-stress-300' ? 1500 : 700)
    await page.evaluate(() => window.__sim!.pause())
    expect(console73.snapshot(), `console went red while running ${stem}`).toEqual([])
  }

  // --- 2. every overlay layer toggled on and off, twice ---------------------------------------
  // All six §5 MUST layers, not only the three §7.2 names — the undocumented ones are the ones
  // nobody toggles by hand.
  await loadStem(page, '02-stack')
  await page.evaluate(() => window.__sim!.play())
  // The side panels are `<details>`; a collapsed one has no layout box and its controls cannot
  // be clicked. Opening all of them is how a user reaches them and makes the sweep deterministic.
  await page.evaluate(() => {
    for (const d of Array.from(document.querySelectorAll('details'))) d.open = true
  })
  const boxes = page.locator('input[type=checkbox]')
  const n = await boxes.count()
  expect(n, 'the overlay panel must have checkboxes to toggle').toBeGreaterThanOrEqual(6)
  // Twice, so every checkbox ends where it started and step 4 inherits the default create flags.
  for (let round = 0; round < 2; round++) {
    for (let i = 0; i < n; i++) {
      const box = boxes.nth(i)
      if (await box.isDisabled() || !await box.isVisible()) continue
      await box.click()
      await nextFrames(page, 2)
    }
  }
  expect(console73.snapshot(), 'console went red while toggling overlays').toEqual([])

  // --- 3. stepping while paused ---------------------------------------------------------------
  await page.getByTestId('pause').click()
  for (let i = 0; i < 20; i++) await page.getByTestId('step').click()
  await page.getByTestId('reset').click()
  await nextFrames(page, 3)
  expect(console73.snapshot(), 'console went red while single-stepping').toEqual([])

  // --- 4. creating bodies with each tool, then deleting them -----------------------------------
  await page.getByTestId('play').click()
  const canvasRect = await page.evaluate(() => {
    const r = window.__sim!.canvas().getBoundingClientRect()
    return { left: r.left, top: r.top, width: r.width, height: r.height }
  })
  const made: string[] = []
  for (const [i, tool] of (['tool-circle', 'tool-box', 'tool-polygon'] as const).entries()) {
    await page.getByTestId(tool).click()
    const x = canvasRect.left + canvasRect.width * (0.25 + i * 0.18)
    const y = canvasRect.top + canvasRect.height * 0.22
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 42, y + 42, { steps: 6 })
    await page.mouse.up()
    await nextFrames(page, 3)
    const ids = await page.evaluate(() => window.__sim!.world.bodies().map(b => b.id))
    const fresh = ids.filter(id => !id.startsWith('box') && id !== 'ground' && !made.includes(id))
    made.push(...fresh)
  }
  expect(made.length, 'the three create tools must have produced bodies').toBeGreaterThanOrEqual(3)

  await page.getByTestId('tool-select').click()
  for (const id of made) {
    await page.evaluate(bodyId => window.__sim!.select(bodyId), id)
    await nextFrames(page, 1)
    await page.getByTestId('delete').click()
    await nextFrames(page, 1)
  }
  expect(console73.snapshot(), 'console went red while creating and deleting bodies').toEqual([])

  // --- 5. dragging, including off the edge of the canvas and onto a deleted body ---------------
  await page.evaluate(() => window.__sim!.select('box0'))
  const grab = await page.evaluate(() => {
    const b = window.__sim!.world.getBody('box0')!
    const s = window.__sim!.worldToScreen(b.position)
    const r = window.__sim!.canvas().getBoundingClientRect()
    return { x: r.left + s.x, y: r.top + s.y }
  })
  await page.mouse.move(grab.x, grab.y)
  await page.mouse.down()
  await page.mouse.move(grab.x + 220, grab.y - 120, { steps: 10 })
  // Delete the body out from under the live drag: `refreshDragConstraint` has to notice.
  await page.evaluate(() => window.__sim!.world.removeBody('box0'))
  await page.mouse.move(grab.x + 300, grab.y - 60, { steps: 6 })
  await page.mouse.up()
  await nextFrames(page, 5)
  expect(console73.snapshot(), 'console went red while dragging a body that was deleted mid-drag').toEqual([])

  // --- 6. a save -------------------------------------------------------------------------------
  const download = page.waitForEvent('download')
  await page.getByTestId('save-scene').click()
  await download
  await nextFrames(page, 3)
  expect(console73.snapshot(), 'console went red on save').toEqual([])

  // --- 7. malformed scene JSON, through the drop path and through the hook ---------------------
  for (const bad of MALFORMED) {
    await dropText(page, `bad-${bad.label.replace(/\W+/g, '-')}.json`, bad.text)
    expect(console73.snapshot(), `console went red on a dropped ${bad.label}`).toEqual([])
  }
  // A non-.json name, which the loader refuses before reading.
  await dropText(page, 'scene.txt', '{"version":1,"bodies":[]}')
  // A drop with no file at all.
  await page.evaluate(() => {
    const zone = document.getElementById('viewport') ?? document.body
    zone.dispatchEvent(new DragEvent('drop', {
      dataTransfer: new DataTransfer(), bubbles: true, cancelable: true,
    }))
  })
  await nextFrames(page, 3)

  for (const bad of MALFORMED) {
    await page.evaluate(t => {
      let parsed: unknown
      try { parsed = JSON.parse(t) } catch { parsed = t }
      window.__sim!.loadScene(parsed as never)
    }, bad.text)
    await nextFrames(page, 2)
    expect(console73.snapshot(), `console went red on ${bad.label} through the hook`).toEqual([])
  }
  // Objects JSON cannot express, straight through the hook.
  await page.evaluate(() => {
    const circular: Record<string, unknown> = { version: 1, bodies: [] }
    circular.self = circular
    window.__sim!.loadScene(circular as never)
    window.__sim!.loadScene({ version: 1, bodies: [{ get shape(): never { throw new Error('boom') } }] } as never)
  })
  await nextFrames(page, 5)

  // --- 8. a bad `?scene=` -----------------------------------------------------------------------
  await gotoApp(page, '?scene=does-not-exist')
  await nextFrames(page, 5)
  await gotoApp(page, '?scene=https://example.invalid/evil.json')
  await nextFrames(page, 5)

  // --- 9. still alive -------------------------------------------------------------------------
  await loadStem(page, '05-newtons-cradle')
  await page.evaluate(() => window.__sim!.play())
  await page.waitForTimeout(800)
  const alive = await page.evaluate(() => ({
    version: window.__sim!.version,
    steps: window.__sim!.stats().steps,
    bodies: window.__sim!.stats().bodyCount,
  }))
  expect(alive.version).toBe(1)
  expect(alive.bodies).toBe(5)
  expect(alive.steps, 'the app must still be simulating after all of that').toBeGreaterThan(20)

  // The fixture asserts this again at teardown; asserting here too makes the failure point
  // obvious in the report rather than attributing everything to the last line of the test.
  expect(console73.entries, '§7.3 across the whole session').toEqual([])
})
