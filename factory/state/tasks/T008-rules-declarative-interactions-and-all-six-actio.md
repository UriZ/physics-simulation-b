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
