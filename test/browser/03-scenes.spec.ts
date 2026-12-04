/**
 * §7.2 — every §6 benchmark scene is reachable from `scene-menu` by its filename stem, loads
 * into the world, and survives being run.
 *
 * One test per stem, so a failure names the scene rather than "scenes are broken". The checks
 * are deliberately about the *world*, not about pixels: the §7 grading script reads
 * `__sim.world`, so a scene that renders but loads no bodies is the failure to catch.
 */
import { SCENE_STEMS, TARGET, bodySnapshot, expect, gotoApp, loadStem, runFor, test } from './helpers'

/** What each scene must contain once loaded, from §6. */
const EXPECTED: Record<string, { minBodies: number; joints?: number; fields?: number; rules?: number }> = {
  '01-projectile': { minBodies: 2 },
  '02-stack': { minBodies: 11 },
  '03-ramp-friction': { minBodies: 7 },
  '04-pendulum': { minBodies: 2, joints: 1 },
  '05-newtons-cradle': { minBodies: 5, joints: 5 },
  '06-attractor': { minBodies: 5, fields: 1 },
  '07-domino-rules': { minBodies: 15, rules: 4 },
  '08-stress-300': { minBodies: 303 },
}

for (const stem of SCENE_STEMS) {
  test(`§7.2 scene-menu loads ${stem} — ${TARGET}`, async ({ page }) => {
    await gotoApp(page)
    await loadStem(page, stem)

    const want = EXPECTED[stem]!
    const scene = await page.evaluate(() => {
      const s = window.__sim!.world.serialize()
      return {
        name: s.name,
        bodies: s.bodies?.length ?? 0,
        fields: s.fields?.length ?? 0,
        joints: s.joints?.length ?? 0,
        rules: s.rules?.length ?? 0,
        gravity: s.world?.gravity ?? null,
      }
    })

    expect(scene.name, 'the loaded scene must be the one the menu named').toBe(stem)
    expect(scene.bodies, `${stem} body count`).toBeGreaterThanOrEqual(want.minBodies)
    if (want.joints !== undefined) expect(scene.joints, `${stem} joints`).toBeGreaterThanOrEqual(want.joints)
    if (want.fields !== undefined) expect(scene.fields, `${stem} fields`).toBeGreaterThanOrEqual(want.fields)
    if (want.rules !== undefined) expect(scene.rules, `${stem} rules`).toBeGreaterThanOrEqual(want.rules)

    // Run it. A scene that loads and then NaNs out on the first step is worse than one that
    // fails to load, because the UI looks fine and everything has vanished.
    await runFor(page, 1.2)
    const after = await bodySnapshot(page)
    expect(after.length, `${stem} must still have bodies after running`).toBeGreaterThanOrEqual(1)
    const nonFinite = after.filter(b => ![b.x, b.y, b.vx, b.vy, b.angle].every(Number.isFinite))
    expect(nonFinite.map(b => b.id), `${stem} produced non-finite state`).toEqual([])
    expect(await page.evaluate(() => window.__sim!.stats().steps),
      `${stem} must actually have stepped`).toBeGreaterThan(30)
  })
}

test('§6 `06-attractor` keeps its own zero gravity through the scene menu', async ({ page }) => {
  // The documented trap: an explicit `WorldOptions` beats the scene's own `world` block, so a
  // scene menu that re-applies a global gravity setting silently kills this scene. The symptom
  // is bodies falling instead of orbiting, which looks like a broken field, not a broken menu.
  await gotoApp(page)
  await loadStem(page, '06-attractor')
  const gravity = await page.evaluate(() => window.__sim!.world.serialize().world?.gravity ?? null)
  expect(gravity?.x).toBeCloseTo(0, 12)
  expect(gravity?.y, '06-attractor must load with gravity {0,0}').toBeCloseTo(0, 12)

  const before = await bodySnapshot(page)
  await runFor(page, 2)
  const after = await bodySnapshot(page)

  for (const b of after.filter(o => !o.isStatic)) {
    const was = before.find(o => o.id === b.id)!
    const r0 = Math.hypot(was.x, was.y)
    const r1 = Math.hypot(b.x, b.y)
    // An orbit stays within a band around its radius. Under −9.81 gravity the orbiters would be
    // metres below where they started after two seconds, which is what this catches.
    expect.soft(Math.abs(r1 - r0), `${b.id} must stay in orbit, not fall`).toBeLessThan(r0 * 0.6 + 0.5)
  }
  const fell = after.filter(o => !o.isStatic).every(o => o.y < (before.find(b => b.id === o.id)?.y ?? 0) - 1)
  expect(fell, 'every orbiter fell — the scene menu applied gravity over the scene block').toBe(false)
})

test('§5 `?scene=` loads a benchmark scene on its own', async ({ page }) => {
  await gotoApp(page, '?scene=04-pendulum')
  await page.waitForFunction(() => document.title.startsWith('04-pendulum'))
  const scene = await page.evaluate(() => {
    const s = window.__sim!.world.serialize()
    return { name: s.name, bodies: s.bodies?.length ?? 0, joints: s.joints?.length ?? 0 }
  })
  expect(scene.name).toBe('04-pendulum')
  expect(scene.joints).toBeGreaterThanOrEqual(1)
})
