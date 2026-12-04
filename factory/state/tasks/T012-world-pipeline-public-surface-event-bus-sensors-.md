---
id: T012
title: World pipeline: public surface, event bus, sensors, serialize and loadScene
stage: core-impl
owner: physics-dev
status: ready
attempt: 1
base: 37271da3ddc5fadea936e6285bf5329b4183752f
budget: 3
allowed:
  - src/core/types.ts
  - src/core/index.ts
  - src/core/world/**
  - src/core/events/**
  - test/core/world/**
forbidden: []
depends_on:
  - T009
contracts:
  - factory/contracts/world.md
---

## Brief

Implement `factory/contracts/world.md`: the DAG sink. This assembles nine finished modules into
the §2 public surface, and it is the first task where the `api` gate can run — so your stage is
`core-impl`, not `core-unit`, and `node factory/gates/gate.mjs core-impl --task T012` runs
`boundaries seals constraints api build`.

Read `factory/contracts/world.md` in full, then **`factory/gates/fixtures/runtime-probe.ts`** —
that file is the §2 acceptance test, it runs in bare Node via tsx, and it already tests
determinism over 200 steps, the exact serialize round-trip plus 120 further steps, default
gravity/timestep/seed, static `Infinity` mass, stable `bodies()` order, and no-NaN over 600 steps.
Read it *before* writing `serialize`, not after it fails.

### You own `src/core/types.ts`, and you must append rather than rewrite

T002 created it with every §2 type **except `World`**, which it could not declare because
`serialize(): Scene` needs `Scene` from this contract (orchestrator amendment at the end of
`factory/contracts/foundation.md` explains the ownership transfer). Append:

```ts
import type { Scene } from './world/scene-types'
// then the §2 World interface, verbatim, with serialize(): Scene
```

Do not duplicate `Scene`. `api.conformance.ts` imports both `Scene` and `World` from
`src/core/index`, so both must be re-exported there.

### Decisions I am making for you, so you do not have to guess

1. **Field application order — `applyFields` goes AFTER `integrateVelocities`.** T007's handoff
   asked me to pin this because it changes every scene's numbers by a sub-step of damping. Taking
   its recommendation: drag then damps this sub-step's gravity increment, which is the more
   physical reading. Put it in the pipeline comment so nobody re-litigates it.
2. **`applyFields` gets no island set.** It cannot wake anything by design (ADR-006); do not pass
   one "for symmetry".
3. **`computeAabbs` every sub-step, after any add or remove.** Do not rely on broadphase to catch
   staleness — see D012: its `RangeError` only fires when capacity is exceeded, and since capacity
   defaults to 256 and doubles, the normal case silently uses rows left at `[0,0,0,0]`, a
   degenerate point box at the origin, emitting false pairs with body 0 and able to miss every
   real pair. T004's handoff claims misuse "throws rather than dropping pairs"; **that claim is
   wrong** and this is the one place it matters.
4. **`stats().stepTimeMs` uses `options.clock`, defaulting to `() => 0`** (ADR-012). The core
   never reads a clock. `0` with no clock injected is correct and documented, not a stub.

### Defects assigned to you

- **D002 — validate the pose, not just the shape.** `pushBody` validates `ShapeDesc` thoroughly
  and `position`/`angle` not at all, so `{ position: { x: NaN }, angle: NaN }` creates a body whose
  `BodyState.position.x` serialises to JSON `null` and reloads as a *different scene*. Same class:
  two bodies with a duplicate `id` leave `count: 2` with `byId.size: 1`, and the contract assigns
  id uniqueness to you. Untrusted scene JSON must never throw and never log (§7.3) — reject or
  sanitise at this boundary and report via `diagnostics()`.
- **D007 — no body may ever be asleep with non-zero velocity.** `updateSleep` cannot detect this:
  if anything writes `vx` on a sleeper without `wakeBody`, the island quietly stays asleep holding
  motion it will never integrate. The gatekeeper proposed an in-module guard and I declined it,
  because it would hide a *pipeline* bug — yours. So: call `wakeBody` on every §2 mutation aimed
  at a body. T006's handoff lists the sources only you can see: a new broadphase pair involving an
  awake body; removal of a body a sleeper was touching (**re-look-up the survivor's index after
  `removeBodyAt` — every index at or above the removed one shifts**); rule `applyImpulse`;
  `setMaterial`; an inspector edit; the mouse drag joint. The `invariant-engineer` will have an
  oracle asserting the invariant globally.

### Added after T011: D012's unfinished half is yours

T011 closed the "wrong body count" half of the stale-AABB guard (`aabbs.rows !== n` now throws).
The **moved-body** half is undetectable from inside `src/core/broadphase/`: a body whose
`cx/cy/angle` changes between `computeAabbs` and `findPairs`, with no add and no remove, leaves
`AabbArrays` stale and silently wrong, because `AabbArrays` records no transform. The fix is a
generation counter on the body store, bumped on any pose write, compared in `findPairs` — and
`src/core/bodies/` plus the pipeline are both yours.

Implement it if it is cheap. If it is not, **the operational rule still protects you** and it is
already in your brief: call `computeAabbs` every sub-step, after any add or remove. Either way say
which you did, because `spec-auditor` will read D012 and ask.

### A deserialise hazard, from the T009 gate (D026)

`importWarmStart` currently copies its argument entries — correctly — but nothing tests that it
does. If it ever aliases instead, a world that imports warm-start entries **straight from parsed
scene JSON** would have the solver mutating the scene's own objects every sub-step: silent, and it
would corrupt a `Scene` the caller still holds. So in `loadScene`, do not hand the solver objects
you did not copy, and do not assume the import side defends you. The `invariant-engineer` is adding
the missing assertion in T014.

### The parts that will be hardest, named

- **The exact round-trip (§3) is the single hardest requirement in the core.** `SceneState` exists
  (ADR-011) so `serialize()` can emit §3's format *plus* exact doubles. Write `cx, cy` directly
  and **never** re-derive the centre of mass from `BodyState.position` — T002 measured that
  `originOf`/`setOrigin` lose up to an ULP for an off-centre polygon, so re-deriving breaks
  bit-exactness. Forgetting the warm-start cache or the `touching`/`sensing` sets passes a naive
  round-trip (positions match at t0) and fails 120 steps later — which the runtime probe tests.
- **Sensors are excluded at pipeline step 5 and nowhere else.** They have mass, they integrate,
  they fall. They never exert or receive contact impulses (§2), and they drive
  `sensorEnter`/`sensorExit` from the `sensing` set.
- **`contactBegin` fires on *touching*, not on manifold existence.** Manifolds exist up to 0.04 m
  of separation (ADR-010); firing on existence makes `07-domino-rules` score early and
  `05-newtons-cradle` fire five events before anything collides. `world.md` step 14 defines the
  criterion.
- **Rules queue `destroy`/`spawn`; you apply them.** Flushing mid-iteration invalidates every
  index the solver, islands and contact list hold. T008's harness flushes destroys in descending
  index order — that is its test harness, not a specification; pick your own and make it
  deterministic and stated.
- **`step(dt)` with explicit `dt`** accumulates whole fixed sub-steps (ADR-003), capped at
  `MAX_SUBSTEPS = 8`. Dropped time goes into `diagnostics()`, and the accumulator is part of
  `SceneState` or the round-trip is not exact.
- **Handle ids**: `addField`/`addJoint`/`addRule` return handles and `remove(handleId)` takes any
  of the three. Make the namespaces distinguishable and deterministic (ADR-008).

### Tests

`test/core/world/**`. The runtime probe is the acceptance bar, not your test suite — write real
tests too: every `EventName` firing with correct payload, sensor enter/exit across a full
traverse, score accumulation, `remove()` for each handle kind, `step(dt)` sub-step accounting
including the clamp, `loadScene` of a hand-authored scene with **no** `state` block, round-trip of
a world mid-flight, duplicate-id and non-finite-pose rejection with clean console, and `bodies()`
order stability across add/remove/serialize.

## Acceptance

- [ ] `node factory/gates/gate.mjs core-impl --task T012` exits 0 — including the `api` gate,
      which type-checks the §2 fixture and runs the bare-Node probe
- [ ] `src/core/index.ts` exports exactly the §2 surface (plus sanctioned extras); `types.ts` is
      **appended** to, with `World` added and `Scene` imported, not duplicated
- [ ] All 13 runtime-probe checks pass, including `determinism-bit-identical` and
      `serialize-roundtrip-steps-identically`
- [ ] `serialize()` → `loadScene()` is bit-identical at t0 **and** after 120 further steps, score
      and sleep state included
- [ ] Every one of the eight `EventName`s fires with a correct payload — tested individually
- [ ] `contactBegin` fires on touching, not on manifold existence — tested with a speculative
      (positive-`sep`) manifold that must NOT fire
- [ ] Sensors never receive or exert contact impulses, and drive enter/exit — tested
- [ ] D002: non-finite pose and duplicate id both handled with no throw and no console output,
      reported via `diagnostics()`
- [ ] D007: every wake source listed above is called; state in your handoff which ones you wired
- [ ] `computeAabbs` runs every sub-step after any add or remove
- [ ] Field application is after `integrateVelocities`, with the reason in a comment
- [ ] No bare numbers in the pipeline; `MAX_SUBSTEPS` and friends named
