/**
 * The rule evaluator: SPEC §4's "main interactions between objects surface".
 *
 * Two structural decisions make this module small and testable:
 *
 * 1. **It owns no state but the rule store.** Everything it does to the world goes through
 *    `RuleContext`, which the world implements (`factory/contracts/world.md`). That is what keeps
 *    the DAG acyclic — `src/core/rules/` must never import `src/core/world/`.
 * 2. **`destroy` and `spawn` only queue.** Both mutate the body store, and `removeBodyAt`
 *    invalidates every index the contact list, the islands, the joints and the warm-start cache
 *    are holding. Mutating mid-iteration would invalidate `TriggerPair.a`/`b` of every event this
 *    loop has not visited yet. The world applies the queue at one defined point per sub-step.
 *
 * Evaluation order is contract, not taste (ADR-004): rule-store index (outer), triggering event
 * in contact-array order (inner), actions in `then` order. Within one firing, `ruleFired` is
 * reported *before* the rule's actions run, so an `emit` or a `bodyAdded` caused by a rule always
 * follows the `ruleFired` that explains it in the event queue.
 *
 * Nothing here reads a clock, the step count or `stats()`. The only time source is the `h` passed
 * to `evaluateIntervalRules`.
 */
import type { BodyDesc, RuleAction, RuleDesc, Vec2 } from '../types'
import type { RuleStore } from './store'

/**
 * What the evaluator may do to the world. Implemented by the world (factory/contracts/world.md);
 * declared here so this module does not depend on the world and the DAG stays acyclic.
 */
export interface RuleContext {
  tagsOf(bodyIndex: number): string[]
  idOf(bodyIndex: number): string
  /** The body's §2 origin — `spawn.at: 'a' | 'b'` places the new body there. */
  originOf(bodyIndex: number): Vec2
  queueDestroy(bodyIndex: number): void
  queueSpawn(desc: BodyDesc, x: number, y: number): void
  applyImpulse(bodyIndex: number, ix: number, iy: number): void   // wakes the body
  setMaterial(bodyIndex: number, material: string): void          // wakes the body
  addScore(amount: number): void
  emit(name: string): void
  fired(ruleId: string, a: number, b: number): void               // -> a 'ruleFired' event
}

/** Contact-triggered rules. `events` are this sub-step's begin-contacts in contact order. */
export interface TriggerPair { a: number; b: number; px: number; py: number; sensor: boolean }

/**
 * Exact string equality, no wildcards and no case folding. It exists so that the one place tag
 * semantics could drift is the one place it lives.
 *
 * Both arguments are guarded because a `RuleDesc` is untrusted authored JSON: a `when.a` of
 * `null` must make a rule inert, not throw inside `step()`.
 */
export function matchesTags(tags: string[], want: string): boolean {
  if (typeof want !== 'string' || !Array.isArray(tags)) return false
  for (let i = 0; i < tags.length; i++) if (tags[i] === want) return true
  return false
}

/** A finite number, or the fallback. Rule descs are untrusted and must never throw (§7.3). */
const num = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback

/**
 * Applies one rule's actions in `then` order.
 *
 * `ia`/`ib` are the body indices bound to the rule's `when.a`/`when.b` **roles**, which is not
 * the manifold's A/B: a rule `(ta, tb)` also fires when A carries `tb`, and then `target: 'a'`
 * must still mean the body carrying `ta`. For an interval rule both are `-1` and every action
 * that needs a target is skipped — `score` and `emit` still run, which is what makes a bare
 * `{ event: 'interval' }` scoring rule useful.
 *
 * Every action runs even if an earlier one queued the destruction of its target, because
 * `destroy` is queued: the index is still valid for the rest of this sub-step.
 */
function applyActions(then: RuleAction[], ctx: RuleContext, ia: number, ib: number,
                      px: number, py: number, hasContact: boolean): void {
  if (!Array.isArray(then)) return
  for (let n = 0; n < then.length; n++) {
    const action = then[n]
    if (action === null || typeof action !== 'object') continue
    // `target` is read per action rather than hoisted: `spawn`/`score`/`emit` do not have one.
    switch (action.do) {
      case 'destroy': {
        const t = action.target === 'b' ? ib : ia
        if (t >= 0) ctx.queueDestroy(t)
        break
      }
      case 'spawn': {
        const desc = action.body
        if (desc === null || typeof desc !== 'object') break
        let x = num(desc.position?.x, 0)
        let y = num(desc.position?.y, 0)
        if (action.at === 'contact') {
          // An interval rule has no contact point, so `'contact'` degrades to the desc's own
          // position rather than spawning everything at the origin.
          if (hasContact) { x = px; y = py }
        } else if (action.at === 'a' || action.at === 'b') {
          const t = action.at === 'b' ? ib : ia
          if (t >= 0) {
            const o = ctx.originOf(t)
            x = num(o.x, x)
            y = num(o.y, y)
          }
        }
        ctx.queueSpawn(desc, x, y)
        break
      }
      case 'applyImpulse': {
        const t = action.target === 'b' ? ib : ia
        if (t < 0) break
        const imp = action.impulse
        if (imp === null || typeof imp !== 'object') break
        ctx.applyImpulse(t, num(imp.x, 0), num(imp.y, 0))
        break
      }
      case 'setMaterial': {
        const t = action.target === 'b' ? ib : ia
        if (t < 0 || typeof action.material !== 'string') break
        ctx.setMaterial(t, action.material)
        break
      }
      case 'score': {
        const amount = num(action.amount, 0)
        if (amount !== 0) ctx.addScore(amount)
        break
      }
      case 'emit': {
        if (typeof action.name === 'string') ctx.emit(action.name)
        break
      }
      default:
        // An unknown `do` is ignored, not an error: a scene written against a later version of
        // the action set must still run the actions this version understands.
        break
    }
  }
}

/**
 * Binds a contact/sensor rule's `(when.a, when.b)` tags to the event's two bodies.
 *
 * Returns the body index for role `a`, or `-1` for no match. Role `b` is then the other
 * endpoint. Orientation A-then-B is tried first, so a rule whose two tags are both carried by
 * both bodies binds `a` to the manifold's A and fires exactly once, never twice.
 */
function bindRoles(ctx: RuleContext, ev: TriggerPair, wantA: string, wantB: string): number {
  // Self-contact cannot satisfy a two-body rule, and a body carrying both tags would otherwise
  // match itself.
  if (ev.a === ev.b) return -1
  const tagsA = ctx.tagsOf(ev.a)
  const tagsB = ctx.tagsOf(ev.b)
  if (matchesTags(tagsA, wantA) && matchesTags(tagsB, wantB)) return ev.a
  if (matchesTags(tagsA, wantB) && matchesTags(tagsB, wantA)) return ev.b
  return -1
}

/**
 * Contact- and sensor-triggered rules, evaluated against this sub-step's **begin** events only.
 *
 * `events` may be a reused buffer longer than `n`; only `[0, n)` is read. A `contact` rule never
 * sees a sensor pair and a `sensor` rule only sees sensor pairs — the discrimination is
 * `TriggerPair.sensor`, because a speculative manifold's existence is not a touch (ADR-010) and
 * the world has already applied the touching criterion before handing the event over.
 */
export function evaluateContactRules(rs: RuleStore, ctx: RuleContext,
                                     events: TriggerPair[], n: number): void {
  const count = Math.min(n, events.length)
  if (count <= 0) return
  for (let k = 0; k < rs.count; k++) {
    const desc: RuleDesc = rs.desc[k]
    const when = desc?.when
    if (when === null || typeof when !== 'object') continue
    if (when.event !== 'contact' && when.event !== 'sensor') continue
    const wantSensor = when.event === 'sensor'
    const wantA = when.a
    const wantB = when.b
    if (typeof wantA !== 'string' || typeof wantB !== 'string') continue

    for (let e = 0; e < count; e++) {
      const ev = events[e]
      if (ev === null || typeof ev !== 'object') continue
      if (ev.sensor !== wantSensor) continue
      // For a sensor rule `when.a` is the sensor's tag, so this binding also makes
      // `target: 'a'` the sensor body without this module needing to know what a sensor is.
      const ia = bindRoles(ctx, ev, wantA, wantB)
      if (ia < 0) continue
      const ib = ia === ev.a ? ev.b : ev.a
      ctx.fired(rs.id[k], ia, ib)
      applyActions(desc.then, ctx, ia, ib, ev.px, ev.py, true)
    }
  }
}

/**
 * Interval rules. Call once per fixed sub-step with the sub-step length.
 *
 * The timer is accumulated by repeated addition of `h` and compared against `everySeconds`, and
 * that is the whole specification — there is no clock and no step counter to divide. The
 * consequence is the `h = 1/60` trap: thirty additions of `1/60` come to `0.49999999999999994`,
 * so an `everySeconds: 0.5` rule first fires on sub-step **31**, not 30. Any expectation about
 * firing counts has to be derived by the same repeated addition, not by `Math.ceil(t / h)`.
 *
 * At most one firing per sub-step. An `everySeconds` below `h` therefore degrades to one firing
 * per sub-step, and the backlog is **discarded** (`timer = 0`) rather than carried: carrying it
 * would make the timer grow without bound for the lifetime of the world while never changing the
 * behaviour, since the rate is already saturated.
 */
export function evaluateIntervalRules(rs: RuleStore, ctx: RuleContext, h: number): void {
  const step = num(h, 0)
  if (step <= 0) return
  for (let k = 0; k < rs.count; k++) {
    const desc: RuleDesc = rs.desc[k]
    const when = desc?.when
    if (when === null || typeof when !== 'object' || when.event !== 'interval') continue
    // `everySeconds <= 0` (and a malformed one) means "every sub-step".
    const raw = num(when.everySeconds, 0)
    const every = raw > 0 ? raw : step

    const t = rs.timer[k] + step
    if (t < every) { rs.timer[k] = t; continue }
    const rest = t - every
    rs.timer[k] = rest >= every ? 0 : rest

    ctx.fired(rs.id[k], -1, -1)
    applyActions(desc.then, ctx, -1, -1, 0, 0, false)
  }
}
