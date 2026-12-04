/**
 * §5 MUST — "grab and drag a body with the mouse **while the simulation is running**, with the
 * drag implemented as a physical constraint (so the dragged body still collides with the world
 * and shoves other bodies around) rather than by teleporting it."
 *
 * This is the requirement most easily faked, and a naive test cannot tell the difference: a UI
 * that assigns `body.position = cursor` passes "did the body move", passes "is it near the
 * cursor", and looks right on video. Four independent properties separate the two, and all four
 * are asserted here:
 *
 *  1. **A constraint exists while dragging.** The world's joint count rises by one for the
 *     duration of the grab and returns on release. A position-assigning drag adds nothing.
 *  2. **Bounded per-sub-step travel.** The dragged body's position delta per fixed sub-step stays
 *     physically plausible even when the cursor jumps metres between mouse events. A teleport
 *     reproduces the whole jump in one sub-step.
 *  3. **The world pushes back.** Dragging into static geometry stops the body at the surface. A
 *     teleport walks straight through it.
 *  4. **Other bodies are disturbed.** Grabbing the box at the *bottom* of a ten-box stack and
 *     pulling sideways moves the nine above it and knocks the stack over. A teleported body
 *     carries no momentum into its neighbours — this is the question the §5 clause is really
 *     asking.
 *
 * Every gesture runs with the simulation **playing**, because that is what §5 specifies and
 * because a paused drag exercises none of the solver.
 */
import { TARGET, bodySnapshot, expect, gotoApp, loadStem, mapWorld, nextFrames, test } from './helpers'
import type { Page } from '@playwright/test'

/** Per-frame samples of one body, taken in the page while a gesture is in flight. */
interface Track {
  maxDeltaPerStep: number
  maxSpeed: number
  samples: number
  steps: number
}

/** Starts recording the dragged body's position against the world's sub-step counter. */
async function startTracking(page: Page, id: string): Promise<void> {
  await page.evaluate(bodyId => {
    const w = window as unknown as { __track?: unknown }
    const state = {
      id: bodyId,
      last: null as null | { steps: number; x: number; y: number },
      maxDeltaPerStep: 0,
      samples: 0,
      raf: 0,
    }
    const tick = (): void => {
      const sim = window.__sim
      const b = sim?.world.getBody(bodyId)
      if (sim !== undefined && b !== undefined) {
        const steps = sim.stats().steps
        const here = { steps, x: b.position.x, y: b.position.y }
        if (state.last !== null) {
          const ds = here.steps - state.last.steps
          const d = Math.hypot(here.x - state.last.x, here.y - state.last.y)
          // Per sub-step, not per frame: a frame that ran three sub-steps legitimately moves
          // three times as far, and dividing is what makes the bound a statement about physics
          // rather than about the frame rate. A frame with zero sub-steps cannot move a body at
          // all, so it is counted at its face value and would fail the bound if it did.
          const per = ds > 0 ? d / ds : d
          if (per > state.maxDeltaPerStep) state.maxDeltaPerStep = per
          state.samples++
        }
        state.last = here
      }
      state.raf = requestAnimationFrame(tick)
    }
    state.raf = requestAnimationFrame(tick)
    w.__track = state
  }, id)
}

async function stopTracking(page: Page): Promise<Track> {
  return page.evaluate(() => {
    const w = window as unknown as {
      __track?: { raf: number; maxDeltaPerStep: number; samples: number }
    }
    const state = w.__track!
    cancelAnimationFrame(state.raf)
    return {
      maxDeltaPerStep: state.maxDeltaPerStep,
      maxSpeed: state.maxDeltaPerStep * 60,
      samples: state.samples,
      steps: window.__sim!.stats().steps,
    }
  })
}

/** How many joints the world holds right now. The drag constraint is one of them. */
async function jointCount(page: Page): Promise<number> {
  return page.evaluate(() => window.__sim!.world.serialize().joints?.length ?? 0)
}

/** Moves the mouse to a world point via §7.1 `worldToScreen`. */
async function moveToWorld(page: Page, p: { x: number; y: number }, steps = 1): Promise<void> {
  const m = await mapWorld(page, p)
  await page.mouse.move(m.client.x, m.client.y, { steps })
}

/**
 * Presses the left button on a body's *live* centre. Reading the live position matters: the
 * stack settles a few millimetres into the ground before any of these gestures start, and a
 * grab aimed at the authored position is a grab aimed slightly above the body.
 */
async function grabBody(page: Page, id: string): Promise<void> {
  const centre = await page.evaluate(bodyId => {
    const b = window.__sim!.world.getBody(bodyId)!
    return { x: b.position.x, y: b.position.y }
  }, id)
  await moveToWorld(page, centre)
  await page.mouse.down()
}

test.beforeEach(async ({ page }) => {
  await gotoApp(page)
  await loadStem(page, '02-stack')
  await page.getByTestId('tool-select').click()
  // Let the stack settle so "the stack fell over" is attributable to the drag and not to the
  // scene still arriving at rest.
  await page.evaluate(() => window.__sim!.play())
  await page.waitForTimeout(1200)
})

test(`§5 the drag is a constraint in the world, not a position write — ${TARGET}`, async ({ page }) => {
  const baseline = await jointCount(page)
  await grabBody(page, 'box0')
  await nextFrames(page, 3)
  const during = await jointCount(page)
  await moveToWorld(page, { x: 1.2, y: 1.0 }, 6)
  await nextFrames(page, 3)
  const stillDuring = await jointCount(page)
  await page.mouse.up()
  await nextFrames(page, 3)
  const after = await jointCount(page)

  expect(during, 'grabbing a body must add a joint to the world').toBe(baseline + 1)
  expect(stillDuring, 'the drag constraint must persist while the cursor moves').toBe(baseline + 1)
  expect(after, 'releasing must remove the drag constraint').toBe(baseline)
  expect(await page.evaluate(() => window.__sim!.selected())).toBe('box0')
})

test('§5 the dragged body never teleports, even when the cursor jumps metres', async ({ page }) => {
  await grabBody(page, 'box0')
  await startTracking(page, 'box0')

  // Four single-event jumps of ~3 m each, with no interpolation. A position-assigning drag
  // reproduces each jump inside one sub-step; a constraint cannot, because the solver has to
  // get there through impulses and `DRAG_MAX_PULL` bounds the error it is allowed to see.
  for (const target of [{ x: 3, y: 1.2 }, { x: -3, y: 1.2 }, { x: 3, y: 3.5 }, { x: 0, y: 0.6 }]) {
    await moveToWorld(page, target)
    await page.waitForTimeout(260)
  }
  const track = await stopTracking(page)
  await page.mouse.up()
  await nextFrames(page, 3)

  // eslint-disable-next-line no-console
  console.log(`[drag] worst per-sub-step travel ${track.maxDeltaPerStep.toFixed(4)} m ` +
              `(~${track.maxSpeed.toFixed(2)} m/s) over ${track.samples} frames`)

  expect(track.samples, 'the tracker must have sampled the gesture').toBeGreaterThan(20)
  // A jump of 3 m in one mouse event would appear as ~3 m in one sub-step under a teleport.
  // The bound is well under the smallest jump and well over anything a clamped soft constraint
  // produces (`ui-dev` measured 0.093 m per sub-step over a 6 m pull).
  expect(track.maxDeltaPerStep,
    'a per-sub-step position delta this large is a teleport, not a constraint')
    .toBeLessThan(0.35)
})

test('§5 a dragged body still collides with static geometry', async ({ page }) => {
  // The ground is a 20 m x 1 m static box centred at y = -0.5, so its surface is y = 0 and a
  // 0.5 m box resting on it has its centre at y = 0.25. Dragging the cursor well below the
  // ground must not put the body through it.
  await grabBody(page, 'box0')
  await nextFrames(page, 2)
  for (const target of [{ x: 1.5, y: -1.5 }, { x: 3, y: -2.5 }, { x: 4.5, y: -3.5 }]) {
    await moveToWorld(page, target)
    await page.waitForTimeout(280)
  }
  const deepest = await page.evaluate(() => window.__sim!.world.getBody('box0')!.position.y)
  await page.mouse.up()
  await nextFrames(page, 3)

  // eslint-disable-next-line no-console
  console.log(`[drag] dragging 3.5 m below the ground left box0 at y = ${deepest.toFixed(4)} m`)
  expect(deepest, 'the drag pulled the body through 1 m of static ground').toBeGreaterThan(0.2)
})

test('§5 dragging the bottom box of the stack shoves the stack over', async ({ page }) => {
  const before = await bodySnapshot(page)
  const stack = before.filter(b => b.id.startsWith('box'))
  expect(stack.length).toBe(10)

  await grabBody(page, 'box0')
  await startTracking(page, 'box0')

  // Pull sideways, in realistic mouse-sized increments, far enough to take the base out from
  // under the column.
  for (let i = 1; i <= 12; i++) {
    await moveToWorld(page, { x: i * 0.5, y: 0.25 })
    await page.waitForTimeout(70)
  }
  // Sample the rest of the stack *while still holding*, so the disturbance is attributable to
  // the drag rather than to whatever happens after the release.
  const during = await bodySnapshot(page)
  const track = await stopTracking(page)
  await page.mouse.up()
  await page.waitForTimeout(1200)
  const after = await bodySnapshot(page)

  const others = during.filter(b => b.id.startsWith('box') && b.id !== 'box0')
  const moving = others.filter(b => Math.hypot(b.vx, b.vy) > 0.05)
  const displaced = after.filter(b => b.id.startsWith('box') && b.id !== 'box0')
    .filter(b => Math.hypot(b.x - (before.find(o => o.id === b.id)?.x ?? 0),
                            b.y - (before.find(o => o.id === b.id)?.y ?? 0)) > 0.02)
  const maxFall = Math.max(...after.filter(b => b.id.startsWith('box') && b.id !== 'box0')
    .map(b => (before.find(o => o.id === b.id)?.y ?? 0) - b.y))

  // eslint-disable-next-line no-console
  console.log(`[drag] 9 boxes above the grab: ${moving.length} moving during the drag, ` +
              `${displaced.length} displaced > 2 cm after it, worst drop ${maxFall.toFixed(3)} m; ` +
              `worst per-sub-step travel ${track.maxDeltaPerStep.toFixed(4)} m`)

  expect(moving.length,
    'no other body had a velocity — the drag is not coupling into the world').toBeGreaterThan(0)
  expect(displaced.length,
    'the stack above the dragged box did not move — a teleported body shoves nothing')
    .toBeGreaterThanOrEqual(5)
  expect(maxFall, 'the stack did not come down').toBeGreaterThan(0.1)
  expect(track.maxDeltaPerStep, 'the shove must still not be a teleport').toBeLessThan(0.35)
})

test('§5 the drag works while the simulation is running, and gravity still applies', async ({ page }) => {
  expect(await page.evaluate(() => window.__sim!.isPaused()),
    '§5 requires the drag to work while running').toBe(false)

  // Lift the top box clear of the stack, hold it, and let go: it must fall. A kinematically
  // positioned body would hang in the air, or resume from wherever the cursor last was.
  const start = await page.evaluate(() => {
    const b = window.__sim!.world.getBody('box9')!
    return { x: b.position.x, y: b.position.y }
  })
  await grabBody(page, 'box9')
  for (let i = 1; i <= 10; i++) {
    await moveToWorld(page, { x: start.x + 2.5, y: start.y + i * 0.25 })
    await page.waitForTimeout(70)
  }
  // Hold at the final target. `DRAG_MAX_PULL` bounds how fast the constraint can close the
  // error, so the body is still catching up when the last mouse event is sent; measuring there
  // measures the lag, not the lift, and that is what made this assertion flaky.
  await page.waitForTimeout(700)
  const held = await page.evaluate(() => {
    const b = window.__sim!.world.getBody('box9')!
    return { y: b.position.y, x: b.position.x }
  })
  // eslint-disable-next-line no-console
  console.log(`[drag] box9 lifted from (${start.x.toFixed(2)}, ${start.y.toFixed(2)}) to ` +
              `(${held.x.toFixed(2)}, ${held.y.toFixed(2)}) and held`)
  expect(held.y - start.y, 'the box should have been lifted').toBeGreaterThan(1.0)
  expect(held.x - start.x, 'the box should have been pulled sideways').toBeGreaterThan(0.8)

  await page.mouse.up()
  await page.waitForTimeout(1200)
  const dropped = await page.evaluate(() => window.__sim!.world.getBody('box9')!.position.y)
  expect(dropped, 'a released body must fall — it is not kinematic').toBeLessThan(held.y - 1)
})
