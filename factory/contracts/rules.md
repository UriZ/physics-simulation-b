# Contract — rules: declarative interactions, evaluated in the core

SPEC §4 calls rules "the main interactions between objects surface — treat them as a first-class
feature". All six §2 actions must work. The design problem is that two of the actions (`destroy`,
`spawn`) mutate the body store while the rule evaluator is iterating it, so mutation is queued,
not immediate.

## Exports

```ts
// src/core/rules/store.ts
export interface RuleStore {
  count: number
  id: string[]                  // §2 handle id; desc.id when supplied
  desc: RuleDesc[]              // copied, serialize re-emits verbatim
  timer: Float64Array           // interval rules: seconds accumulated, serialised
}
export function createRuleStore(): RuleStore
export function pushRule(rs: RuleStore, desc: RuleDesc, id: string): number
export function removeRuleAt(rs: RuleStore, k: number): void      // order-preserving

// src/core/rules/evaluate.ts
/** What the evaluator may do to the world. Implemented by the world (factory/contracts/world.md);
 *  declared here so this module does not depend on the world and the DAG stays acyclic. */
export interface RuleContext {
  tagsOf(bodyIndex: number): string[]
  idOf(bodyIndex: number): string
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
export function evaluateContactRules(rs: RuleStore, ctx: RuleContext,
                                     events: TriggerPair[], n: number): void
/** Interval rules. Call once per fixed sub-step with the sub-step length. */
export function evaluateIntervalRules(rs: RuleStore, ctx: RuleContext, h: number): void
export function matchesTags(tags: string[], want: string): boolean
```

## Invariants

- A `contact` rule fires on `contactBegin` only, never on every step of a persisting contact,
  and never for a sensor pair. A `sensor` rule fires on `sensorEnter` only. Neither fires on
  `contactEnd`/`sensorExit`.
- Orientation: a `contact` rule with tags `(ta, tb)` fires when A has `ta` and B has `tb`, **or**
  A has `tb` and B has `ta`. It fires **once** per contact-begin, and the `target: 'a' | 'b'` of
  its actions refers to the rule's `when.a`/`when.b` roles, not to the manifold's A/B. For a
  `sensor` rule, `when.a` is the sensor's tag, so `target:'a'` is always the sensor body.
- A rule whose tags both match the same single body does not fire (no self-contact).
- `interval` rules: `timer += h`; while `timer >= everySeconds`, fire once and
  `timer -= everySeconds`, capped at **one firing per sub-step** (so `everySeconds` smaller than
  the sub-step degrades to one per sub-step rather than spinning). `everySeconds <= 0` is
  treated as the sub-step length. The timer is serialised.
- Evaluation order, fixed: rules in store index order (outer), triggering events in contact-array
  order (inner), actions in `then` array order. Every action of a rule runs even if an earlier
  action queued the destruction of its target — `destroy` is queued, so the body is still valid.
- `destroy` and `spawn` only queue; the world applies the queue at one defined point per sub-step
  (`factory/contracts/world.md`). Destroying the same body twice in one sub-step is idempotent.
- Every firing produces exactly one `ruleFired` event carrying the rule's handle id.
- `score` is cumulative and signed; `World.score()` returns the running total and it is
  serialised.
- A rule referencing a tag no body carries is not an error and produces no event.
- No `Math.random` anywhere: `spawn` uses the desc as given. If a scene wants scatter, the UI
  supplies the numbers, or a later version reads the world PRNG explicitly.

## Conventions

- **Tag matching is exact string equality**, no wildcards, no case folding. `matchesTags` exists
  so the semantics live in one place.
- `spawn.at` resolves to: `'contact'` → the contact point of the triggering event (for an
  interval rule, which has no contact, `'contact'` falls back to the desc's own `position`);
  `'a'`/`'b'` → that body's **origin** at the time the action runs. Omitted `at` means the
  spawned desc's own `position` is used unchanged.
- A spawned body with an explicit `id` that is already taken gets the world's de-duplicating
  suffix (ADR-008); the rule does not fail.
- `setMaterial` re-resolves density, restitution and friction from the world's material table
  through `resolveMaterial`, which **changes the body's mass** (density × area). It wakes the
  body. A material name that is not in the table leaves the body's properties unchanged and is
  recorded in `diagnostics()`.
- `applyImpulse` is an impulse in N·s applied at the body's centre of mass, so it induces no
  spin. It wakes the body.
- Rule handle ids: `desc.id` when supplied and free, otherwise `r<n>` from the world's counter
  (ADR-008). `remove(handleId)` with a rule id removes the rule and leaves its effects in place.
- The evaluator must not read the clock, the step count, or `stats()`. Its only time source is
  the `h` it is handed.

## Ownership

- `src/core/rules/**`
- `test/core/rules/**`

## Dependencies

- `factory/contracts/foundation.md`
- `factory/contracts/bodies.md`

## Out of scope

- The event bus and the §2 `on()` surface (`factory/contracts/world.md`). This module reports
  through `RuleContext`, which the world turns into events.
- Sensor overlap *detection* and begin/end bookkeeping (`factory/contracts/world.md`); rules are
  handed the begin events.
- Applying the destroy/spawn queue, id allocation, and the material table itself.
- A rule *editor*, rule validation UI, or JSON schema checking — `ui-dev` owns that. This module
  must tolerate a malformed `RuleDesc` by ignoring the parts it cannot read, never by throwing
  inside `step()`.
