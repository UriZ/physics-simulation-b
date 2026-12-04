/**
 * The rule store. Unlike the body, joint and contact stores this one is not struct-of-arrays:
 * a `RuleDesc` is an authored tree that `serialize()` must re-emit verbatim, so the desc is kept
 * as the object it came in as. Only the one piece of *simulation* state a rule carries — the
 * interval timer — is a typed array, because it is written every sub-step and serialised.
 *
 * Index order is evaluation order (ADR-004), so removal is order-preserving, exactly as in the
 * body and joint stores.
 *
 * `timer.length` is the capacity; there is deliberately no `capacity` field, because then there
 * would be two places that could disagree. Nothing aliases `timer` across a `pushRule`: growth
 * replaces it.
 */
import type { RuleDesc } from '../types'

export interface RuleStore {
  count: number
  id: string[]                  // §2 handle id; desc.id when supplied
  desc: RuleDesc[]              // copied, serialize re-emits verbatim
  timer: Float64Array           // interval rules: seconds accumulated, serialised
}

export function createRuleStore(): RuleStore {
  return { count: 0, id: [], desc: [], timer: new Float64Array(8) }
}

function ensureCapacity(rs: RuleStore, need: number): void {
  if (need <= rs.timer.length) return
  let cap = rs.timer.length
  while (cap < need) cap *= 2
  const timer = new Float64Array(cap)
  timer.set(rs.timer)
  rs.timer = timer
}

/**
 * A structural deep copy that preserves unknown fields.
 *
 * The store must not alias the caller's desc: a scene loader or a UI rule editor is free to keep
 * mutating the object it handed to `addRule`, and §3 requires `serialize()` to re-emit what was
 * *added*. It preserves fields it does not understand because this module is not the validator
 * (`ui-dev` owns that) and a desc with an extra field must still round-trip.
 *
 * Runs once per `addRule`, never in the step path, so the recursion costs nothing measurable.
 * The `Object.keys` is therefore not the §1.4 / ADR-004 hazard the constraints gate flags it as:
 * it iterates an authored desc at *construction* time, not a material table inside `step()`, and
 * its order is the object's own insertion order, which is what makes `serialize()` re-emit the
 * rule's fields in the order they were written.
 */
function cloneDeep<T>(v: T): T {
  if (Array.isArray(v)) return v.map(cloneDeep) as unknown as T
  if (v !== null && typeof v === 'object') {
    const out: Record<string, unknown> = {}
    for (const k of Object.keys(v as Record<string, unknown>)) {
      out[k] = cloneDeep((v as Record<string, unknown>)[k])
    }
    return out as T
  }
  return v
}

/**
 * Appends a rule and returns its index. `id` is the §2 handle the world allocated (ADR-008).
 *
 * Never throws on a malformed desc: §7.3 and `factory/contracts/rules.md` put validation in the
 * UI, and a scene with one broken rule must still load. The evaluator ignores what it cannot
 * read, which is why there is no shape check here.
 */
export function pushRule(rs: RuleStore, desc: RuleDesc, id: string): number {
  ensureCapacity(rs, rs.count + 1)
  const k = rs.count
  rs.count = k + 1
  rs.id[k] = id
  rs.desc[k] = cloneDeep(desc)
  rs.timer[k] = 0
  return k
}

/** Order-preserving removal: the tail shifts down by one. Index order is evaluation order. */
export function removeRuleAt(rs: RuleStore, k: number): void {
  const n = rs.count
  if (!Number.isInteger(k) || k < 0 || k >= n) {
    throw new RangeError(`removeRuleAt: index ${k} out of range (count ${n})`)
  }
  rs.timer.copyWithin(k, k + 1, n)
  rs.timer[n - 1] = 0
  rs.id.splice(k, 1)
  rs.desc.splice(k, 1)
  rs.count = n - 1
}

/** The handle-id lookup `World.remove(handleId)` needs. Linear: rule counts are small. */
export function indexOfRule(rs: RuleStore, id: string): number {
  for (let k = 0; k < rs.count; k++) if (rs.id[k] === id) return k
  return -1
}
