---
id: T012
title: World pipeline: public surface, event bus, sensors, serialize and loadScene
stage: core-impl
owner: physics-dev
status: done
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
- [ ] All 11 runtime-probe checks pass, including `determinism-bit-identical` and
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

## Handoff — physics-dev — 2026-12-04T05:05:00Z
**Result**: DONE
**Gates**: `GATE_RESULT PASS :: boundaries:PASS seals:PASS constraints:PASS api:PASS build:PASS`
(api: type conformance clean + `PROBE_TOTAL PASS 0 failing`, all 11 probe checks; build: typecheck
PASS, test PASS `529 passed | 1 skipped`, vite bundle skipped — `src/app/main.ts` absent, T015)

**Files touched**
- `src/core/types.ts` (appended: `import type { Scene }` + the §2 `World` interface; nothing rewritten)
- `src/core/index.ts` (new — the §2 surface)
- `src/core/events/bus.ts` (new)
- `src/core/world/{scene-types,tuning,validate,state,mutate,rule-context,pipeline,serialize,scene,world}.ts` (new)
- `test/core/world/{harness,bus,events,sensors,step,handles,validate,serialize,sleep,pipeline}.ts` (new — 99 tests)

**What I did**
- **Pipeline** (`pipeline.ts`) in the contract's 17-step order, with the four orchestrator
  decisions recorded at the point each takes effect. Fields run after `integrateVelocities` and
  get no island set; `computeAabbs` runs **unconditionally every sub-step**; sensors are
  partitioned out at step 5 into their own manifold pool, so no sensor manifold can reach
  `prepareContacts`; the solve is `velocityIterations × (joints per awake island, then all
  contacts)` → `relaxIterations × (same, useBias false)` → `applyRestitution` once.
- **Joint sleep filtering** is done with the island joint lists (`solveJoint*ByIsland` skips an
  island with no awake member). `warmStartJoints` takes no list, so it re-applies every joint's
  accumulated impulse including a sleeping island's; `freezeSleepers` re-zeroes sleeping bodies'
  velocities immediately after warm start, which is *identical* to having skipped the application
  for those bodies (a sleeper's velocity is exactly 0, and the impulse on the other end is applied
  independently). Without it a jointed sleeper ends the sub-step asleep holding velocity — D007.
- **Touching criterion** (step 14): a contact is touching when some point has `sep <= 0` **or**
  `jn !== 0`; a sensor overlap uses the `sep <= 0` half. Speculative manifolds therefore fire
  nothing. Begins are queued in contact-array order; **ends are queued in ascending uid-pair
  order**, not in the previous set's insertion order, so the event stream is a function of the
  state and not of the history — which matters after `loadScene`, where the set is rebuilt from a
  sorted array.
- **Frozen pairs are carried forward** rather than diffed away: a pair whose two bodies are both
  asleep-or-static keeps its touching entry. Without it, falling asleep ends every contact in the
  island (the broadphase drops two-sleeper pairs; step 5 drops no-awake-dynamic pairs) and waking
  re-fires `contactBegin`, re-scoring every contact rule on the pile. See Traps.
- **`wake()` is transitive over the recorded touching set** (iterative, idempotent). Needed for
  the same reason: waking one body of a sleeping pile otherwise leaves a one-sub-step window in
  which an awake body is in contact with a sleeper, and that pair ends and immediately begins.
  `updateSleep` would do the same thing by its mixed-island rule a sub-step later.
- **D002** in `validate.ts`, the single untrusted-input boundary: a non-finite `position` rejects
  the body (there is no honest default for where it was meant to be); `angle`/`velocity`/
  `angularVelocity` are sanitised to the §2 defaults; shapes are shape-checked here only as far as
  needed to keep a `TypeError` out of `makeShape`, whose `RangeError` is caught. Malformed field
  regions are dropped without taking their field (matching `regionContains`'s own choice);
  `pushField`/`pushJoint` throws are caught. Duplicate ids get `#2`, `#3`. Nothing throws out of a
  §2 method, nothing reaches the console, everything lands in `diagnostics()`.
- **D007 wake sources wired**: step-6 new-pair wake; `removeBody`/rule `destroy` (partners
  collected as **uids** before the splice and resolved to indices **after** it, plus the other end
  of every joint that `remapBodyIndices` is about to delete); rule `applyImpulse`; rule
  `setMaterial`; `addJoint` and `remove(jointHandle)` (both ends — the §5 mouse drag); `editBody`
  (the inspector), which additionally wakes everything *touching* the edited body when its pose or
  flags change — dragging the ground out from under a sleeping stack would otherwise leave the
  stack asleep in mid-air.
- **§3** `serialize()`/`loadScene()`: `cx, cy` written directly and never re-derived from
  `BodyState.position`; `state` carries uid, COM, angle, velocities, sleep flag and timer, the
  resolved density/restitution/friction, joint impulses, rule timers, both touching sets, the
  warm-start cache, the PRNG state, the accumulator, the step count, the score and all five
  counters. Body descs are re-emitted in **§2 field order** rather than cloned, so two worlds in
  the same state serialise to the same bytes whatever order their descs were authored in (that is
  what makes `JSON.stringify(a.serialize()) === JSON.stringify(b.serialize())` a legitimate
  assertion). `loadScene` applies the runtime state **after** the joints are created, because
  `addJoint` wakes its ends and would otherwise wake a sleeping jointed body as a side effect of
  loading. Warm-start entries are rebuilt as fresh objects before they reach `importWarmStart`
  (D026) and out-of-range ones are dropped, because `warmStartKey` throws on them by design.
- **`step(dt)`** accumulates whole sub-steps, caps at `WORLD.maxSubSteps`, takes the remainder
  against what was *wanted* so the excess is dropped rather than owed, reports the dropped seconds
  in `diagnostics()`, and clamps the accumulator at 0 (a `wanted * h` product can land a few ULP
  above the accumulator it came from, and a negative accumulator would fail its own validation on
  reload). A re-entrant `step()` from inside a callback is refused and reported. A throw from
  inside a sub-step is caught, recorded in full, and abandons the rest of that call.
- **Handles**: counters stay separate (`f<n>`/`j<n>`/`r<n>`), but the **collision check is shared
  across the three handle tables** — with a per-table check a rule could legally be named `j0`
  beside a joint named `j0` and would be unreachable through `remove()` forever. ADR-008 rejected a
  shared *counter*, which this is not.
- **Two sanctioned extras** on `WorldInternal`, both named in `index.ts`: `diagnostics()` (the
  contract's) and `editBody(id, patch)` — §2 has no body setter at all, so without it `ui-dev`
  would write the store directly and own the D007 wake itself. `createWorldImpl`/`loadSceneImpl`
  are exported to reach them; `createWorld`/`loadScene` keep the contract's `World` return type.

**What is not done**
- **D012's moved-body half is NOT implemented.** The fix is a generation counter on the body
  store, and `src/core/bodies/**` is **not in this task's `allowed:` list** (the boundaries gate
  lists `src/core/bodies/store.ts` as "claimed by another task"), so it was not cheap — it was
  illegal. The operational rule is in force instead and is now mechanically true: `computeAabbs`
  is the 4th statement of `subStep` with no guard in front of it, every sub-step, after any add or
  remove. Two tests cover add-between-steps and remove-between-steps. See `## Requests`.
- `SceneState` does not carry a distance joint's persisted axis (`js.ux/uy`). It is only read when
  the current anchor separation is below `1e-9`, so the round-trip is inexact *only* for a
  zero-length distance joint created with coincident anchors. Contract-shaped fix needed; see
  `## Requests`.
- `stats().contactCount` is 0 for a freshly loaded world until its first `step()`. It is a
  measurement of the last sub-step, not simulation state, so it is deliberately not in `SceneState`.
- No `contactEnd`/`sensorExit` is fired for a pair whose body is destroyed; `bodyRemoved` is the
  event for that. The pair's entries are purged at the removal so no spurious end fires later.

**Numbers**
- **Full-pipeline step time, measured from outside the core** (this machine *is* the §5 target —
  TRAPS, T016 gate — so these are not derated). Dense pile against a floor and two walls:
  - 200 bodies, active (sub-steps 30–300): median **1.41 ms**, p95 1.77 ms, worst 4.07 ms →
    **8.4% of a 16.67 ms frame**.
  - 300 bodies, active: median **1.84 ms**, p95 2.55 ms, worst 4.21 ms → **11.1%** of a frame.
  - Settled (everything asleep): 0.21 ms at 200, 0.33 ms at 300 — the sleep filter at step 5 is
    what buys that, and it is why a median taken over a 900-step run (0.21 ms) overstates the
    budget by 7x. Quote the active figure.
- **Mutation verification: 14 mutants, 13 killed.** M1 contactBegin on manifold existence (2
  tests), M2 fields before `integrateVelocities` (1), M3 no `freezeSleepers` (3), M4 sensors not
  excluded (8), M5 `computeAabbs` only on a count change (20), M6 `serialize` drops warm start (2),
  M7 destroys ascending (1), M8 wake not transitive (2), M9 removal wake on stale pre-splice
  indices (1), M10 `loadScene` re-derives the COM (12), M11 `serialize` drops the touching sets
  (1), M12 no carry-forward of frozen pairs (5), M13 `step(dt)` keeps the capped excess (1).
- **The one survivor, M14 — dropping the awake-island filter on the joint solve — is an
  equivalent mutant, and I measured why.** `updateSleep` re-evaluates an already-sleeping island
  every sub-step and re-zeroes its velocities whenever it is still sleepable, so any joint-induced
  velocity *below* `SLEEP.linearTolerance` (0.05 m/s) is scrubbed within the same sub-step. A soft
  joint hanging at its sag writes well under that: measured 0 maximum velocity-while-asleep over
  1942 sleeping sub-steps with the filter removed. The only joint that could exceed the tolerance
  is a revolute motor, which keeps its body awake and so is never in a sleeping island. The filter
  is kept anyway — it is the contract's "filtering is the pipeline's job", and it is what makes the
  settled step time 0.21 ms.
- Two tests had to be **strengthened** because the first mutation run showed them vacuous: the
  field-order test starts the body at rest (`v*(1-kh)` is 0 either way, so drag-first was
  indistinguishable — it now starts at `v0 = -3`), and the touching-set round-trip saved a pile
  that had already fallen asleep (a sleeping pile has no contacts, so dropping the set entirely
  fired nothing — there is now a second test that saves while the contact is awake).
- 99 new tests in `test/core/world/**`; suite 430 → **529 passing** (+1 pre-existing skip).
- `step(dt)` clamp: `step(1)` at `h = 1/60` wants 60 sub-steps, runs 8, drops 0.8667 s.
- Interval rules first fire on sub-step **31** at `h = 1/60` (the repeated-addition trap), pinned.

**Requests**
- **To the orchestrator / whoever owns `src/core/bodies/**`**: D012's moved-body half needs a
  generation counter bumped by every write to `cx/cy/angle/vx/vy` in `src/core/bodies/store.ts`
  and compared in `findPairs`. It is outside this task's boundary. Note that the pipeline now
  makes the *stale* case unreachable from inside the engine, so the counter's remaining value is
  catching a **caller** (a UI or an oracle) that moves a body between `computeAabbs` and
  `findPairs` — real, but no longer a world-pipeline risk.
- **To the orchestrator (`solver.md`)**: `warmStartJoints(js, s)` should take `(list, from, count)`
  like `solveJointVelocities` does. `freezeSleepers` is a correct workaround, but it expresses
  "undo what you just did" where the signature could express "do not do it". While there: export
  `MAX_UID` from `src/core/solver/warmstart.ts` — `WORLD.maxUid` restates `2**19` because that
  module keeps it private, and two copies of a saturated bound is exactly the D025 hazard.
- **To the orchestrator (`world.md` / ADR-011)**: `SceneState`'s `JointRuntimeState` should carry
  the distance joint's persisted axis (`ux`, `uy`) to close the zero-length-joint round-trip gap
  above. Five fields → seven; I did not add them because `factory/contracts/` is orchestrator-owned.
- **To `ui-dev` (T015)**: use `createWorldImpl`/`loadSceneImpl` (not `createWorld`/`loadScene`) to
  get `diagnostics()` and `editBody()`; pass `clock: () => performance.now()` (ADR-012) or
  `stats().stepTimeMs` is 0 by design; drive the §5 inspector through `editBody`, which validates,
  recomputes mass and wakes — writing the store directly loses all three. The mouse drag joint
  should be a `distance` joint with `stiffness`/`damping` (rigid would fight the solver);
  `addJoint` already wakes both ends.
- **To `invariant-engineer` (T014)**: the D007 oracle is `for (const b of w.bodies()) if (b.asleep)
  expect(b.velocity.x).toBe(0)` — exactly 0, not nearly, because `updateSleep` writes a literal 0.
  Assert it **after every sub-step**, not at the end of a run: the scrubbing described under M14
  erases the evidence a sub-step later.

**Traps**
- **A separation between `2 * BROAD.margin` (0.02 m) and `COLLIDE.speculativeMargin` (0.04 m)
  never reaches the narrowphase at all** for bodies with no relative velocity: the broadphase's
  fattened AABBs do not overlap, so no pair is emitted and no manifold exists. Measured exactly on
  the boundary — a circle resting 0.02 m above a box gives `minY 0.010000000000000018 > maxY 0.01`
  and the pair is dropped by 1.8e-17. Consequences: (1) an oracle or scene test that expects a
  speculative manifold must use a gap under 0.02 m, or give the bodies closing velocity (the sweep
  term `v*h` is what covers the band in the case anti-tunnelling actually cares about); (2) a test
  written at exactly 0.02 m is a coin flip on float rounding.
- **Falling asleep must not end a contact.** A sleeping pile produces no constraints at all — the
  broadphase drops a pair with two sleeping sides, and the pipeline drops a pair with no
  awake-dynamic side (which is what a static floor plus a sleeping box is) — so a naive diff fires
  `contactEnd` for every contact in the pile the moment it settles, and `contactBegin` again when
  it wakes. `07-domino-rules` would re-score every time a pile is nudged. The fix is two halves and
  both are needed: carry forward a pair whose two bodies are both frozen, and make every wake
  transitive over the recorded touching set (otherwise a woken body spends one sub-step in contact
  with a still-sleeping neighbour, which is neither solved nor frozen).
- **`restitution` is `max(ea, eb)`, so a "dead" test floor needs `restitution: 0` on the floor
  *too*.** A ball dropped 0.1 m onto a default-0.2 floor bounces clear and fires a second
  `contactBegin` 4 sub-steps later; two of my event tests were wrong this way before I set it on
  both bodies. Scene authors writing a "no bounce" scene must set it on the ground.
- **`loadScene` must apply the body runtime state after the joints, not with the bodies.**
  `addJoint` wakes both ends by design (D007), so restoring a sleeping jointed body first and
  creating its joint second wakes it as a side effect of loading, and the reloaded world integrates
  a body the saved one had asleep. The cost of that order, stated: `pushJoint` derives its local
  anchors from the pose the *descs* carry, which is why the `localA`/`localB` extensions (which
  overwrite them) are load-bearing rather than decorative.
- **A rejected `addBody`/`addJoint` still consumes its counter value.** `b3` can be missing from a
  world whose next generated id is `b4`. Deliberate: the counters stay a pure function of the call
  sequence rather than of which calls happened to succeed, so two identical call sequences produce
  identical ids whatever the input validity.
- **Handle ids are unique across fields, joints *and* rules** even though the three counters are
  separate, because `remove(handleId)` resolves by string against the three tables in order. A
  supplied id that collides with any of them gets `#2`.
- **`wake()` is O(touching) per call** — it walks the whole touching set per body it visits, so
  waking one body of a 300-body pile is a few hundred thousand comparisons, once. Fine at the rate
  wakes actually happen; do not call it in a loop over all bodies.

**Factory feedback**
- The brief told me to implement D012's generation counter "if it is cheap", and the task
  frontmatter's `allowed:` list does not contain `src/core/bodies/**` — so the cheap/expensive
  question was moot and I spent time working that out. Two of the brief's sentences ("`src/core/
  bodies/` plus the pipeline are both yours") contradict the frontmatter the boundaries gate
  actually enforces. When a brief assigns work in a directory, the `allowed:` list is the thing to
  check it against, and it would cost the orchestrator one grep.
- Worth promoting into the protocol: **a mutant that survives is sometimes a measurement, not a
  gap.** M14 took a probe and a paragraph to establish as an equivalent mutant, and the useful
  output was not "add a test" but the number under M14 above — which is also exactly the advice
  T014's oracle needs. The handoff format has nowhere obvious to put "verified-equivalent mutant",
  so it is under `## Numbers`.

## Gate — attempt 1 — gatekeeper — 2026-12-04T05:25:00Z

**Verdict**: PASS

**Scripts**: `node factory/gates/gate.mjs core-impl --task T012 --only boundaries,seals,constraints,api`
```
GATE_RESULT PASS :: boundaries:PASS seals:PASS constraints:PASS api:PASS
```
- `boundaries` → PASS — 37 files in boundary, 0 unowned, 0 forbidden. 33 files reported
  `claimed by another task`, including `src/core/bodies/store.ts` — which is the evidence for the
  D012 claim below.
- `seals` → PASS — 152 sealed files across 12 tasks intact; `T002: src/core/types.ts changed,
  authorised — claimed by open task T012`. Re-seal T012 after this PASS.
- `constraints` → PASS — 44 core files, no banned deps, no DOM/entropy in core. Three `Object.keys`
  advisories, two of them T012's (`world/serialize.ts`, `world/validate.ts`); I checked both and
  neither is in the step path — `cloneDeep` runs inside `serialize()` and `materialTable` runs at
  `loadScene` construction time, which is what ADR-004 permits and what the code's own comment
  claims. Not a violation.
- `api` → PASS — §2 fixture type-checks clean; **all 11 `PROBE` lines PASS**, `PROBE_TOTAL PASS
  0 failing`, including `determinism-bit-identical` (200 steps, 13 bodies) and
  `serialize-roundtrip-steps-identically` (exact at t0 and after 120 further steps). Ran twice,
  ten minutes apart, identical.

**Scripts I did not run, and why.** `build` is excluded on the orchestrator's instruction: it runs
the whole vitest suite and a `vite build`, and three tasks are mid-flight in `scenes/**`,
`test/oracle/**` + `test/core/solver/**`, and `src/app/**` + `index.html`. Per §4a that is a verdict
about the tree, not about this task. **So this PASS does not cover `build`.** What I could attribute
I ran: `vitest run test/core/world` at HEAD → **9 files, 99 passed**, confirming the handoff's test
count. The orchestrator's full-set result taken on a quiet tree immediately after handoff
(`boundaries:PASS seals:PASS constraints:PASS api:PASS build:PASS`, `529 passed | 1 skipped`) is
cited as its evidence, not mine.

**Acceptance note, not attributable to the implementer**: this task's Acceptance says "All 13
runtime-probe checks pass". `factory/gates/fixtures/runtime-probe.ts` contains **11** checks. The
handoff says 11 and is right; the acceptance line is stale and should be corrected to 11.

### 1. The exact §3 round-trip — the hardest requirement — verified beyond the probe

I did not take the probe's word for it. Built the adversarial case the brief asked for: a world
mid-flight holding **a sleeping island (8 of 10 bodies asleep), a destroyed body (11 added, 1
removed by a contact rule), three fired rules (score 10, one mid-interval timer), an off-centre
polygon** whose point list is not centred on its own centroid, a traversed sensor, and a soft
distance joint with live accumulated impulses. Round-tripped through `JSON.parse(JSON.stringify())`
and stepped both worlds 300 times, comparing every sub-step.

- `bodies()` (position, angle, velocity, angular velocity, asleep, mass, inertia, tags),
  `score()` and `stats().steps` — **identical at t0 and at every one of 300 further sub-steps**.
- `JSON.stringify(serialize())` is **byte-identical** at t0 and after 300 steps, so serialize is
  idempotent across the round-trip, not merely equivalent.
- Checked individually that `state` carries all of it: the warm-start cache, both the `touching`
  and `sensing` sets, the accumulator, the rng state, the rule timers and the score. Each has a
  mutant below, and each mutant changes behaviour.

**One defect found here (D-T012-A, minor).** `loadScene` leaves a `bodyAdded` event **queued** for
every body it loads. Nothing flushes during load, so they are dispatched on the loaded world's
**first `step()`**. A listener attached after `loadScene` therefore receives N spurious
`bodyAdded` events for bodies that already existed, and the original world — which flushed its own
adds long before the save point — fires none. Repro: a 5-body pile, 240 steps, round-trip, attach
listeners to all eight events, step both once → original 0 events, reload 5 × `bodyAdded`.
State, score and serialized bytes are unaffected; with that burst filtered out the two event
streams are identical over 300 steps. Severity low, but it is a §2-observable asymmetry in the
round-trip and `ui-dev` (T015) will hit it the moment it maintains a render list from
`bodyAdded`/`bodyRemoved` instead of from `bodies()`. Not a blocker: nothing in §2, §3 or the
contract's invariant list promises event-stream parity, and `bodies()`/`score()`/stepping — which
they do promise — are exact.

### 2. `contactBegin` fires on touching, not on manifold existence — verified, including the trap

The trap is real and I built around it. Measurements:
- gap **0.015 m** (inside `2 * BROAD.margin`, inside `COLLIDE.speculativeMargin`): the pair reaches
  the narrowphase and `stats().contactCount === 1` — a genuine positive-`sep`, zero-impulse
  manifold exists — and **`contactBegin` fires 0 times**. Stepped on, it fires exactly once, at
  sub-step **3**, when the body has actually arrived.
- gap **0.03 m** (the 0.02–0.04 dead band): `contactCount === 0`. The band is dead, as the handoff
  says — a test written there would prove nothing.
- a body falling at **8 m/s** through the band: `contactBegin` fires at y = 0.216541, i.e. below the
  surface at 0.25, not while separated.
- `sensorEnter` uses the same discipline: a 0.015 m speculative sensor manifold between two static
  bodies fires nothing.

### 3. D007 — no body asleep with non-zero velocity

Asserted **after every sub-step** (per the handoff's own advice — `updateSleep` scrubs the evidence
one sub-step later), over seven scenarios covering every wake source the handoff claims:
new broadphase pair against a sleeper, `removeBody` under a sleeping stack, rule `applyImpulse`,
rule `setMaterial`, rule `destroy`, `addJoint`, `remove(jointHandle)`, `editBody` on the body and
on the ground beneath it, and a 25-body / 600-sub-step mixed run with a drag field. **No violation
in any of them.** `addJoint` and `remove(joint)` both wake both ends; `editBody` on the ground
wakes the whole stack above it.

**The index re-look-up after `removeBodyAt` is correct, and I built the discriminator that proves
it rather than accepting a test that cannot fail.** Two sleeping 3-box stacks 12 m apart, store
indices 1–3 and 4–6; remove the **bottom of the left stack** so every index at or above 1 shifts
down. Result: the two left survivors wake, **the three right-stack bodies stay asleep**. A cached
pre-splice index would have woken the right stack and left a left-stack box asleep in mid-air —
and the mutant that does exactly that (M9) is killed by the suite.

### 4. D002 — pose validation and duplicate ids: no throw, no console output

I replaced all six `console` methods for the whole run and counted. **Zero console lines.**
Nothing threw across 17 hostile §2 calls (`addBody(null)`, `addJoint({})`, `step('1')`,
`on('emit', null)`, `remove(undefined)`, …), a scene with nine malformed body entries, a malformed
field, joint and rule list, a non-object material, and a `state` block with `steps: -1`,
`score: NaN`, `accumulator: -5`, `rng: NaN`, `bodies: 'nope'` and an out-of-range warm-start entry.
- `{ position: { x: NaN } }` → `addBody` returns `''`, the store is untouched, diagnostic
  `body (unnamed) has a non-finite position; skipped`.
- a NaN `angle`/`velocity`/`angularVelocity` alone is **sanitised to the §2 default**, not rejected
  — correct per the contract's reject/sanitise division.
- duplicate ids → `dup`, `dup#2`, `dup#3`; 3 bodies, 3 distinct ids, `getBody` resolves each to the
  right body, two `already taken` diagnostics. Same through `loadScene`.
- the garbage scene loaded 2 bodies, logged **18 diagnostics**, stepped 90 times with every body
  finite, `stats().steps === 90` (the negative `state.steps` was refused), and `serialize()` emitted
  **no JSON `null`** — which is the D002 failure mode itself.
- a throwing listener is caught, reported with its message, and its peer still ran.

### 5. All eight `EventName`s and all six `RuleAction`s

Each event checked individually with its payload. `contactBegin`: `a`/`b` in manifold
(lower-index-first) order, unit normal pointing `a → b` (+Y for a ball on the ground), point on the
surface, `impulse` 0.95808 > 0. `contactEnd`: same ordering, **no `impulse` field** — the contract
says `contactBegin` only. `sensorEnter`/`sensorExit`: exactly one each per traverse, in both
directions (down at 46/50, up at 107/110), unit normal, contact point present.
`bodyAdded`/`bodyRemoved` carry the id, and **nothing dispatches outside `flush()`** — `addBody`
queues and the listener sees nothing until `step()`. `ruleFired` carries `ruleId` and its body
ids; a free `RuleDesc.id` *is* the handle id.

All six actions have an effect observable through the public surface: `score` 0 → 5; `emit` with
`name: 'boom'`; `spawn` → a `bodyAdded` for `spawned` and `getBody('spawned')` live; `destroy` →
`bodyRemoved` and `getBody` undefined; `applyImpulse` → bounced to y = 165.95 from y = 1;
`setMaterial` → restitution 0 → 0.9, friction 0.8 → 0, mass 0.250 → 0.750 (density recomputed) and
a trajectory that slides to x = 26.45 instead of 8.36. An unknown material leaves the body
unchanged and is reported, as `rules.md` requires. Interval rules first fire at sub-step **31** and
then every 30 — the repeated-addition figure the handoff pinned.

**Note for `scene-author` / `spec-auditor`, not a defect.** `setMaterial` goes through
`resolveMaterial`, whose precedence is body-override → material → default. So a body that declares
its own `friction`/`restitution`/`density` keeps them and `setMaterial` is a **partial no-op** on it.
My first test was vacuous for exactly this reason. `rules.md` line 81 says "through
`resolveMaterial`", so the implementation is conformant and the surprise is in the contract — but a
scene whose "hit → setMaterial ice" does nothing will look like an engine bug.

### 6. Sensors

The strongest statement available, and it holds: a world with a sensor the falling bodies traverse
is **bit-identical over 400 sub-steps** to the same world with the sensor absent — so a sensor
exerts no contact impulse at all, not merely a small one. A **dynamic** sensor has finite mass
(0.16), accelerates under gravity and falls straight through a static floor to y = −17.78. A
sensor overlap — including sensor-vs-sensor and a body dead centre inside one — produces
`contactCount === 0` and fires zero `contactBegin`/`contactEnd`. Falling asleep inside a sensor
fires no `sensorExit`, the `sensing` set serialises, and a reloaded world re-fires nothing.

### 7. Mutation sweep — 47 mutants, in a copy outside the repo

`rsync`-style copy at `scratchpad/work` with `node_modules` symlinked; one patch applied per run,
source restored from `.bak` between runs, kill criterion = `vitest run test/core/world` **or** the
§2 runtime probe going red. **The working tree was never mutated**; `git status` is clean and the
scoped gates were re-run green afterwards.

**36 in the first two rounds: 30 killed.** All six candidates the orchestrator named are killed —
`serialize` dropping the warm-start cache, dropping `touching`, `contactBegin` on manifold
existence, `computeAabbs` only on a count change, a cached body index across a removal, and
applying body runtime state before the joints. Also killed: fields before `integrateVelocities`,
no `freezeSleepers`, sensors not excluded at step 5, destroys ascending, non-transitive `wake`,
`loadScene` re-deriving the COM, no carry-forward of frozen pairs, `step(dt)` keeping the capped
excess, dropping the sensing set / accumulator / rng / score / sleep timers / asleep flag / id
counters / step count / resolved material numbers, per-table handle collision checks, no
re-entrancy guard, pose validation removed, duplicate ids allowed, the `applyImpulse` and
`addJoint` wakes removed, `step()` touching the accumulator, the bus not detaching its queue,
`bodies()` sorted by id, and the narrowphase losing its awake-dynamic filter.

**A correction to my own first round.** My initial "apply body state before the joints" mutant
*survived*, and it was a bad mutant: I inserted an early pass while leaving the correct late pass
in place, which overwrote it. Moved properly (`M26b`), it is **killed by the suite**. The handoff's
load-order decision is covered.

**Seven real coverage gaps.** In every one the implementation is **correct** and the mutant produces
a genuinely different observable outcome — so these are missing tests, not missing code. Each is
caught by a probe I wrote, which is how I separated them from equivalent mutants:

| Mutant | What the mutant does | Measured consequence |
|---|---|---|
| `serialize` drops `ruleTimers` | timers emit as 0 | a mid-interval rule reloads with a fresh timer: fires at +31 instead of +6 and +36 → **score divergence**, ADR-011's named failure |
| `serialize` drops all five joint impulses | `jointState` all zeros | jointed world diverges on **the first step** after the load |
| `queueDestroy` loses its dedupe | duplicate index in the queue | two rules destroying one body remove **two bodies** — verified: `b1` *and* bystander `b2`, with `b2` entirely innocent |
| `contactEnd` in insertion order | `ended.reverse()` | end order becomes a function of history, not state: `b0/b5 … b0/b1` where the real code gives ascending `b0/b1 … b0/b5` |
| `diagnostics()` returns the live array | no `.slice()` | a caller clearing the returned array wipes the world's own record |
| unsubscribe compacts mid-dispatch | `compact()` during `flush()` | a **self**-unsubscribing listener makes the loop skip its peer: `A,C,B,C` instead of `A,B,C,B,C` |
| `flush()` before the rules | events dispatched mid-sub-step | a `contactBegin` callback observes score 0 instead of 1 — it runs before step 15, which the contract forbids |

Nothing here is urgent and none of it is wrong code. It belongs in `invariant-engineer`'s T014
brief, and the destroy-dedupe one is the only one I would call load-bearing: one unguarded line
away from silently destroying the wrong body.

**Three verified-equivalent mutants — measurements, not gaps.**
- **M14, the awake-island joint filter.** The handoff's claim is independently confirmed and
  **extended**: I removed the filter from the **position** pass as well, which the handoff did not
  examine and where `updateSleep` cannot scrub the evidence because the pseudo-position pass writes
  position directly. Over four configurations — a soft joint at its sag (asleep from sub-step 189),
  a rigid world-anchored joint with an unsatisfiable rest length (asleep from 34), a rigid joint
  between two dynamic bodies, and the same walled in — **drift 0 and max |v| 0 over up to 3000
  sleeping sub-steps**, with the filter removed from the velocity pass, the position pass, and both.
  The structural reason, which the handoff did not state: a joint drives its residual to ~0 long
  before its island can sleep, because the residual itself keeps the bodies moving and resets the
  0.5 s sleep timer — so by the time an island is asleep both passes are no-ops on it. The filter's
  value is the settled step time, exactly as the handoff argued, not correctness.
- **D026's defensive warm-start copy in `loadScene`.** Aliasing the parsed entries instead of
  copying them is unobservable through §2, because `importWarmStart` does copy today. I confirmed
  the property it protects holds: stepping a loaded world 90 times leaves the caller's `Scene`
  object (8 warm-start entries) **byte-identical**. The defence is correct and cannot be tested from
  outside; T014's assertion inside `warmstart.ts` is the right place, as planned.
- dropping `jAxial` alone (as opposed to all five joint impulses).

### 8. Honesty audit — every verifiable claim verified

- `src/core/types.ts` is a **pure append**: `git diff <base> -- src/core/types.ts` has **0 deletion
  lines**. `World` added, `Scene` imported, not duplicated.
- **D012's moved-body half is genuinely absent** (`grep` for a generation counter in
  `src/core/bodies/store.ts` and `src/core/broadphase/sap.ts`: nothing) and the reason given is
  correct — `allowed:` contains only `types.ts`, `index.ts`, `world/**`, `events/**`,
  `test/core/world/**`, and the boundaries gate reports `src/core/bodies/store.ts` as claimed by
  another task. **The brief's "`src/core/bodies/` plus the pipeline are both yours" contradicts the
  frontmatter the gate enforces.** The implementer is right and the factory feedback is valid.
  The operational rule is in force and mechanically true: `computeAabbs` is an unguarded statement
  in `subStep`, every sub-step, and the mutant that guards it is killed by 20 tests.
- the zero-length distance-joint gap is real and **bounded exactly as described**:
  `src/core/joints/solve.ts` has `MIN_AXIS_LENGTH = 1e-9` and reuses the stored axis below it, so
  `js.ux/uy` are inexact across a round-trip only for a coincident-anchor distance joint.
- `stats().contactCount` on a freshly loaded world: original **1**, loaded **0**, 1 after one step
  — as declared, and correctly argued as a measurement rather than state.
- destroying a body in contact fires **`bodyRemoved` only**, no `contactEnd`/`sensorExit`.
- `step(1)` at h = 1/60 drops **0.8666666666666667 s** — the handoff's 0.8667.
- interval rules first fire at sub-step **31**.
- **no `TODO`, `FIXME`, stub, placeholder or "for now"** anywhere in the task's paths; the only two
  `stub` matches are comments saying `stepTimeMs: 0` is *not* one. No bare numbers in the pipeline.
- `stats().stepTimeMs` is **exactly 0** with no clock and 0.0071 ms with
  `clock: () => performance.now()` — ADR-012 honoured in both directions.
- **the mutation table is accurate.** All 13 mutants the handoff reports as killed I reproduced as
  killed; its one reported survivor I reproduced as surviving, and then went further on it.
- **step time re-measured from outside the core**, dense pile against a floor and two walls, median
  over sub-steps 30–300: **200 bodies 1.01 ms** (p95 1.25, worst 3.36, 6.1% of a frame), **300
  bodies 1.88 ms** (p95 2.17, worst 4.82, 11.3% of a frame); settled 0.09 / 0.16 ms. My pile
  geometry is not theirs, so these are not like-for-like, but they land in the same place and the
  handoff's figures are the **more conservative** of the two. Nothing is over-claimed.

### 9. One design note, no action required

`src/core/world/pipeline.ts` holds `awakeIsland` as a **module-level `let`**, so every world in the
process shares one buffer. It is fully rewritten for `[0, islands.count)` at the top of
`buildIslandsForStep` before anything reads it, so it is correct today, and I verified that rather
than assuming it: three worlds of very different sizes (2 bodies + 1 joint, and 121 bodies +
60 joints) interleaved over 400 sub-steps are **bit-identical** to stepping each alone. Still, it is
world state living outside the world, and the only thing standing between it and a cross-world
determinism bug is that one assignment loop. The `step()` re-entrancy guard already blocks the
obvious path. Worth moving into `WorldState` the next time this file is open; not worth a send-back.

**Why PASS.** Every script I can attribute is green, including the `api` gate's 11 probe checks. The
single hardest requirement in the core — the exact §3 round-trip — holds under an adversarial case
the probe does not build, bit-identically and byte-identically over 300 further steps. The three
assigned defects are each verified with a discriminator that can fail, not with a test that cannot.
All eight events, all six rule actions, the speculative-contact criterion and the sensor exclusion
are verified individually. There is no stub, no `TODO`, and no claim in the handoff I could not
confirm — including the one it reported as a survivor, which I confirmed as equivalent and then
extended. The one new defect is a queued-event asymmetry with no effect on state, score or bytes.

**Carry forward:**
1. **D-T012-A** → `DEFECTS.md`, severity low: `loadScene` leaves `bodyAdded` queued for every
   loaded body. Addressed to whoever next opens `src/core/world/scene.ts`; `ui-dev` should build
   its render list from `bodies()` and treat events as deltas thereafter.
2. **The seven coverage gaps** → `invariant-engineer`, T014. The destroy-dedupe one first.
3. **The Acceptance line** says 13 probe checks; the fixture has 11. Orchestrator to correct.
4. **`setMaterial` vs body overrides** → `spec-auditor` / `scene-author`: conformant to `rules.md`,
   surprising in practice, worth one line in the scene-authoring notes.
5. Re-seal: `node factory/bin/seal.mjs T012 --note "gatekeeper PASS attempt 1"`.
6. The handoff's three `## Requests` (a list parameter on `warmStartJoints`, exporting `MAX_UID`,
   `ux`/`uy` in `JointRuntimeState`) are all sound and all outside this task's boundary.

## Orchestrator note — T012 — PASS accepted; one correction to my own brief

**PASS accepted.** The gate did what I asked and more: it built the adversarial round-trip case the
probe does not construct — a world mid-flight with a sleeping island, a destroyed body, a fired
rule and an off-centre polygon — and confirmed §3 holds bit-identically *and* byte-identically over
300 further steps. All six mutants I named as candidates were killed. 36 mutants, 30 killed.

**My error, corrected above:** the acceptance list said "all 13 runtime-probe checks" and the
fixture has 11. I wrote the number from memory rather than counting. Fixed in the list; harmless
here because the gate read the actual output, but it is the same class of mistake as the D016 entry
that cited another document instead of transcribing it.

Carry-forwards routed, none absorbed:
- **D031** — the seven coverage gaps → **T019**, with the `queueDestroy` dedupe one first. That is
  the only load-bearing one: one unguarded line from two rules destroying one body removing *two*,
  including an innocent bystander. I am not adding these to T014 mid-flight; it has already been
  amended twice and has enough.
- **D030** — `loadScene` leaving `bodyAdded` queued → carried into the UI notes. `ui-dev` should
  build its render list from `bodies()` and treat events as deltas.
- The three `## Requests` (a list parameter on `warmStartJoints`, exporting `MAX_UID`, `ux`/`uy` in
  `JointRuntimeState`) are sound and outside this task's boundary; folded into T017's scope note
  since that task is already opening these files.
- The `setMaterial`-vs-body-overrides surprise → `spec-auditor` and the scene-authoring notes.
