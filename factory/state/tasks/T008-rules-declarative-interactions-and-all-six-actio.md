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
