/**
 * §7.1 — `window.__sim`.
 *
 * This is a contract transcribed, not a convenience API. The evaluation script knows nothing
 * about the UI and uses these fourteen members to drive it, so four things are non-negotiable:
 *
 *  1. **`version` is the literal `1`** and `world` is the **live** core world object — the same
 *     reference `createWorld`/`loadScene` returned, not a copy and not a projection. A script
 *     calls `__sim.world.getBody(id)` and expects to see this frame's state.
 *  2. **It is mounted as soon as the app is interactive, in dev *and* in the production build.**
 *     There is no `import.meta.env.DEV` guard anywhere in this file; `mountHook` is called
 *     unconditionally from `main.ts`. A build-stripped hook is the easy mistake here and it is
 *     invisible until the browser gate runs against `dist/`.
 *  3. **`worldToScreen` reflects the current pan and zoom** and is relative to the canvas
 *     element's top-left corner, because that is what lets a script put the mouse on a specific
 *     body. It delegates to `camera.ts`, which is also what the renderer's transform comes from,
 *     so the hook and the pixels cannot disagree.
 *  4. **Nothing here throws.** A script calling `select('nope')` or `loadScene(null)` must not
 *     produce an uncaught exception (§7.3), so every entry point validates and every one of them
 *     is wrapped.
 *
 * `world` is a getter rather than a stored property: `loadScene` and `reset` replace the world
 * object, and a script that captured `__sim.world` before a reset would otherwise be holding a
 * detached world that still steps.
 */
import type { Scene, Vec2, World, WorldStats } from '../core'
import type { App } from './app'
import { screenToWorld, worldToScreen } from './camera'
import { validateScene } from './scene-io'

export interface SimTestHook {
  version: 1
  world: World
  loadScene(scene: Scene): void
  reset(): void
  play(): void
  pause(): void
  stepOnce(): void
  isPaused(): boolean
  stats(): WorldStats & { fps: number }
  select(id: string | null): void
  selected(): string | null
  canvas(): HTMLCanvasElement
  worldToScreen(p: Vec2): Vec2
  screenToWorld(p: Vec2): Vec2
}

/** Declared on `Window` so `window.__sim` type-checks under `strict` without a cast at the call. */
declare global {
  interface Window {
    __sim?: SimTestHook
  }
}

export function createHook(app: App): SimTestHook {
  /** §7.3: a hook call with junk arguments is a no-op, never an uncaught exception. */
  const guard = <T>(fn: () => T, fallback: T): T => {
    try {
      return fn()
    } catch {
      return fallback
    }
  }

  const point = (p: Vec2): Vec2 => ({
    x: typeof p?.x === 'number' && Number.isFinite(p.x) ? p.x : 0,
    y: typeof p?.y === 'number' && Number.isFinite(p.y) ? p.y : 0,
  })

  return {
    version: 1,

    get world(): World {
      return app.sim.world
    },

    loadScene(scene: Scene): void {
      guard(() => {
        // The same validation a dropped file goes through, so a script cannot get a scene into
        // the world by a path the UI could not.
        const result = validateScene(scene)
        if (result.scene === null) {
          app.status(result.errors.join('; '), 'error')
          return
        }
        app.applyScene(result.scene, scene?.name ?? 'scene')
      }, undefined)
    },

    reset(): void { guard(() => app.resetScene(), undefined) },
    play(): void { guard(() => app.setPaused(false), undefined) },
    pause(): void { guard(() => app.setPaused(true), undefined) },
    stepOnce(): void { guard(() => app.stepOnce(), undefined) },
    isPaused(): boolean { return guard(() => app.sim.isPaused(), true) },

    stats(): WorldStats & { fps: number } {
      // The §7.1 return type is `WorldStats & { fps }`; the app's own `stats()` adds `frameMs`
      // and `subSteps`, which §2 allows ("you may export additional things") and the HUD uses.
      return guard<WorldStats & { fps: number }>(
        () => app.sim.stats(),
        { bodyCount: 0, contactCount: 0, steps: 0, stepTimeMs: 0, fps: 0 })
    },

    select(id: string | null): void {
      guard(() => app.select(typeof id === 'string' ? id : null), undefined)
    },

    selected(): string | null { return guard(() => app.selected, null) },

    canvas(): HTMLCanvasElement { return app.shell.canvas },

    /** §7.1: world metres → CSS pixels relative to the canvas element's top-left corner. */
    worldToScreen(p: Vec2): Vec2 {
      return guard(() => worldToScreen(app.camera, app.viewportSize(), point(p)), { x: 0, y: 0 })
    },

    screenToWorld(p: Vec2): Vec2 {
      return guard(() => screenToWorld(app.camera, app.viewportSize(), point(p)), { x: 0, y: 0 })
    },
  }
}

/** Mounted unconditionally — see point 2 of the file comment. */
export function mountHook(app: App): SimTestHook {
  const hook = createHook(app)
  window.__sim = hook
  return hook
}
