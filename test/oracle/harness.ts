/**
 * Shared scaffolding for the physics oracle.
 *
 * Everything here goes through the **§2 surface only** — `createWorld`, `loadScene` and the
 * `World` methods. The oracle's value is that it tests what the engine promises rather than how
 * it is built, so it must keep passing when `solver-surgeon` retunes a constant or `physics-dev`
 * reorganises a module. Reaching into `src/core/**` internals from here would turn a physics
 * oracle into a second unit-test suite with a worse name.
 *
 * Two tuning objects *are* imported by the files that need them (`SOLVER.linearSlop`, `SLEEP.*`).
 * That is deliberate and it is not an internals import in the sense above: those numbers are the
 * engine's own declared tolerances, and a bound written as `0.4 * SOLVER.linearSlop` keeps
 * meaning the same thing after a retune where a hardcoded `0.002` would quietly become either
 * slack or impossible.
 */
import { expect } from 'vitest'
import { createWorld, loadScene } from '../../src/core/index'
import type { BodyDesc, BodyState, EventName, SimEvent, Vec2, World, WorldOptions }
  from '../../src/core/index'
import type { Scene } from '../../src/core/index'

export const H = 1 / 60
export const G = 9.81

export { createWorld, loadScene }
export type { BodyDesc, BodyState, EventName, SimEvent, Vec2, World, WorldOptions, Scene }

export const ALL_EVENTS: EventName[] = [
  'contactBegin', 'contactEnd', 'sensorEnter', 'sensorExit',
  'ruleFired', 'bodyAdded', 'bodyRemoved', 'emit',
]

export const steps = (w: World, n: number): void => { for (let i = 0; i < n; i++) w.step() }

export const box = (id: string, x: number, y: number, w = 1, h = 1,
                    extra: Partial<BodyDesc> = {}): BodyDesc =>
  ({ shape: { kind: 'box', width: w, height: h }, position: { x, y }, id, ...extra })

export const circle = (id: string, x: number, y: number, r = 0.5,
                       extra: Partial<BodyDesc> = {}): BodyDesc =>
  ({ shape: { kind: 'circle', radius: r }, position: { x, y }, id, ...extra })

/**
 * Static ground. `restitution: 0` is on the *ground*, not only on what lands on it:
 * restitution combines as `max(ea, eb)`, so a default-0.2 floor makes a "dead" drop bounce
 * (`factory/state/TRAPS.md`, T012).
 */
export const ground = (extra: Partial<BodyDesc> = {}): BodyDesc =>
  box('ground', 0, -0.5, 40, 1, { static: true, restitution: 0, friction: 0.5, ...extra })

/** Every event the world dispatched, in dispatch order. */
export function log(w: World): SimEvent[] {
  const all: SimEvent[] = []
  for (const type of ALL_EVENTS) w.on(type, (e) => { all.push(e) })
  return all
}

// ---------------------------------------------------------------------------------------------
// Raw-double state comparison
// ---------------------------------------------------------------------------------------------

/** One body's §2 state as a flat list of `(field, value)` pairs, in a fixed order. */
const fields = (b: BodyState): [string, unknown][] => [
  ['id', b.id],
  ['position.x', b.position.x], ['position.y', b.position.y],
  ['angle', b.angle],
  ['velocity.x', b.velocity.x], ['velocity.y', b.velocity.y],
  ['angularVelocity', b.angularVelocity],
  ['mass', b.mass], ['inertia', b.inertia],
  ['asleep', b.asleep],
  ['tags', b.tags.join(' ')],
]

/** `-0` and `NaN` printed so a failure message says which one it was. */
const show = (v: unknown): string =>
  Object.is(v, -0) ? '-0' : typeof v === 'number' && Number.isNaN(v) ? 'NaN' : String(v)

/**
 * Every field of every body in which two worlds differ, compared with `Object.is` on the raw
 * doubles.
 *
 * `Object.is` rather than `toBeCloseTo` because §1.4 says *bit-identical*, and rather than
 * `toEqual` because `toEqual` on two numbers is `===`, which cannot see `+0` against `-0`.
 * Axis-aligned normals and clamped-at-zero impulses both produce `-0` in this engine
 * (`factory/state/TRAPS.md`), and `-0` does not survive a JSON round-trip — so a `-0` reaching
 * §2 state is a real §3 defect that only `Object.is` reports. It also catches `NaN`, which `===`
 * calls unequal to itself and which is this engine's most likely death (`Infinity * 0`).
 */
export function exactDiff(a: World, b: World): string[] {
  const ba = a.bodies(), bb = b.bodies()
  const out: string[] = []
  if (ba.length !== bb.length) {
    out.push(`bodies().length ${ba.length} !== ${bb.length}`)
    return out
  }
  for (let i = 0; i < ba.length; i++) {
    const fa = fields(ba[i]), fb = fields(bb[i])
    for (let k = 0; k < fa.length; k++) {
      if (!Object.is(fa[k][1], fb[k][1])) {
        out.push(`body[${i}] ${fa[k][0]}: ${show(fa[k][1])} !== ${show(fb[k][1])}`)
      }
    }
  }
  return out
}

/** Asserts two worlds are in bit-identical §2 state, naming the first few differing fields. */
export function expectExact(a: World, b: World, what: string): void {
  const d = exactDiff(a, b)
  expect(d.slice(0, 8), `${what}: ${d.length} field(s) differ`).toEqual([])
}

/** The §2 progress counters, which `exactDiff` does not cover. */
export function expectSameProgress(a: World, b: World, what: string): void {
  expect(a.score(), `${what}: score`).toBe(b.score())
  expect(a.stats().steps, `${what}: stats().steps`).toBe(b.stats().steps)
  expect(a.stats().bodyCount, `${what}: stats().bodyCount`).toBe(b.stats().bodyCount)
}

// ---------------------------------------------------------------------------------------------
// Geometry read back through §2
// ---------------------------------------------------------------------------------------------

/**
 * Deepest overlap, in metres, in a column of unit boxes resting on ground whose top face is
 * `y = 0`. Derived from `bodies()` alone: box `k` should sit exactly one height above box
 * `k - 1`, so any shortfall in that spacing is penetration.
 *
 * Measured this way rather than from the manifolds because the manifolds are not on the §2
 * surface, and because what §4 forbids is *visible* sinking — a statement about where the boxes
 * are drawn, not about what the narrowphase reported.
 */
export function stackOverlap(w: World, ids: string[], height = 1): number {
  let worst = 0
  let prev = 0                          // the ground's top face
  for (const id of ids) {
    const b = w.getBody(id)
    if (b === undefined) continue
    const bottom = b.position.y - height / 2
    if (prev - bottom > worst) worst = prev - bottom
    prev = b.position.y + height / 2
  }
  return worst
}

/** Speed of a body's centre of mass. */
export const speedOf = (b: BodyState): number => Math.hypot(b.velocity.x, b.velocity.y)

/**
 * Velocity of the material point of a disc currently against a surface whose outward normal is
 * `(nx, ny)` — `v + omega x r` with `r` one radius along `-n`. Zero means rolling without
 * slipping; `|v|` means sliding.
 */
export function contactPointSpeed(b: BodyState, nx: number, ny: number, radius: number): number {
  const rx = -nx * radius, ry = -ny * radius
  return Math.hypot(b.velocity.x - b.angularVelocity * ry, b.velocity.y + b.angularVelocity * rx)
}

/** A JSON round-trip, which is what the app's save/load really does. */
export const viaJson = (s: Scene): Scene => JSON.parse(JSON.stringify(s)) as Scene

/**
 * The oracle's standard mixed world: a walled pen, eight circles and eight boxes poured in at
 * staggered heights, and one off-centre convex polygon.
 *
 * Deliberately heterogeneous. Determinism, the §3 round-trip and the sleep invariant all have
 * the property that a *single* shape kind can hide the bug — an off-centre polygon is the only
 * body whose origin and centre of mass differ (`factory/state/TRAPS.md`), rotated boxes are the
 * only ones that exercise polygon/polygon SAT's reference-face choice, and a pile that comes to
 * rest is the only way to reach a sleep transition. Over 900 sub-steps every body in it lands,
 * collides, rests and sleeps.
 */
export function busyWorld(seed = 5): World {
  const w = createWorld({ seed })
  w.addBody(ground())
  w.addBody(box('wallL', -8, 3, 1, 6, { static: true, restitution: 0, friction: 0.5 }))
  w.addBody(box('wallR', 8, 3, 1, 6, { static: true, restitution: 0, friction: 0.5 }))
  for (let k = 0; k < 8; k++) {
    w.addBody(circle(`c${k}`, -3 + k * 0.8, 1 + k * 0.9, 0.3,
      { restitution: 0.3, friction: 0.4, tags: ['ball'] }))
    w.addBody(box(`b${k}`, 3 - k * 0.7, 1.5 + k * 1.1, 0.6, 0.6,
      { angle: k * 0.3, restitution: 0.1, friction: 0.4, tags: ['crate'] }))
  }
  w.addBody({
    shape: { kind: 'polygon', points: [
      { x: -0.4, y: -0.3 }, { x: 0.5, y: -0.2 }, { x: 0.3, y: 0.4 }, { x: -0.3, y: 0.35 },
    ] },
    position: { x: 0, y: 12 }, id: 'poly', restitution: 0.2, friction: 0.4,
  })
  return w
}
