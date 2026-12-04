/**
 * The contact overlay's data source, in a browser, sub-step by sub-step.
 *
 * `WorldInternal.contacts()` is what the §5 MUST "contact points and normals" layer draws. Two
 * things about it are documented and must **not** be filed as rendering bugs:
 *
 *  - it returns **prepare-time** geometry, so the point describes the pose before
 *    `integratePositions` and trails a moving body by up to one sub-step of travel (measured at
 *    6.7 cm for a body at 4 m/s);
 *  - a **sleeping island produces no constraints at all**, so a settled pile's markers correctly
 *    vanish while the bodies are still touching.
 *
 * The defect the accessor was added to fix was a different one: the overlay was *stale at first
 * touch* — the first frame of a collision reported nothing, or reported the previous frame's
 * geometry. That is what this file pins, and it needs sub-step resolution to see, which is why
 * it drives `stepOnce()` rather than watching the frame loop.
 */
import { TARGET, expect, gotoApp, nextFrames, test } from './helpers'

/** A ball dropped onto a dead floor: one contact, one normal, no bounce to confuse the trace. */
const DROP = {
  version: 1,
  name: 'first-touch',
  world: { gravity: { x: 0, y: -9.81 }, fixedTimeStep: 1 / 60, seed: 0 },
  bodies: [
    {
      id: 'floor', shape: { kind: 'box', width: 10, height: 1 }, position: { x: 0, y: -0.5 },
      static: true, restitution: 0, friction: 0.5,
    },
    {
      id: 'ball', shape: { kind: 'circle', radius: 0.25 }, position: { x: 0, y: 2 },
      restitution: 0, friction: 0.5,
    },
  ],
}

interface Sample {
  step: number
  ballY: number
  speed: number
  contacts: number
  pointY: number | null
  separation: number | null
  normalY: number | null
  asleep: boolean
}

test(`the contact overlay is live from the first touching sub-step — ${TARGET}`, async ({ page }) => {
  await gotoApp(page)
  const trace: Sample[] = await page.evaluate(scene => {
    const sim = window.__sim!
    sim.loadScene(scene as never)
    sim.pause()
    const reader = sim.world as unknown as {
      contacts?: () => { point: { x: number; y: number }; normal: { x: number; y: number }; separation: number }[]
    }
    const out: Sample[] = []
    for (let i = 0; i < 200; i++) {
      sim.stepOnce()
      const b = sim.world.getBody('ball')!
      const cs = reader.contacts?.() ?? []
      out.push({
        step: i,
        ballY: b.position.y,
        speed: Math.hypot(b.velocity.x, b.velocity.y),
        contacts: cs.length,
        pointY: cs[0]?.point.y ?? null,
        separation: cs[0]?.separation ?? null,
        normalY: cs[0]?.normal.y ?? null,
        asleep: b.asleep,
      })
    }
    return out
  }, DROP)

  expect(await page.evaluate(() => typeof (window.__sim!.world as unknown as Record<string, unknown>).contacts),
    'the contacts accessor the overlay reads must exist on the live world').toBe('function')

  const firstTouch = trace.findIndex(s => s.contacts > 0)
  expect(firstTouch, 'a dropped ball must produce a contact within 200 sub-steps').toBeGreaterThan(0)
  const first = trace[firstTouch]!

  // eslint-disable-next-line no-console
  console.log(`[contacts] first contact at sub-step ${first.step}: ball y ${first.ballY.toFixed(5)}, ` +
    `speed ${first.speed.toFixed(3)} m/s, point y ${first.pointY?.toFixed(5)}, ` +
    `separation ${first.separation?.toFixed(5)}, normal y ${first.normalY?.toFixed(3)}`)

  // Nothing before the touch. A marker drawn before anything is near anything else is the other
  // half of "stale": leftover geometry from a previous frame or a previous scene.
  expect(trace.slice(0, firstTouch).every(s => s.contacts === 0),
    'contacts were reported before the ball was anywhere near the floor').toBe(true)

  // The normal must point from the floor up at the ball (or from the ball down at the floor);
  // either sign is legitimate depending on which body is `a`, but it must be vertical.
  expect(Math.abs(first.normalY ?? 0), 'the floor contact normal must be vertical').toBeCloseTo(1, 2)

  // **The staleness bound.** The reported point is prepare-time geometry, so it may trail the
  // rendered body by one sub-step of travel — and by no more than that. The floor's surface is
  // y = 0, so a point mid-way between the two surfaces sits at `separation / 2` above it.
  const travelPerStep = first.speed / 60
  const expectedPointY = (first.separation ?? 0) / 2
  expect(Math.abs((first.pointY ?? 0) - expectedPointY),
    'the contact point is not mid-way between the surfaces it reports').toBeLessThan(1e-9)
  expect(Math.abs((first.pointY ?? 0) - (first.ballY - 0.25)),
    `the contact point trails the body by more than one sub-step of travel ` +
    `(${travelPerStep.toFixed(4)} m at ${first.speed.toFixed(2)} m/s)`)
    .toBeLessThan(travelPerStep + 1e-6)

  // From the first touch until the island sleeps, the marker must stay live every sub-step.
  const sleepAt = trace.findIndex(s => s.asleep)
  const awakeWindow = trace.slice(firstTouch, sleepAt === -1 ? trace.length : sleepAt)
  const gaps = awakeWindow.filter(s => s.contacts === 0).map(s => s.step)
  expect(gaps, 'the contact marker flickered off while the body was awake and resting').toEqual([])

  // And the documented behaviour, pinned so nobody "fixes" it: a sleeping island produces no
  // constraints, so its markers correctly vanish.
  //
  // The sub-step on which `asleep` first reads true still reports its contact, and that is not a
  // discrepancy: sleep is decided at the end of the pipeline, after `prepareContacts` has
  // already written the geometry for that sub-step. The marker goes away on the sub-step after.
  if (sleepAt !== -1 && sleepAt + 1 < trace.length) {
    // eslint-disable-next-line no-console
    console.log(`[contacts] asleep first reads true at sub-step ${sleepAt} with ` +
      `${trace[sleepAt]!.contacts} contact(s) still reported (sleep is applied after the ` +
      `contacts are prepared); the next sub-step reports ${trace[sleepAt + 1]!.contacts}`)
    expect(trace[sleepAt + 1]!.contacts,
      'a sleeping island must report no contacts — it produces no constraints').toBe(0)
    expect(trace.slice(sleepAt + 1).every(s => s.contacts === 0),
      'contacts reappeared without the body waking').toBe(true)
  }
})

test('the contacts layer draws something at the moment of impact', async ({ page }) => {
  await gotoApp(page)
  await page.evaluate(scene => window.__sim!.loadScene(scene as never), DROP)

  // Advance to the exact sub-step of first contact and stop there. Both screenshots are then
  // taken of the *same* world state, so the only difference between them is the layer — a
  // before/after comparison across the impact would differ because the ball moved.
  const landed = await page.evaluate(() => {
    const sim = window.__sim!
    const reader = sim.world as unknown as { contacts?: () => unknown[] }
    sim.pause()
    for (let i = 0; i < 200; i++) {
      sim.stepOnce()
      const n = (reader.contacts?.() ?? []).length
      if (n > 0) return { step: i, contacts: n }
    }
    return { step: -1, contacts: 0 }
  })
  expect(landed.contacts, 'no contact to draw').toBeGreaterThan(0)

  const canvas = page.locator('#viewport canvas')
  await page.getByTestId('debug-toggle-contacts').uncheck()
  await nextFrames(page, 3)
  const off = await canvas.screenshot()
  await page.getByTestId('debug-toggle-contacts').check()
  await nextFrames(page, 3)
  const on = await canvas.screenshot()
  expect(Buffer.compare(off, on) !== 0,
    `the contacts layer drew nothing at the impact sub-step, where ${landed.contacts} ` +
    `contact(s) were live`).toBe(true)
})
