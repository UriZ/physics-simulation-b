/**
 * The world's half of `RuleContext` (`factory/contracts/rules.md`). The evaluator owns no state
 * but the rule store and reaches the world only through this object, which is what keeps
 * `src/core/rules/` free of any import of `src/core/world/`.
 *
 * `destroy` and `spawn` only **queue** here, exactly as the evaluator's documentation requires:
 * both mutate the body store, and `removeBodyAt` invalidates every index the contact list, the
 * islands, the joints and the warm-start cache are holding — including `TriggerPair.a`/`b` of
 * every event the evaluation loop has not visited yet. The queue is applied at one defined point
 * per sub-step (`world.md` step 16).
 */
import type { SimEvent } from '../types'
import { applyImpulseAt } from '../bodies/integrate'
import { recomputeMass, resolveMaterial } from '../bodies/material'
import type { RuleContext } from '../rules/evaluate'
import type { WorldState } from './state'
import { pushDiagnostic, wake } from './state'
import { originAt } from './mutate'

export function createRuleContext(st: WorldState): RuleContext {
  const s = st.s
  return {
    tagsOf: (i) => s.tags[i],
    idOf: (i) => s.id[i],
    originOf: (i) => originAt(st, i),

    queueDestroy: (i) => {
      // Idempotent: one body destroyed twice in a sub-step is one removal, and a second entry
      // would be a stale index by the time the first removal had shifted the store.
      if (!st.destroyQueue.includes(i)) st.destroyQueue.push(i)
    },
    queueSpawn: (desc, x, y) => {
      st.spawnQueue.push({ desc, x, y })
    },

    applyImpulse: (i, ix, iy) => {
      wake(st, i)                                        // D007: a §2 mutation aimed at a body
      // At the centre of mass, so a rule impulse induces no spin (`rules.md`).
      applyImpulseAt(s, i, ix, iy, s.cx[i], s.cy[i])
    },

    setMaterial: (i, material) => {
      wake(st, i)
      // The body's own overrides still win per field: `resolveMaterial` is first *valid* match,
      // so a body with `friction: 0.9` keeps it and takes only the rest from the material.
      const desc = { ...s.desc[i], material }
      const mat = resolveMaterial(desc, st.materials)
      if (mat.missing !== null) {
        // An unknown name leaves the body's properties unchanged (`rules.md`).
        pushDiagnostic(st, `rule setMaterial: unknown material "${mat.missing}"`)
        return
      }
      s.desc[i] = desc
      s.density[i] = mat.density
      s.restitution[i] = mat.restitution
      s.friction[i] = mat.friction
      try {
        // Density changed, so mass and inertia changed. Every density reaching `recomputeMass`
        // comes from `resolveMaterial`, which never yields a non-positive or non-finite one — so
        // the only way to its `RangeError` is an overflow from a huge density on a huge area.
        recomputeMass(s, i)
      } catch (err) {
        pushDiagnostic(st, `rule setMaterial on "${s.id[i]}": ${err instanceof Error ? err.message : String(err)}`)
      }
    },

    addScore: (amount) => { st.score += amount },
    emit: (name) => { st.bus.queue({ type: 'emit', name }) },

    fired: (ruleId, a, b) => {
      // `ruleFired` is queued before the rule's actions run, so an `emit` or a `bodyAdded` caused
      // by a rule always follows the `ruleFired` that explains it.
      const e: SimEvent = { type: 'ruleFired', ruleId }
      if (a >= 0) e.a = s.id[a]
      if (b >= 0) e.b = s.id[b]
      st.bus.queue(e)
    },
  }
}
