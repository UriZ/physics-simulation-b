/**
 * The §2 façade. Every method here is thin: validation lives in `validate.ts`, mutation in
 * `mutate.ts`, the sub-step in `pipeline.ts`, §3 in `serialize.ts` and `scene.ts`. What this file
 * owns is the `step(dt)` accumulator (ADR-003), `stats()` (ADR-012) and the guarantee that
 * nothing escapes a §2 method (§7.3).
 */
import type {
  BodyDesc, BodyState, EventName, FieldDesc, JointDesc, RuleDesc, SimEvent, World, WorldOptions,
  WorldStats,
} from '../types'
import { indexOf } from '../bodies/store'
import { readBodyState } from '../bodies/state'
import type { Scene } from './scene-types'
import type { WorldState } from './state'
import { createWorldState, pushDiagnostic, readDiagnostics } from './state'
import type { BodyEdit } from './mutate'
import { addBody, addField, addJoint, addRule, editBody, removeBody, removeHandle } from './mutate'
import type { ContactView } from './inspect'
import { readContacts } from './inspect'
import { createRuleContext } from './rule-context'
import { subStep } from './pipeline'
import { serializeWorld } from './serialize'
import { mergeOptions, populate } from './scene'
import { WORLD } from './tuning'

/**
 * The §2 `World` plus the extensions the app and the oracle need and §2 has no room for. Both are
 * additions, not changes: `createWorld`/`loadScene` are still typed as returning `World`.
 *
 *  - `diagnostics()` is the only channel for an unresolved material, a duplicate id, dropped time
 *    or a throwing listener, because §7.3 forbids console output.
 *  - `editBody()` is what the §5 inspector edits through. §2 has no body setter at all, so
 *    without it the app would write the store directly and would own the D007 wake itself.
 *  - `contacts()` is what the §5 debug overlay draws contact points and normals from. §2 exposes
 *    only `stats().contactCount` and carries `point`/`normal` on `contactBegin` alone, so without
 *    it an overlay can show each pair's *first-touch* point and nothing more. See `inspect.ts`
 *    for the conventions and for why a sleeping island reports none.
 */
export interface WorldInternal extends World {
  diagnostics(): string[]
  editBody(id: string, edit: BodyEdit): boolean
  contacts(): ContactView[]
}

export function createWorldImpl(options?: WorldOptions): WorldInternal {
  return makeWorld(createWorldState(options))
}

/**
 * `loadScene`. The options are merged *before* the world exists, because gravity, the timestep
 * and the seed are constructor inputs: an explicit option wins, then the scene's `world` block,
 * then the §2 defaults.
 */
export function loadSceneImpl(scene: Scene, options?: WorldOptions): WorldInternal {
  const st = createWorldState(mergeOptions(scene, options))
  populate(st, scene)
  return makeWorld(st)
}

function makeWorld(st: WorldState): WorldInternal {
  const ctx = createRuleContext(st)

  /**
   * One fixed sub-step, with the §7.3 guarantee around it. A throw from inside the pipeline is a
   * defect somewhere in the core rather than bad input — every input path is validated — so it is
   * recorded in full and the rest of *this* `step()` call is abandoned, which stops a broken
   * world from re-entering the same failure eight times a frame. It is deliberately not
   * swallowed quietly: `diagnostics()` carries the message, and the `browser` gate's
   * zero-`console.error` requirement is still met.
   */
  const runSubStep = (): boolean => {
    try {
      subStep(st, ctx)
      return true
    } catch (err) {
      pushDiagnostic(st, `sub-step ${st.steps} failed: ${err instanceof Error ? err.message : String(err)}`)
      return false
    }
  }

  const world: WorldInternal = {
    addBody: (desc: BodyDesc): string => addBody(st, desc),
    removeBody: (id: string): void => removeBody(st, id),

    getBody: (id: string): BodyState | undefined => {
      const i = indexOf(st.s, id)
      return i < 0 ? undefined : readBodyState(st.s, i)
    },

    /** Body-store index order, which is creation order, which is `serialize()` order. */
    bodies: (): BodyState[] => {
      const out: BodyState[] = []
      for (let i = 0; i < st.s.count; i++) out.push(readBodyState(st.s, i))
      return out
    },

    addField: (desc: FieldDesc): string => addField(st, desc),
    addJoint: (desc: JointDesc): string => addJoint(st, desc),
    addRule: (desc: RuleDesc): string => addRule(st, desc),
    remove: (handleId: string): void => removeHandle(st, handleId),

    /**
     * `step()` with no argument runs **exactly one** sub-step and does not touch the accumulator:
     * that is the path every test, oracle and `stepOnce()` call takes, and it is what makes
     * "the same scene plus the same number of `step()` calls" bit-identical (§1.4).
     *
     * `step(dt)` accumulates and runs whole sub-steps (ADR-003) — the simulation never sees a
     * variable `dt`. A non-finite or non-positive `dt` runs zero sub-steps and leaves the
     * accumulator alone.
     *
     * **A call that ran no sub-step leaves `stepTimeMs` alone too** — see the comment at the
     * assignment below.
     */
    step: (dt?: number): void => {
      if (st.stepping) {
        // Re-entrant from inside an event callback. Running it would interleave two sub-steps
        // over one body store, and the inner one would be solving a half-solved world.
        pushDiagnostic(st, 'step() called from inside an event callback; ignored')
        return
      }
      st.stepping = true
      const t0 = st.clock()
      let ran = 0
      try {
        if (dt === undefined) {
          runSubStep()
          ran = 1
        } else if (typeof dt === 'number' && Number.isFinite(dt) && dt > 0) {
          st.accumulator += dt
          const wanted = Math.floor(st.accumulator / st.h)
          const n = wanted > WORLD.maxSubSteps ? WORLD.maxSubSteps : wanted
          // The remainder is taken against `wanted`, not `n`: the excess is *dropped*, so a
          // stalled tab cannot produce a four-second catch-up spike. `Math.max(0, …)` guards the
          // float case where `wanted * h` lands a few ULP above the accumulator it came from —
          // a negative accumulator would then fail its own validation on reload.
          st.accumulator = Math.max(0, st.accumulator - wanted * st.h)
          if (wanted > n) {
            pushDiagnostic(st, `step(${dt}) wanted ${wanted} sub-steps; ran ${n} and dropped ` +
                               `${(wanted - n) * st.h}s (cap ${WORLD.maxSubSteps})`)
          }
          for (let i = 0; i < n; i++) { ran++; if (!runSubStep()) break }
        }
      } finally {
        st.stepping = false
      }
      // ADR-012: the core never reads a clock. With no `options.clock` injected this is exactly
      // `0`, which is the correct documented value and not a stub.
      //
      // §2 calls `stepTimeMs` "duration of the most recent step", so a `step(dt)` whose
      // accumulator did not reach a whole sub-step has nothing to report and must leave the
      // previous measurement standing (D037). Writing it unconditionally overwrote a real
      // measurement with the cost of doing nothing, which at a 60 Hz rAF against `h = 1/60` is
      // ~20% of frames by construction and rendered `step ms 0.00` in the §5 overlay.
      if (ran > 0) st.stepTimeMs = st.clock() - t0
    },

    on: (event: EventName, cb: (e: SimEvent) => void): (() => void) => {
      if (typeof cb !== 'function') {
        pushDiagnostic(st, `on("${String(event)}") was given a non-function callback; ignored`)
        return () => {}
      }
      return st.bus.on(event, cb)
    },

    score: (): number => st.score,
    serialize: (): Scene => serializeWorld(st),

    stats: (): WorldStats => ({
      bodyCount: st.s.count,
      contactCount: st.liveContacts,
      steps: st.steps,
      stepTimeMs: st.stepTimeMs,
    }),

    diagnostics: (): string[] => readDiagnostics(st),
    editBody: (id: string, edit: BodyEdit): boolean => editBody(st, id, edit),
    contacts: (): ContactView[] => readContacts(st),
  }
  return world
}
