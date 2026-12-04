---
id: T008
title: Rules: declarative interactions and all six actions
stage: core-unit
owner: physics-dev
status: ready
attempt: 1
base: 7f667e72255c51b47c90f7eaf172cb306e1f33b2
budget: 3
allowed:
  - src/core/rules/**
  - test/core/rules/**
forbidden: []
depends_on:
  - T002
contracts:
  - factory/contracts/rules.md
---

## Brief

Implement `factory/contracts/rules.md`: the declarative `RuleDesc` interaction system, with **all
six** `RuleAction`s working. §4 MUST is explicit that this is *"the main interactions between
objects surface — treat them as a first-class feature, not an afterthought."* Read that sentence
as scope: a rule system where `spawn` half-works is a failed task, not a partial one.

### The six actions, and what "working" means for each

Each must have an effect observable through the **public §2 API** — not merely a code path that
executes. The `invariant-engineer` will test exactly that, from outside.

| action | observable through |
|---|---|
| `destroy` | the body is gone from `bodies()`, a `bodyRemoved` event fired |
| `spawn` | a new body in `bodies()` with the right desc, `bodyAdded` fired, placed per `at` (`'contact'` \| `'a'` \| `'b'`) |
| `applyImpulse` | the target's velocity changed by `impulse * invMass`, and it **woke up** if asleep |
| `setMaterial` | density/restitution/friction changed *through `resolveMaterial`*, and mass recomputed |
| `score` | `world.score()` moved by `amount` |
| `emit` | an `emit` event with the right `name` |

### Three traps specific to this module

- **`destroy` and `spawn` must be queued, not immediate** (`rules.md`). Mutating the body store
  mid-iteration invalidates every index the solver, islands and contact list are holding — see
  `factory/state/TRAPS.md` on `removeBodyAt`. Apply them at the pipeline point `world.md` names.
- **Every density written into the store must come from `resolveMaterial`**, including after
  `setMaterial`. `recomputeMass` throws `RangeError` on a non-finite or non-positive density
  *deliberately*, so reaching that throw means a code path bypassed sanitisation. An unknown
  material name must fall back to defaults and never throw or log (§7.3).
- **`applyImpulse` must wake the target.** `ADR-006` assigns every §2 mutation aimed at a body to
  the wake list. A rule that shoves a sleeping body without waking it does nothing visible, which
  reads as "rules don't work".

### Other specifics

- `when.event` is `contact` / `sensor` / `interval`. For `contact` and `sensor`, `a` and `b` are
  **tags**, not ids. For `sensor`, `a` is the sensor's tag.
- `interval.everySeconds` must fire deterministically: accumulate in whole sub-steps, never from a
  clock. At `everySeconds: 0.5` and `h = 1/60`, derive the firing step the same way the
  implementation does — see the `h = 1/60` off-by-one trap in `TRAPS.md`, thirty additions of
  `1/60` do not reach `0.5`.
- `ruleFired` must fire with the rule's id (assigned if `RuleDesc.id` was omitted).
- Rule evaluation order must be deterministic and **named** (ADR-004): rule creation order, then
  the contact/sensor pair order as given. State the ordering you chose in your handoff.
- `rules.md` declares `RuleContext` so this module depends only on foundation + bodies — the world
  implements that interface. Do **not** import from `src/core/world/**`; it does not exist and
  that import is what the architect broke a cycle to prevent.

### Tests

One test per action proving the observable effect above, driven through `RuleContext` with a
fake/minimal implementation. Plus: a rule firing on a tag pair that does not match does nothing;
an `interval` rule fires the right number of times over 600 sub-steps; `destroy` of a body that
another queued action targets in the same step does not crash or double-apply; two rules firing in
the same step apply in creation order; determinism across two runs.

## Acceptance

- [ ] `node factory/gates/gate.mjs core-unit --task T008` exits 0
- [ ] Every export in the contract exists with its exact signature
- [ ] **All six actions have a test proving an effect observable from outside the module**
- [ ] `destroy` and `spawn` are queued, not applied mid-iteration
- [ ] `setMaterial` routes through `resolveMaterial` and recomputes mass — tested, including an
      unknown material name that falls back without throwing or logging
- [ ] `applyImpulse` wakes a sleeping target — tested
- [ ] `interval` firing is derived from accumulated sub-steps, not a clock, and the expected count
      is derived the same way the implementation accumulates
- [ ] `ruleFired` fires with a correct id, including for a rule whose `id` was omitted
- [ ] Rule evaluation order is deterministic and named in your handoff

## Handoff — physics-dev — 2026-12-04T00:35:00Z
**Result**: DONE

**Gates**: `GATE_RESULT PASS :: boundaries:PASS seals:PASS constraints:PASS unit:PASS`
(unit: 29 files, 374 passed / 1 skipped — 41 of those are new here)

**Files touched**
- `src/core/rules/store.ts` (new)
- `src/core/rules/evaluate.ts` (new)
- `test/core/rules/harness.ts`, `test/core/rules/store.test.ts`,
  `test/core/rules/evaluate.test.ts` (new)

**What I did**
- `RuleStore` exactly as the contract declares it: `count`, `id[]`, `desc[]`, `timer`. There is
  deliberately **no `capacity` field** — `timer.length` is the capacity, so two sources cannot
  disagree. `pushRule` **deep-copies** the desc (preserving unknown fields, so `serialize()`
  re-emits verbatim) and never throws on a malformed one; `removeRuleAt` shifts the tail down,
  because index order is evaluation order.
- `evaluateContactRules` discriminates `contact` from `sensor` purely on `TriggerPair.sensor`, so
  a `contact` rule can never see a sensor pair and vice versa. Role binding tries the manifold's
  (A,B) orientation first, then the reversed one, and returns on the first match — so a rule
  whose two tags are both carried by both bodies fires **once**, and `target:'a'` is always the
  body carrying `when.a`, not the manifold's A. `ev.a === ev.b` is rejected before any tag work.
- All six actions go out through `RuleContext`. `destroy`/`spawn` only queue; every action of a
  rule still runs after an earlier one queued its target's destruction (there is a test asserting
  the impulse still lands on a body that a previous action destroyed).
- `evaluateIntervalRules` accumulates `timer += h` by repeated addition only — no clock, no step
  count, no division. One firing per sub-step; `everySeconds <= 0` or malformed means "every
  sub-step"; the backlog after a firing is **discarded** (`timer = 0`) rather than carried, so a
  sub-`h` interval saturates at one per sub-step without the timer growing for the world's life.
- Every untrusted field is read through a `num()`/`typeof` guard, and an unknown `do` is ignored
  rather than throwing: a malformed `RuleDesc` makes a rule (or one action) inert, never an
  exception inside `step()`. Tested with `when: undefined`, `then: undefined`, `body: null`,
  `impulse: undefined`, `amount: NaN`, `name: 42`, `do: 'teleport'`.
- The test world (`test/core/rules/harness.ts`) is a **real** `BodyStore` driving the real
  `resolveMaterial` / `recomputeMass` / `wakeBody`, plus ADR-008 id allocation and a
  destroy/spawn queue with a single flush point. That is what makes each action's effect
  observable from outside: `bodies()`, the event log, `score()`, `diagnostics()`. A mock would
  have accepted a `setMaterial` writing a density the store rejects.

**Rule evaluation order (named, as required)**
1. **Rules**: rule-store index ascending = creation order (`pushRule` appends, `removeRuleAt`
   preserves order).
2. **Triggering events** within one rule: `events[0..n)` in the order the world hands them, i.e.
   contact-array order.
3. **Actions**: `then` array order.
4. Within one firing, `ctx.fired()` is reported **before** the actions run, so in the event queue
   a `ruleFired` always precedes the `emit` / `bodyAdded` / `bodyRemoved` it caused. `interval`
   rules are evaluated in the same rule-index order, independently of contact rules.

**Numbers**
- `everySeconds: 0.5` at `h = 1/60` over 600 sub-steps fires **19** times, on sub-steps
  31, 61, 91, … 571. Not 20, and not first at 30: thirty additions of `1/60` are
  `0.49999999999999994`. The test asserts the whole list, and derives it independently with a
  reference accumulator that repeats the implementation's addition.
- A 1×1 box at density 4 → mass 4, inertia `4·(1+1)/12`; used as the `setMaterial` assertion.
- Initial rule-store capacity 8, doubling. 41 new tests, ~30 ms.

**What is not done**
- The queue is only *queued* here, by contract: applying destroy/spawn, id allocation, the
  material table, the event bus and sensor begin/end bookkeeping are all `world.md`'s. My
  harness implements plausible versions of them to test through, which is **not** the world —
  in particular its destroy flush applies indices in descending order, which the real world may
  implement differently (uid-keyed, say).
- Nothing reads or writes `src/core/index.ts`; the module is not yet reachable from the §2 API.

**Requests**
- **core-architect**: `factory/contracts/rules.md`'s `RuleContext` is missing an accessor that
  `spawn.at: 'a' | 'b'` cannot be implemented without. The contract says `'a'`/`'b'` resolve to
  "that body's **origin** at the time the action runs", but `RuleContext` exposes `tagsOf`,
  `idOf` and the mutators only — no position. I added
  ```ts
  originOf(bodyIndex: number): Vec2   // the body's §2 origin
  ```
  as a **required** member (not optional, so the world cannot silently omit it and leave
  `at: 'a'` spawning at the desc position — that failure would be invisible). Please either bless
  it into `rules.md` or tell me which existing seam should carry it. The world implements it as
  `originOf(s, i)` from `src/core/bodies/state.ts`, one line.
- **core-architect / world implementer**: I also export `indexOfRule(rs, id): number` from
  `store.ts`, not in the contract, because `World.remove(handleId)` needs it and a linear scan
  over the rule store belongs next to the store. Additive; remove it if you would rather the
  world kept its own handle map.

**Traps**
- **`everySeconds: 0.5` at `h = 1/60` fires 19 times in 600 sub-steps, not 20, first on sub-step
  31.** Same root cause as the islands sleep off-by-one, but it compounds: the firings land on
  31, 61, … 571, and the 20th would be sub-step 601. Any scene or oracle expecting `duration /
  everySeconds` firings is wrong by one *and* by the drift. Derive it with the same repeated
  addition.
- **`target: 'a'` is the rule's role, not the manifold's A.** The evaluator rebinds roles per
  event, so a rule `(ball, spike)` firing on a manifold whose A is the spike still has
  `target:'a'` = the ball. Anything in the UI or a scene that assumes `'a'` means "the first body
  in the contact" will be wrong exactly half the time, which reads as "rules are flaky".
- **A `sensor` rule's `when.a` is matched by *tag*, not by the sensor bit.** This module has no
  way to ask whether a body is a sensor (`RuleContext` has no `isSensor`), so "`target:'a'` is
  always the sensor body" holds only as long as the sensor is the body carrying `when.a`. If the
  world ever hands over a sensor pair where the non-sensor body also carries the sensor's tag,
  role `a` can bind to the wrong end. Scene authors: do not reuse a sensor's tag on the bodies
  that enter it.
- **`spawn` hands the world the *desc's own* object, not a copy** (the store's copy was made at
  `addRule`). The world's spawn application must not mutate it: `pushBody` keeps `desc` for
  serialize fidelity, so mutating it in place would rewrite the rule's own stored desc for every
  later spawn. My harness spreads it (`{ ...desc, position }`) — the real world must do the same
  or clone.
- **An interval rule's `target`ed actions silently do nothing** (`destroy`, `applyImpulse`,
  `setMaterial` with roles `-1`). `score`, `emit` and `spawn` work. That is the only sane reading
  of §2 — an interval has no bodies — but a scene author writing `{ event: 'interval' }` with
  `{ do: 'destroy', target: 'a' }` gets a rule that fires `ruleFired` and destroys nothing.
  `ui-dev`'s rule editor should refuse that combination rather than let it look broken.
- **The backlog discard is a deliberate behavioural choice**, not an accident: `everySeconds`
  below `h` fires once per sub-step and resets the timer to 0. Carrying the remainder would grow
  `timer` without bound (and `timer` is serialised, so it would also grow the scene file).

**Factory feedback**
- The orchestrator's commit `2e3afe9` ("wave 2 all PASS", 02:24:22) swept up my half-written
  `src/core/rules/*.ts` as an implementer was mid-task. The visible damage is zero because the
  content happened to be ahead of the commit, but it cost me real time: after that commit,
  `git status --porcelain` no longer listed my files at all, which is exactly the evidence the
  brief told me to use to prove what is and is not mine, and my first reading of that output was
  "my source files have vanished". `PREAMBLE.md` tells agents not to commit; the matching rule
  for the orchestrator should be that wave-boundary commits name paths explicitly and never
  include an open task's `allowed:` globs.

## Gate — attempt 1 — 2026-12-04T02:45:00Z

**Verdict**: PASS

**Scripts**: `node factory/gates/gate.mjs core-unit --task T008`
```
GATE_RESULT PASS :: boundaries:PASS seals:PASS constraints:PASS unit:PASS
```
- `boundaries` → PASS — 17 files in boundary (5 of them this task's source/test, the rest task
  files), 0 unowned, 0 forbidden. 16 peer files report as "claimed by another task" (§4a).
- `seals` → PASS — 49 sealed files across 5 tasks intact; the four T002 deltas are authorised,
  claimed by open T010. **No sealed file was changed by this task**, and `git status --porcelain`
  was empty before and after this gate: the mutation sweep ran entirely outside the repo.
- `constraints` → PASS — 29 core files, no banned deps, no DOM/entropy in core. The one advisory
  (`Object.keys` in `store.ts`) is correct to ignore: it iterates an authored desc inside
  `cloneDeep` at `addRule` time, never in the step path, and its order *is* the property that
  makes `serialize()` re-emit fields verbatim (ADR-004 bans table iteration **in `step()`**).
- `unit` → PASS — typecheck + 29 files / 374 passed / 1 skipped. 41 of those are this task's.
- **No import of `src/core/world/**`**: the module's only imports are
  `import type { BodyDesc, RuleAction, RuleDesc, Vec2 } from '../types'` and
  `import type { RuleStore } from './store'`. Both type-only; the module has zero runtime imports.
  The cycle the architect broke stays broken.

### Acceptance

| # | Item | Result | Evidence |
|---|---|---|---|
| 1 | gate exits 0 | PASS | `GATE_RESULT PASS` above |
| 2 | every contract export, exact signature | PASS | `createRuleStore()`, `pushRule(rs, desc, id): number`, `removeRuleAt(rs, k): void`, `RuleStore{count,id,desc,timer}`, `RuleContext`, `TriggerPair{a,b,px,py,sensor}`, `evaluateContactRules(rs, ctx, events, n)`, `evaluateIntervalRules(rs, ctx, h)`, `matchesTags(tags, want)`. Two **additive** deltas: a required `originOf(bodyIndex): Vec2` on `RuleContext` and an extra `indexOfRule(rs, id)` — see *Contract gap* below |
| 3 | `destroy` observable | PASS | `evaluate.test.ts:33` — after evaluation `bodies()` still `['ball','spike']` and no `bodyRemoved`; after `flush()` `['ball']` and exactly one `bodyRemoved` for `spike`. Idempotence `:49` (two rules, one removal). Mutants N2, M13 killed |
| 4 | `spawn` observable | PASS | `:84` — new body in `bodies()` by id, `kind === 'circle'`, `mass ≈ π·0.25²` (so the desc really reached `pushBody`/`massProps`, not a stub), `bodyAdded` last, position = the contact point `(1.5,-0.5)`; `:109` pins `at:'a'`/`at:'b'`/omitted to `(-3,4)`/`(7,1)`/desc; `:130` pins `at:'contact'` on an interval rule falling back to the desc. Mutants M9, M10, N4 killed |
| 5 | `applyImpulse` observable **and wakes** | PASS *through the harness* | `:148` — `density: 2` box, impulse `(5,-1)` → `velocity === {x:2.5, y:-0.5}` exactly (`impulse·invMass`), `w === 0` (no spin), `asleep` `true → false`, `sleepTimer === 0`. See *What the harness proves and what it cannot* — the wake itself is harness code |
| 6 | `setMaterial` through `resolveMaterial`, mass recomputed | PASS *through the harness* | `:188` — mass `1 → 4`, `invMass 0.25`, `inertia ≈ 4·2/12`, restitution `0.85`, friction `0.7`, body woken. Unknown name `:210` — no throw, body unchanged (`density 1`, `mass 1`), name in `diagnostics()`, and `console.error`/`warn`/`log` all spied and asserted never called (§7.3). Non-string name `:232` ignored with an empty `diagnostics` |
| 7 | `score` observable | PASS | `:248` — two rules ±, two contacts, `score() === 12`; also signed and cumulative |
| 8 | `emit` observable | PASS | `:260` — exactly `[{type:'emit', name:'ding'}]` |
| 9 | queued, not mid-iteration | PASS (structurally) | the module's only destroy/spawn paths are `ctx.queueDestroy` / `ctx.queueSpawn`; there is no store handle in scope to mutate. `:62` proves the rule's *later* actions still land on a body an earlier action destroyed (`vx === 1`, `score 3`), which is the contract's "every action of a rule runs" |
| 10 | interval derived from accumulated sub-steps | PASS | `:409` asserts the full firing list `[31,61,…,571]`, **19** firings over 600 sub-steps, and derives the same list independently with a reference accumulator (`:393`) that repeats the implementation's addition. Nothing in the file contains `Math.ceil`. Independently reproduced: `node -e 'let x=0;for(let i=0;i<30;i++)x+=1/60;console.log(x)'` → `0.49999999999999994`. Mutants M4 (ε tolerance → first fire at 30), M5 (step-count division), N8 (timer not persisted) all killed |
| 11 | `ruleFired` with a correct id, including an omitted one | PASS | `:378` — `['named','r1']`; mutant M7 killed |
| 12 | evaluation order named | PASS | handoff names all four levels and they match ADR-004. Rule order `:355`, event order `:367` pinned (mutants M3, N6 killed). **Action order within a rule is named but not pinned — see finding 1** |

### What the harness proves and what it cannot

The handoff is honest that `test/core/rules/harness.ts` is not the world, and that matters for
exactly four of the acceptance items. `RuleContext` is the module's whole output surface, so for
`applyImpulse`, `setMaterial`, the destroy/spawn queue and the event bus the **module's only
obligation is to call the right method with the right arguments**; the wake (`wakeBody`), the
`resolveMaterial`/`recomputeMass` routing, the queue flush and the `bodyAdded`/`bodyRemoved`
events are all implemented in the harness. No mutation of `src/core/rules/**` can break them —
I checked by trying.

That is the contract's intended split, not a dodge, and the harness is the right *kind* of stand-in:
it drives the **real** `BodyStore`, `resolveMaterial`, `recomputeMass`, `wakeBody` and
`readBodyState`, so the asserted numbers (`mass 4`, `invMass 0.25`, `inertia 4·2/12`,
`velocity 2.5`) are real derived state, not a spy's recorded arguments. A mock would have accepted
a density the store rejects; this one would have thrown `RangeError` out of `deriveMass`.

What the tests therefore do **not** establish, and T012 must re-establish against the real world:

1. that the world's `applyImpulse`/`setMaterial` actually call `wakeBody` (T012's brief already
   carries this as D007, line 81 — good);
2. that the world's `setMaterial` re-resolves through `resolveMaterial` rather than writing
   density directly, and recomputes mass;
3. that the world's destroy flush is index-safe. The harness sorts descending; the handoff
   correctly flags that the real world may key by uid instead;
4. that the world's spawn application **copies** the desc. `queueSpawn` hands over
   `rs.desc[k].then[n].body` — the store's own object. `pushBody` keeps `desc` for serialize
   fidelity, so a world doing `pushBody(s, desc, …)` without a spread aliases the spawned body's
   desc to the rule's stored desc: `serialize()` would then emit the spawned body at the *desc's*
   position instead of the spawn position, and every later spawn from that rule would inherit the
   mutation. The harness spreads (`{ ...sp.desc, position }`); the real world must too. This is
   the sharpest cross-task hazard in the task file and belongs in `TRAPS.md`.

### Mutation sweep

35 mutants, in a copy of `HEAD` outside the repo (`git archive HEAD | tar -x` into the scratchpad,
`node_modules` symlinked), rules tests only — nothing outside `src/core/rules/**` imports this
module, so the subset is equivalent to the full run. Baseline 41/41. The working tree was never
mutated; `git status --porcelain` was empty throughout.

**30 of 32 non-equivalent mutants killed. 5 survivors, 3 of them equivalent.**

| Mutant | Failures |
|---|---|
| M1 `bindRoles` drops the role swap (reversed orientation binds to manifold A) | 3 |
| M2 self-contact guard removed | 1 |
| M3 rules evaluated in reverse creation order | 2 |
| M4 interval fires with a `1e-9` tolerance (first fire at 30, not 31) | 1 |
| M5 interval derived from step count (`round(t/h) % ceil(every/h)`) instead of accumulation | 2 |
| M6 `ruleFired` reported *after* the actions | 1 |
| M7 `ruleFired` uses `desc.id ?? ''` (drops the auto-assigned handle) | 1 |
| M8 `ev.sensor !== wantSensor` discrimination removed | 1 |
| M9 `spawn at:'a'/'b'` ignores `originOf` | 1 |
| M10 `spawn at:'contact'` ignores the `hasContact` guard | 1 |
| M11 `setMaterial` drops the `typeof === 'string'` guard | 1 |
| M12 `num()` drops the finiteness guard | 3 |
| M13 `destroy` aborts the rule's remaining actions | 1 |
| M14 `events` read past `n` | 1 |
| M15 interval carries the backlog (`timer = rest`, the contract-literal `timer -= every`) | 1 |
| M17 `matchesTags` folds case | 1 |
| M18 `evaluateIntervalRules` drops the `when.event !== 'interval'` check | 2 |
| M19 `pushRule` stores the caller's desc by reference | 2 |
| M20 `removeRuleAt` swaps with last | 1 |
| M22 `score` drops the sign (`Math.abs`) | 1 |
| M23 `emit` drops the name guard | 1 |
| M24 unknown `do` throws instead of being ignored | 1 |
| N1 `applyImpulse` target role truly inverted | 3 |
| N2 `destroy` target role truly inverted | 4 |
| N3 `setMaterial` target role truly inverted | 1 |
| N4 `spawn at:'b'` resolves role `a` | 1 |
| N5 interval firings skip *all* actions (`ia < 0` → return) | 5 |
| N6 events iterated in reverse contact order | 1 |
| N8 interval timer not persisted across sub-steps | 1 |
| N10 tag match `&&` → `\|\|` (one tag is enough) | 1 |
| **N7 actions applied in reverse `then` order** | **0 — survivor, genuine gap** |
| **M25/N9 `if (step <= 0)` → `if (step < 0)`** | **0 — survivor, genuine gap** |
| M16 `target === 'a' ? ia : ib` | 0 — equivalent (`target` is `'a' \| 'b'`, so identical) |
| M21 `pushRule` does not zero `timer[k]` | 0 — equivalent: growth zero-fills and `removeRuleAt` clears the vacated slot, so every free slot is already `0`; unreachable through the store's own API |
| — | |

**Finding 1 (test gap, low severity — the implementation is correct).** Reversing the within-rule
action loop passes all 41 tests, yet "actions in `then` array order" is named in both ADR-004 and
`rules.md`'s fixed-evaluation-order invariant, and it is *physically* observable: a
`[setMaterial, applyImpulse]` rule gives `vx = 1` in `then` order and `vx = 4` reversed, because
`setMaterial` changes `invMass` before the impulse reads it. Two of the three named ordering levels
are pinned; the third is not. Three probe tests written in the scratch copy kill it (and the second
survivor) and pass unmutated:
```ts
// then-order, directly
then: [{ do: 'emit', name: 'one' }, { do: 'emit', name: 'two' }]   // -> ['one','two']
// then-order, physically
then: [{ do: 'setMaterial', target: 'a', material: 'heavy' },      // density 4
       { do: 'applyImpulse', target: 'a', impulse: { x: 4, y: 0 } }]
expect(w.s.vx[ball]).toBe(1)                                       // reversed gives 4
```
**Finding 2 (test gap, very low severity).** `evaluate.test.ts:492` pins the non-positive-`h` guard
only with an `everySeconds: 0.5` rule, where `t < every` suppresses the firing anyway. Widening the
guard to `step < 0` therefore survives, but it is reachable: with `h = 0` (or `NaN`) **and**
`everySeconds <= 0`, `every` becomes `0`, `t < every` is `0 < 0` → false, and the rule fires on a
zero-length sub-step. One extra assertion closes it:
```ts
w.addRule({ when: { event: 'interval', everySeconds: 0 }, then: [{ do: 'score', amount: 1 }] })
evaluateIntervalRules(w.rs, w.ctx, 0); evaluateIntervalRules(w.rs, w.ctx, Number.NaN)
expect(w.score()).toBe(0)
```
Neither finding is a defect in shipped behaviour and neither blocks T012, so they do not justify
a send-back against a task that killed 30 of 32 mutants. **Recommendation to the orchestrator**:
open one low-severity defect carrying both snippets, or fold them into the next task that may
touch `test/core/rules/**`. They are three lines each and both bite the same way — a later
refactor of `applyActions` or the interval guard would be silently accepted.

### Contract gap (for `core-architect`, blocking T012, not T008)

`factory/contracts/rules.md`'s `RuleContext` has no position accessor, and `spawn.at: 'a' | 'b'`
is specified as "that body's **origin** at the time the action runs". The handoff's added
`originOf(bodyIndex: number): Vec2` is therefore **necessary, not a convenience** — without it
`at:'a'` silently degrades to the desc position, a failure with no symptom. Making it required
rather than optional is the right call for the same reason. The contract is the thing that is
wrong here; please bless `originOf` into `rules.md` (the world implements it as
`originOf(s, i)` from `src/core/bodies/state.ts`) before T012 implements `RuleContext`, or T012
will be written against a contract that cannot satisfy its own `spawn.at` clause.
`indexOfRule(rs, id)` is additive, used by `World.remove(handleId)`, and harmless either way.

### Two deliberate deviations, both judged correct

- **Interval backlog discard.** `rules.md` says `timer -= everySeconds`; the implementation sets
  `timer = 0` when the remainder is still `>= everySeconds`. Identical for every
  `everySeconds > h`. For `everySeconds <= h` the contract-literal version makes the serialised
  `timer` grow without bound for the life of the world while changing no behaviour (the rate is
  already saturated at the contract's own one-firing-per-sub-step cap). Documented in the handoff,
  tested at `:447`, and mutant M15 shows the test bites. The contract's wording should be amended
  to match, not the code.
- **`score` skips `ctx.addScore` when `amount === 0`.** Unobservable (`+0` to a running total),
  and it is what makes `{ do: 'score', amount: NaN }` inert rather than poisoning `score()`.

### Honesty check on the handoff

Accurate throughout, including the parts that cost it something: it names the harness as not the
world and lists what that leaves unproven, it states the interval deviation rather than hiding it
behind the contract's wording, and its trap list is the most useful in the factory so far (the
`target:'a'` rebinding, the sensor-tag caveat, the spawn-desc aliasing and the interval-with-roles
dead end are all real and all verified here). The claimed numbers reproduce exactly: 19 firings,
first at 31, `mass 4`, `inertia 4·2/12`, 41 tests, capacity 8 doubling. Nothing is described as
working that is not.

**Re-seal**: `node factory/bin/seal.mjs T008 --note "gatekeeper PASS attempt 1"`
