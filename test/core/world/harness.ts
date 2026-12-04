/**
 * Shared scaffolding for the world tests. Everything here goes through the §2 surface (plus the
 * two sanctioned extras, `diagnostics()` and `editBody()`), because the whole point of this task
 * is the surface: a test that reached into `WorldState` would stop measuring the thing the
 * runtime probe and the oracle measure.
 */
import { expect, vi } from 'vitest'
import type { BodyDesc, EventName, SimEvent, Vec2, WorldOptions } from '../../../src/core/types'
import type { WorldInternal } from '../../../src/core/index'
import { createWorldImpl, loadSceneImpl } from '../../../src/core/index'
import type { Scene } from '../../../src/core/index'

export const H = 1 / 60

export const ALL_EVENTS: EventName[] = [
  'contactBegin', 'contactEnd', 'sensorEnter', 'sensorExit',
  'ruleFired', 'bodyAdded', 'bodyRemoved', 'emit',
]

export const world = (options?: WorldOptions): WorldInternal => createWorldImpl(options)
export const fromScene = (scene: Scene, options?: WorldOptions): WorldInternal =>
  loadSceneImpl(scene, options)

export const box = (id: string, x: number, y: number, w = 1, h = 1,
                    extra: Partial<BodyDesc> = {}): BodyDesc =>
  ({ shape: { kind: 'box', width: w, height: h }, position: { x, y }, id, ...extra })

export const circle = (id: string, x: number, y: number, r = 0.5,
                       extra: Partial<BodyDesc> = {}): BodyDesc =>
  ({ shape: { kind: 'circle', radius: r }, position: { x, y }, id, ...extra })

export const ground = (id = 'ground', extra: Partial<BodyDesc> = {}): BodyDesc =>
  box(id, 0, -0.5, 40, 1, { static: true, ...extra })

/** Every event the world dispatched, in dispatch order. */
export interface EventLog {
  all: SimEvent[]
  of(type: EventName): SimEvent[]
  types(): EventName[]
  clear(): void
}

export function log(w: WorldInternal): EventLog {
  const all: SimEvent[] = []
  for (const type of ALL_EVENTS) w.on(type, (e) => { all.push(e) })
  return {
    all,
    of: (type) => all.filter(e => e.type === type),
    types: () => all.map(e => e.type),
    clear: () => { all.length = 0 },
  }
}

export const steps = (w: WorldInternal, n: number): void => {
  for (let i = 0; i < n; i++) w.step()
}

/**
 * Runs `fn` with the four console methods spied, then asserts none of them was called. §7.3
 * records every `console.error` during normal operation, and loading a hand-edited scene is
 * normal operation — so "no throw" is only half of the requirement.
 */
export function withSilentConsole<T>(fn: () => T): T {
  const spies = [
    vi.spyOn(console, 'error').mockImplementation(() => {}),
    vi.spyOn(console, 'warn').mockImplementation(() => {}),
    vi.spyOn(console, 'log').mockImplementation(() => {}),
    vi.spyOn(console, 'info').mockImplementation(() => {}),
  ]
  try {
    const out = fn()
    for (const spy of spies) expect(spy).not.toHaveBeenCalled()
    return out
  } finally {
    for (const spy of spies) spy.mockRestore()
  }
}

/** The §2 state of every body, as a comparable string: the snapshot the probe compares. */
export const snapshot = (w: WorldInternal): string => JSON.stringify(w.bodies().map(b =>
  [b.id, b.position.x, b.position.y, b.angle, b.velocity.x, b.velocity.y, b.angularVelocity,
    b.asleep, b.mass, b.inertia, b.tags]))

/** A JSON round-trip of a serialised scene, which is what the app's save/load really does. */
export const viaJson = (scene: Scene): Scene => JSON.parse(JSON.stringify(scene)) as Scene

export const at = (x: number, y: number): Vec2 => ({ x, y })
