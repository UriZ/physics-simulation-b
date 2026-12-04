/**
 * A minimal world, standing in for the real one (`factory/contracts/world.md`), so that every
 * rule action can be asserted through an effect visible from *outside* the rules module:
 * `bodies()`, the event log, `score()`, `diagnostics()`.
 *
 * It is deliberately a real `BodyStore` with the real `resolveMaterial`/`recomputeMass`/
 * `wakeBody`, not a spy object. A mock would happily accept a `setMaterial` that writes a
 * density the store would reject, which is the exact bug `factory/state/TRAPS.md` warns about.
 *
 * The parts that mirror world semantics rather than rules semantics — id allocation (ADR-008),
 * the destroy/spawn queue and its flush point, waking on a §2 mutation (ADR-006) — are kept as
 * small as they can be while still being *correct*, because the tests measure the rules module
 * through them.
 */
import type { BodyDesc, MaterialTable, Vec2 } from '../../../src/core/types'
import type { BodyStore } from '../../../src/core/bodies/store'
import { BodyFlag, createBodyStore, indexOf, pushBody, removeBodyAt } from '../../../src/core/bodies/store'
import { originOf, readBodyState } from '../../../src/core/bodies/state'
import { recomputeMass, resolveMaterial } from '../../../src/core/bodies/material'
import { wakeBody } from '../../../src/core/islands/sleep'
import type { RuleContext, TriggerPair } from '../../../src/core/rules/evaluate'
import type { RuleStore } from '../../../src/core/rules/store'
import { createRuleStore, pushRule } from '../../../src/core/rules/store'
import type { RuleDesc } from '../../../src/core/types'

export const H = 1 / 60

/** The subset of §2 `SimEvent` these tests need, in dispatch order. */
export interface LoggedEvent {
  type: 'ruleFired' | 'bodyAdded' | 'bodyRemoved' | 'emit'
  a?: string
  b?: string
  name?: string
  ruleId?: string
}

export interface MiniWorld {
  s: BodyStore
  rs: RuleStore
  ctx: RuleContext
  events: LoggedEvent[]
  diagnostics: string[]
  addBody(desc: BodyDesc): number
  addRule(desc: RuleDesc): string
  /** The world's one queue-application point per sub-step. */
  flush(): void
  score(): number
  bodies(): ReturnType<typeof readBodyState>[]
  byId(id: string): ReturnType<typeof readBodyState> | undefined
}

export function miniWorld(materials?: MaterialTable): MiniWorld {
  const s = createBodyStore(4)
  const rs = createRuleStore()
  const events: LoggedEvent[] = []
  const diagnostics: string[] = []
  const destroyQueue: number[] = []
  const spawnQueue: { desc: BodyDesc; x: number; y: number }[] = []
  let score = 0
  let uid = 0
  let bodySeq = 0
  let ruleSeq = 0

  /** ADR-008: the desc's id when free, otherwise a de-duplicating suffix. */
  const allocId = (want: string | undefined): string => {
    const base = want ?? `b${bodySeq++}`
    if (indexOf(s, base) < 0) return base
    let n = 1
    while (indexOf(s, `${base}-${n}`) >= 0) n++
    return `${base}-${n}`
  }

  const addBody = (desc: BodyDesc): number => {
    const mat = resolveMaterial(desc, materials)
    if (mat.missing !== null) diagnostics.push(`unknown material "${mat.missing}"`)
    const id = allocId(desc.id)
    const i = pushBody(s, desc, id, uid++, mat)
    events.push({ type: 'bodyAdded', a: id })
    return i
  }

  const ctx: RuleContext = {
    tagsOf: (i) => s.tags[i],
    idOf: (i) => s.id[i],
    originOf: (i) => originOf(s, i),
    queueDestroy: (i) => {
      // Idempotent: the same body destroyed twice in one sub-step is one removal.
      if (!destroyQueue.includes(i)) destroyQueue.push(i)
    },
    queueSpawn: (desc, x, y) => { spawnQueue.push({ desc, x, y }) },
    applyImpulse: (i, ix, iy) => {
      wakeBody(s, i)                       // ADR-006: every §2 mutation aimed at a body wakes it
      s.vx[i] += ix * s.invMass[i]
      s.vy[i] += iy * s.invMass[i]
    },
    setMaterial: (i, material) => {
      wakeBody(s, i)
      // The body's own overrides still win per field (`resolveMaterial` is first valid match).
      const mat = resolveMaterial({ ...s.desc[i], material }, materials)
      if (mat.missing !== null) {
        diagnostics.push(`unknown material "${mat.missing}"`)
        return                             // an unknown name leaves the body untouched
      }
      s.density[i] = mat.density
      s.restitution[i] = mat.restitution
      s.friction[i] = mat.friction
      recomputeMass(s, i)                  // density changed, so mass and inertia changed
    },
    addScore: (amount) => { score += amount },
    emit: (name) => { events.push({ type: 'emit', name }) },
    fired: (ruleId, a, b) => {
      events.push({
        type: 'ruleFired',
        ruleId,
        a: a >= 0 ? s.id[a] : undefined,
        b: b >= 0 ? s.id[b] : undefined,
      })
    },
  }

  return {
    s,
    rs,
    ctx,
    events,
    diagnostics,
    addBody,
    addRule(desc: RuleDesc): string {
      const id = desc.id !== undefined && desc.id !== '' ? desc.id : `r${ruleSeq}`
      ruleSeq++
      pushRule(rs, desc, id)
      return id
    },
    flush(): void {
      // Descending, so that the index shift from one removal cannot disturb a pending one.
      destroyQueue.sort((x, y) => y - x)
      for (const i of destroyQueue) {
        const id = s.id[i]
        removeBodyAt(s, i)
        events.push({ type: 'bodyRemoved', a: id })
      }
      destroyQueue.length = 0
      for (const sp of spawnQueue) addBody({ ...sp.desc, position: { x: sp.x, y: sp.y } })
      spawnQueue.length = 0
    },
    score: () => score,
    bodies: () => {
      const out = []
      for (let i = 0; i < s.count; i++) out.push(readBodyState(s, i))
      return out
    },
    byId(id: string) {
      const i = indexOf(s, id)
      return i < 0 ? undefined : readBodyState(s, i)
    },
  }
}

/** A unit box of the given tags at the given place. */
export function boxDesc(id: string, pos: Vec2, tags: string[], extra?: Partial<BodyDesc>): BodyDesc {
  return {
    shape: { kind: 'box', width: 1, height: 1 },
    position: pos,
    id,
    tags,
    ...extra,
  }
}

/** One begin-contact event between two body indices. */
export function pair(a: number, b: number, px = 0, py = 0, sensor = false): TriggerPair {
  return { a, b, px, py, sensor }
}

/** Puts a body to sleep the way `updateSleep` does: flag set, velocities exactly zero. */
export function sleep(s: BodyStore, i: number): void {
  s.flags[i] |= BodyFlag.Asleep
  s.vx[i] = 0
  s.vy[i] = 0
  s.w[i] = 0
}
