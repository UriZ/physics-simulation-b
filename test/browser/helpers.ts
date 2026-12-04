/**
 * Shared machinery for the §7 browser suite.
 *
 * The suite exists because §7 is the one requirement nothing in the factory can check without a
 * browser: it is graded by a script that knows nothing about the UI and drives the app through
 * `window.__sim` and twenty exact `data-testid` strings. A unit test cannot see a hook stripped
 * by a production build, a canvas that CSS resolved to its intrinsic 300x150, or a
 * `console.error` from a failed favicon request — all three of which are real failure modes this
 * project has already hit.
 *
 * Two decisions here are load-bearing:
 *
 *  1. **The console watch is an `auto` fixture, so every test in the suite asserts §7.3 whether
 *     it asked to or not.** §7.3 is a property of *normal operation*, not of one dedicated test;
 *     a `console.error` raised while dragging belongs to the drag test's verdict. Tests that
 *     deliberately feed the app junk opt out by calling `allowErrors()`, which is explicit and
 *     greppable rather than a silently missing listener.
 *  2. **Every world fact is read through `window.__sim`, never through the DOM or a screenshot.**
 *     That is exactly the posture of the grading script, so a hook that disagrees with the
 *     pixels fails here rather than in the grader.
 */
import { test as base, expect, type Page } from '@playwright/test'

/** §7.2, verbatim. Order is the spec's. */
export const TEST_IDS = [
  'play', 'pause', 'step', 'reset', 'scene-menu', 'tool-circle', 'tool-box', 'tool-polygon',
  'tool-select', 'delete', 'inspector', 'inspector-mass', 'inspector-restitution',
  'inspector-friction', 'inspector-static', 'save-scene', 'debug-hud',
  'debug-toggle-contacts', 'debug-toggle-aabb', 'debug-toggle-velocity',
] as const

/** §6 filename stems, which §7.2 requires to be reachable from `scene-menu`. */
export const SCENE_STEMS = [
  '01-projectile', '02-stack', '03-ramp-friction', '04-pendulum',
  '05-newtons-cradle', '06-attractor', '07-domino-rules', '08-stress-300',
] as const

/** §7.1 members and the `typeof` each must have. */
export const HOOK_SHAPE: Record<string, 'function' | 'object' | 'number'> = {
  version: 'number',
  world: 'object',
  loadScene: 'function',
  reset: 'function',
  play: 'function',
  pause: 'function',
  stepOnce: 'function',
  isPaused: 'function',
  stats: 'function',
  select: 'function',
  selected: 'function',
  canvas: 'function',
  worldToScreen: 'function',
  screenToWorld: 'function',
}

export interface ConsoleWatch {
  /** Everything §7.3 counts: `console.error` and uncaught exceptions, in arrival order. */
  readonly entries: string[]
  /** Opt out of the end-of-test assertion. For tests that feed the app deliberate junk. */
  allowErrors(): void
  /** Entries seen so far, for an in-test assertion. */
  snapshot(): string[]
}

interface Fixtures {
  console73: ConsoleWatch
}

export const test = base.extend<Fixtures>({
  console73: [
    async ({ page }, use) => {
      const entries: string[] = []
      let enforced = true
      page.on('console', m => {
        if (m.type() === 'error') entries.push(`console.error: ${m.text()}`)
      })
      page.on('pageerror', e => {
        entries.push(`uncaught: ${e.message}`)
      })
      const watch: ConsoleWatch = {
        entries,
        allowErrors: () => { enforced = false },
        snapshot: () => entries.slice(),
      }
      await use(watch)
      if (enforced) {
        expect(entries, '§7.3: no console.error and no uncaught exception').toEqual([])
      }
    },
    { auto: true },
  ],
})

export { expect }

/**
 * Loads the app and waits for the §7.1 hook. The wait is on `__sim.version`, not on a DOM node,
 * because §7.1's contract is "mounted as soon as the app is interactive" and that is the only
 * signal the grading script has.
 */
export async function gotoApp(page: Page, query = ''): Promise<void> {
  await page.goto('/' + query)
  await page.waitForFunction(() => window.__sim !== undefined && window.__sim.version === 1)
  // The app mounts the hook before the first frame; one frame of settling gives the canvas its
  // measured size and the HUD its first numbers.
  await nextFrames(page, 2)
}

/** Resolves after `n` animation frames have run in the page. */
export async function nextFrames(page: Page, n: number): Promise<void> {
  await page.evaluate(count => new Promise<void>(resolve => {
    let left = count
    const tick = (): void => {
      if (--left <= 0) resolve()
      else requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }), n)
}

/**
 * Loads a §6 scene through the `scene-menu` control — the route §7.2 specifies — and waits for
 * the scene to be in the world. The bundled scenes are lazily-imported chunks, so the
 * `change` handler is async and there is no synchronous moment at which the load has happened.
 */
export async function loadStem(page: Page, stem: string): Promise<void> {
  await page.getByTestId('scene-menu').selectOption(stem)
  // `document.title` is set by `applyScene` from the loaded scene's name and is far cheaper to
  // poll than `serialize()`, which would mean re-serialising 300 bodies on every animation frame.
  await page.waitForFunction(
    s => document.title.startsWith(s) && (window.__sim?.stats().bodyCount ?? 0) > 0,
    stem,
  )
  await nextFrames(page, 1)
}

export interface BodySnapshot {
  id: string
  x: number
  y: number
  vx: number
  vy: number
  angle: number
  asleep: boolean
  isStatic: boolean
}

/** Every body's §2 `BodyState`, flattened to something `page.evaluate` can return. */
export async function bodySnapshot(page: Page): Promise<BodySnapshot[]> {
  return page.evaluate(() => window.__sim!.world.bodies().map(b => ({
    id: b.id,
    x: b.position.x,
    y: b.position.y,
    vx: b.velocity.x,
    vy: b.velocity.y,
    angle: b.angle,
    asleep: b.asleep,
    isStatic: !Number.isFinite(b.mass),
  })))
}

/** Runs the simulation for `seconds` of wall clock with the real frame loop, then pauses. */
export async function runFor(page: Page, seconds: number): Promise<void> {
  await page.evaluate(() => window.__sim!.play())
  await page.waitForTimeout(seconds * 1000)
  await page.evaluate(() => window.__sim!.pause())
}

export interface MappedPoint {
  /** Page coordinates, for `page.mouse` — the canvas rect offset added to §7.1 screen space. */
  client: { x: number; y: number }
  /** What `worldToScreen` returned: CSS pixels from the canvas's top-left corner. */
  screen: { x: number; y: number }
  /** The canvas's CSS rect, so a test can tell "off screen" from "wrong transform". */
  rect: { left: number; top: number; width: number; height: number }
}

/**
 * Maps a world point to page coordinates via §7.1 `worldToScreen`.
 *
 * This is precisely what the grading script must do to put the mouse on a body, so every
 * interaction test in this suite goes through it rather than through a `locator.click()` on the
 * canvas. A scale or offset error in `worldToScreen` therefore fails a test about picking, not a
 * test about the hook.
 */
export async function mapWorld(page: Page, p: { x: number; y: number }): Promise<MappedPoint> {
  return page.evaluate(world => {
    const sim = window.__sim!
    const r = sim.canvas().getBoundingClientRect()
    const screen = sim.worldToScreen(world)
    return {
      client: { x: r.left + screen.x, y: r.top + screen.y },
      screen,
      rect: { left: r.left, top: r.top, width: r.width, height: r.height },
    }
  }, p)
}

/** Clicks the world point `p` with the left button, via §7.1 `worldToScreen`. */
export async function clickWorld(page: Page, p: { x: number; y: number }): Promise<MappedPoint> {
  const m = await mapWorld(page, p)
  await page.mouse.move(m.client.x, m.client.y)
  await page.mouse.down()
  await page.mouse.up()
  await nextFrames(page, 1)
  return m
}

/** Pans by dragging with the right button, which `app.ts` wires to a pan. */
export async function panByPixels(page: Page, dx: number, dy: number): Promise<void> {
  const m = await mapWorld(page, { x: 0, y: 0 })
  const cx = m.rect.left + m.rect.width / 2
  const cy = m.rect.top + m.rect.height / 2
  await page.mouse.move(cx, cy)
  await page.mouse.down({ button: 'right' })
  await page.mouse.move(cx + dx, cy + dy, { steps: 8 })
  await page.mouse.up({ button: 'right' })
  await nextFrames(page, 2)
}

/** Zooms with the wheel at the canvas centre. Negative `deltaY` zooms in. */
export async function zoomByWheel(page: Page, deltaY: number): Promise<void> {
  const m = await mapWorld(page, { x: 0, y: 0 })
  await page.mouse.move(m.rect.left + m.rect.width / 2, m.rect.top + m.rect.height / 2)
  await page.mouse.wheel(0, deltaY)
  await nextFrames(page, 2)
}

/** Current pixels-per-metre, derived from the hook rather than read out of the UI. */
export async function pixelsPerMetre(page: Page): Promise<number> {
  return page.evaluate(() => {
    const a = window.__sim!.worldToScreen({ x: 0, y: 0 })
    const b = window.__sim!.worldToScreen({ x: 1, y: 0 })
    return b.x - a.x
  })
}

/** Dispatches a synthetic file drop on the viewport, the way a dropped scene arrives. */
export async function dropText(page: Page, filename: string, text: string): Promise<void> {
  await page.evaluate(({ name, body }) => {
    const dt = new DataTransfer()
    dt.items.add(new File([body], name, { type: 'application/json' }))
    const zone = document.getElementById('viewport') ?? document.body
    for (const type of ['dragenter', 'dragover', 'drop'] as const) {
      zone.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }))
    }
  }, { name: filename, body: text })
  await nextFrames(page, 3)
}

/** p50 / p95 / max of a sample array, rounded to two decimals. */
export function percentiles(samples: number[]): { p50: number; p95: number; max: number; n: number } {
  const s = samples.slice().sort((a, b) => a - b)
  const at = (q: number): number => s[Math.min(s.length - 1, Math.floor(q * s.length))] ?? 0
  const round = (v: number): number => Math.round(v * 100) / 100
  return { p50: round(at(0.5)), p95: round(at(0.95)), max: round(s[s.length - 1] ?? 0), n: s.length }
}

/** The target this run is driving, for the report line. Mirrors `playwright.config.ts`. */
export const TARGET = process.env.SIM_TARGET === 'dev' ? 'dev server' : 'production build'
