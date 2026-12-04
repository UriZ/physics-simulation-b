/**
 * Shared scaffolding for the §6 benchmark-scene assertions.
 *
 * These tests are different in kind from `test/core/**`: they load the **committed JSON** from
 * `scenes/` rather than building a world in code, so they are simultaneously the assertion that
 * each scene demonstrates its named phenomenon and the only test in the repo of `loadScene`'s
 * derive-everything-from-descs path — an authored scene has no `state` block (ADR-011) and these
 * eight files are the only inputs that exercise that branch.
 *
 * They go through `loadSceneImpl` rather than `loadScene` for one reason: `diagnostics()`.
 * `loadScene` never throws on bad input, it *reports* (§7.3), so a scene with a typo would load
 * as a quietly emptier world and every behavioural assertion below would fail for a reason that
 * looks like physics. `expectClean()` checks the diagnostic channel first.
 */
import { expect } from 'vitest'
import { readFileSync } from 'node:fs'
import type { BodyState, WorldOptions } from '../../src/core/types'
import type { Scene, WorldInternal } from '../../src/core/index'
import { loadSceneImpl } from '../../src/core/index'

export const H = 1 / 60

/** Parses one committed scene file. */
export function sceneJson(stem: string): Scene {
  return JSON.parse(readFileSync(`scenes/${stem}.json`, 'utf8')) as Scene
}

/**
 * Loads a committed scene and asserts it loaded cleanly.
 *
 * `clock` is injected here because the core never reads one (ADR-012): without it
 * `WorldStats.stepTimeMs` is exactly `0`, which is the correct documented value and not a stub,
 * and `08-stress-300` could not record a step time at all.
 */
export function loadBenchmark(stem: string, options?: WorldOptions): WorldInternal {
  const scene = sceneJson(stem)
  expect(scene.version).toBe(1)
  // ADR-011: `serialize()` emits a `state` block and `loadScene` prefers it. An authored scene
  // must not have one, or these files would stop testing the desc path.
  expect('state' in scene).toBe(false)
  const w = loadSceneImpl(scene, { clock: () => performance.now(), ...options })
  expect(w.diagnostics()).toEqual([])
  expect(w.bodies().length).toBe(scene.bodies?.length ?? 0)
  return w
}

export const steps = (w: WorldInternal, n: number): void => {
  for (let i = 0; i < n; i++) w.step()
}

export const bodyOf = (w: WorldInternal, id: string): BodyState => {
  const b = w.getBody(id)
  expect(b, `scene has no body "${id}"`).toBeDefined()
  return b as BodyState
}

export const speed = (b: BodyState): number => Math.hypot(b.velocity.x, b.velocity.y)

/** Static bodies report `Infinity` mass (§2), which is how a dynamic body is counted. */
export const dynamicBodies = (w: WorldInternal): BodyState[] =>
  w.bodies().filter(b => Number.isFinite(b.mass))

export function expectFinite(b: BodyState): void {
  const v = [b.position.x, b.position.y, b.angle, b.velocity.x, b.velocity.y, b.angularVelocity]
  expect(v.every(Number.isFinite), `${b.id} has non-finite state: ${JSON.stringify(v)}`).toBe(true)
}

/** Every event the world dispatched, in dispatch order. */
export function recorder(w: WorldInternal) {
  const rules = new Set<string>()
  const emits = new Set<string>()
  const added: string[] = []
  const removed: string[] = []
  const sensorEnter: Array<{ a?: string; b?: string }> = []
  const contactBegin: Array<{ a?: string; b?: string; impulse?: number }> = []
  w.on('ruleFired', e => { if (e.ruleId !== undefined) rules.add(e.ruleId) })
  w.on('emit', e => { if (e.name !== undefined) emits.add(e.name) })
  w.on('bodyAdded', e => { if (e.a !== undefined) added.push(e.a) })
  w.on('bodyRemoved', e => { if (e.a !== undefined) removed.push(e.a) })
  w.on('sensorEnter', e => { sensorEnter.push({ a: e.a, b: e.b }) })
  w.on('contactBegin', e => { contactBegin.push({ a: e.a, b: e.b, impulse: e.impulse }) })
  return { rules, emits, added, removed, sensorEnter, contactBegin }
}

export const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  return s[s.length >> 1]
}

export const percentile = (xs: number[], p: number): number => {
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor(s.length * p))]
}
