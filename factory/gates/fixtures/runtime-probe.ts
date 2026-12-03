/**
 * SPEC.md §2 + §1.3 runtime probe. Run by the `api` gate with tsx, in **bare Node**:
 * if the core touches `window`, `document` or `requestAnimationFrame` at import time this
 * file throws, which is exactly the §1.3 guarantee we want enforced by execution rather
 * than by grep. Prints one `PROBE <name> <PASS|FAIL> <detail>` line per check.
 */
import { createWorld, loadScene } from '../../../src/core/index'

let failures = 0
const check = (name: string, fn: () => string | void) => {
  try {
    const d = fn()
    console.log(`PROBE ${name} PASS ${d ?? ''}`)
  } catch (e) {
    failures++
    console.log(`PROBE ${name} FAIL ${(e as Error).message}`)
  }
}
const assert = (c: unknown, msg: string) => { if (!c) throw new Error(msg) }

check('exports', () => {
  assert(typeof createWorld === 'function', 'createWorld is not a function')
  assert(typeof loadScene === 'function', 'loadScene is not a function')
})

check('world-methods', () => {
  const w = createWorld()
  const required = ['addBody', 'removeBody', 'getBody', 'bodies', 'addField', 'addJoint',
    'addRule', 'remove', 'step', 'on', 'score', 'serialize', 'stats']
  const missing = required.filter(m => typeof (w as never as Record<string, unknown>)[m] !== 'function')
  assert(missing.length === 0, 'missing World methods: ' + missing.join(', '))
  return required.length + ' methods'
})

check('defaults', () => {
  const s = createWorld().serialize()
  assert(s.version === 1, 'scene.version !== 1')
  assert(s.world?.gravity?.x === 0 && s.world?.gravity?.y === -9.81,
    'default gravity is not {0,-9.81}, got ' + JSON.stringify(s.world?.gravity))
  assert(Math.abs((s.world?.fixedTimeStep ?? 0) - 1 / 60) < 1e-15,
    'default fixedTimeStep is not 1/60, got ' + s.world?.fixedTimeStep)
  assert((s.world?.seed ?? -1) === 0, 'default seed is not 0, got ' + s.world?.seed)
})

check('static-mass-infinite', () => {
  const w = createWorld()
  const id = w.addBody({ shape: { kind: 'box', width: 1, height: 1 }, position: { x: 0, y: 0 }, static: true })
  const b = w.getBody(id)
  assert(b !== undefined, 'getBody returned undefined for a body just added')
  assert(b!.mass === Infinity, 'static mass is not Infinity, got ' + b!.mass)
  assert(b!.inertia === Infinity, 'static inertia is not Infinity, got ' + b!.inertia)
})

check('assigned-ids-and-order', () => {
  const w = createWorld()
  const a = w.addBody({ shape: { kind: 'circle', radius: 1 }, position: { x: 0, y: 5 } })
  const b = w.addBody({ shape: { kind: 'circle', radius: 1 }, position: { x: 3, y: 5 } })
  assert(typeof a === 'string' && a.length > 0, 'addBody did not return an id string')
  assert(a !== b, 'addBody assigned duplicate ids')
  const order1 = w.bodies().map(x => x.id).join(',')
  for (let i = 0; i < 5; i++) w.step()
  const order2 = w.bodies().map(x => x.id).join(',')
  assert(order1 === order2, `bodies() order is not stable: ${order1} then ${order2}`)
  return order1
})

check('unsubscribe-returns-fn', () => {
  const w = createWorld()
  const off = w.on('bodyAdded', () => {})
  assert(typeof off === 'function', 'on() did not return an unsubscribe function')
  off()
})

check('stats-shape', () => {
  const w = createWorld()
  w.step()
  const s = w.stats()
  for (const k of ['bodyCount', 'contactCount', 'steps', 'stepTimeMs']) {
    assert(typeof (s as never as Record<string, unknown>)[k] === 'number', 'stats().' + k + ' is not a number')
  }
  assert(s.steps >= 1, 'stats().steps did not advance after step(), got ' + s.steps)
})

check('gravity-sign', () => {
  // +Y up (§1.5): a free body must move DOWN under default gravity.
  const w = createWorld()
  const id = w.addBody({ shape: { kind: 'circle', radius: 0.1 }, position: { x: 0, y: 10 } })
  const y0 = w.getBody(id)!.position.y
  for (let i = 0; i < 30; i++) w.step()
  const y1 = w.getBody(id)!.position.y
  assert(y1 < y0 - 0.1, `body did not fall: y ${y0} -> ${y1} (is +Y up?)`)
  return `y ${y0.toFixed(3)} -> ${y1.toFixed(3)}`
})

check('determinism-bit-identical', () => {
  // §1.4: same scene + same number of steps => bit-identical state.
  const build = () => {
    const w = createWorld({ seed: 7 })
    w.addBody({ shape: { kind: 'box', width: 20, height: 1 }, position: { x: 0, y: -0.5 }, static: true })
    for (let i = 0; i < 6; i++) {
      w.addBody({ shape: { kind: 'circle', radius: 0.3 }, position: { x: i * 0.55 - 1.4, y: 2 + i * 0.8 }, restitution: 0.4 })
      w.addBody({ shape: { kind: 'box', width: 0.5, height: 0.5 }, position: { x: 1.2 - i * 0.5, y: 6 + i * 0.9 }, angle: i * 0.21 })
    }
    return w
  }
  const snap = (w: ReturnType<typeof createWorld>) => JSON.stringify(w.bodies().map(b =>
    [b.id, b.position.x, b.position.y, b.angle, b.velocity.x, b.velocity.y, b.angularVelocity, b.asleep]))
  const a = build(), b = build()
  for (let i = 0; i < 200; i++) { a.step(); b.step() }
  assert(snap(a) === snap(b), 'two identical worlds diverged after 200 steps')
  return '200 steps, 13 bodies identical'
})

check('serialize-roundtrip-steps-identically', () => {
  // §3: round-trip must reproduce exact state and then step identically.
  const w = createWorld({ seed: 3 })
  w.addBody({ shape: { kind: 'box', width: 10, height: 1 }, position: { x: 0, y: -0.5 }, static: true })
  for (let i = 0; i < 5; i++) {
    w.addBody({ shape: { kind: 'circle', radius: 0.25 }, position: { x: i * 0.6 - 1.2, y: 1 + i * 0.7 }, restitution: 0.5 })
  }
  for (let i = 0; i < 90; i++) w.step()
  const snap = (x: ReturnType<typeof createWorld>) => JSON.stringify(x.bodies().map(b =>
    [b.id, b.position.x, b.position.y, b.angle, b.velocity.x, b.velocity.y, b.angularVelocity, b.asleep, b.mass]))
  const w2 = loadScene(JSON.parse(JSON.stringify(w.serialize())))
  assert(snap(w) === snap(w2), 'state differs immediately after serialize/loadScene round-trip')
  assert(w.score() === w2.score(), 'score not preserved across round-trip')
  for (let i = 0; i < 120; i++) { w.step(); w2.step() }
  assert(snap(w) === snap(w2), 'round-tripped world diverged after a further 120 steps')
  return 'exact at t0 and after 120 further steps'
})

check('no-nan-after-long-run', () => {
  const w = createWorld()
  w.addBody({ shape: { kind: 'box', width: 30, height: 1 }, position: { x: 0, y: -0.5 }, static: true })
  for (let i = 0; i < 20; i++) {
    w.addBody({ shape: { kind: 'box', width: 0.4, height: 0.4 }, position: { x: (i % 5) * 0.45 - 1, y: 1 + Math.floor(i / 5) * 0.5 } })
  }
  for (let i = 0; i < 600; i++) w.step()
  for (const b of w.bodies()) {
    const vals = [b.position.x, b.position.y, b.angle, b.velocity.x, b.velocity.y, b.angularVelocity]
    assert(vals.every(Number.isFinite), `non-finite state on body ${b.id}: ${JSON.stringify(vals)}`)
  }
  return '21 bodies finite after 600 steps'
})

console.log(`PROBE_TOTAL ${failures === 0 ? 'PASS' : 'FAIL'} ${failures} failing`)
process.exit(failures === 0 ? 0 : 1)
