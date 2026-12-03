---
id: T001
title: Core decomposition and interface contracts
stage: design
owner: core-architect
status: ready
attempt: 1
budget: 2
allowed:
  - factory/contracts/**
  - factory/decisions/**
forbidden: []
depends_on: []
contracts: []
---

## Brief

Cut `src/core/` into module seams and write one contract per seam, so that four implementers
working in parallel produce code that composes. Also write the ADRs for the cross-cutting
decisions nobody should later relitigate.

Read `SPEC.md` §1-§4 and `factory/decisions/ADR-001-stack-and-scope.md` (the committed scope)
before you start. The §2 public surface is fixed and transcribed at
`factory/gates/fixtures/api.conformance.ts` — that file is the measuring instrument and is
factory-owned, so read it but do not edit it.

### Coverage required

The contract set must collectively cover every §4 MUST, plus these committed §4 SHOULDs:
revolute joint with motor and limits, anti-tunnelling, warm starting, island-based solving,
and sleeping (ADR-001 declines the §4 exemption for sleeping, so it needs a real mechanism).

Treat as stretch — give them a named home in some contract's `## Out of scope` or a one-line
hook, but do not design them in detail: composite bodies, one-way platforms, conveyor surfaces,
buoyancy regions, raycast, time scaling.

### Sizing constraint

Aim for **6-10 contracts**. Each must be independently implementable by one agent in one sitting
and must not exceed ~120 lines. Ownership globs must be **disjoint** — the `contracts` gate fails
on overlap, because two contracts owning `src/core/collide/**` is how two agents end up writing
the same module. The dependency graph between contracts must be acyclic; the gate checks that too.

### Decisions I need you to make and record as ADRs

Solver family and why. Timestep/accumulator semantics for `step(dt)` with an explicit `dt`
(§2 requires determinism either way — pick accumulate-whole-substeps or document the choice).
Determinism strategy: the seeded PRNG, and the *named ordering* for contact solve order, island
membership and body iteration. Broadphase algorithm. Sleep policy. Island construction. The
id-allocation scheme (ids must be deterministic and stable across serialise round-trips).
Storage layout — ADR-001 and your own preamble both push toward flat index-addressed arrays.

### Things that will bite if you leave them implicit

State these explicitly in `## Conventions` on the relevant contract, because they are the
conventions that get silently inverted between two modules:
- contact normal direction (§2 `SimEvent` says `a -> b`) and whether penetration depth is positive
- polygon winding (§2 says convex, counter-clockwise) and how boxes become polygons
- joint anchors: §2 says world coordinates *as of the moment the joint is created* — so what is
  stored, and what `serialize()` round-trips
- `Infinity` mass/inertia for static bodies vs zero inverse mass, and the `0 * Infinity` trap
- how `material` + per-body `density`/`restitution`/`friction` overrides resolve, and what
  happens when a named material is missing
- sensors: §2 says they detect but never collide, so where in the pipeline they are excluded

## Acceptance

- [ ] `node factory/gates/gate.mjs design --task T001` exits 0 (sections present, ownership
      disjoint, DAG acyclic)
- [ ] Between 6 and 10 contracts in `factory/contracts/`, each under ~120 lines
- [ ] Every §4 MUST item is traceable to exactly one contract; state the mapping in your handoff
      as a table so I can fan out from it directly
- [ ] Every committed §4 SHOULD from ADR-001 has an owning contract
- [ ] ADRs exist for: solver family, `step(dt)` semantics, determinism/ordering, broadphase,
      sleep policy, islands, id allocation, storage layout
- [ ] Each contract's `## Exports` gives exact TypeScript signatures — an implementer never has
      to invent a name
- [ ] The six "things that will bite" conventions above are each stated explicitly somewhere, and
      your handoff says which contract states each one

## Handoff — core-architect — 2026-12-04T00:00:00Z

**Result**: DONE

**Gates**: `GATE_RESULT PASS :: contracts:PASS` — `10 contract(s), sections complete, ownership
disjoint, DAG acyclic`. Also ran `--only boundaries`: `PASS, 20 changed file(s), all within
boundary`.

**Files touched**:
`factory/contracts/{foundation,bodies,broadphase,collide,islands,joints,solver,fields,rules,world}.md`,
`factory/decisions/ADR-{002..011}-*.md`

**What I did**:
- Cut `src/core/` into 10 seams with disjoint ownership globs and an acyclic DAG whose single
  sink is `world.md`. Line counts: 91, 94, 105, 107, 111, 123, 125, 128, 129, 135 (mean 115).
- Made the narrowphase pure (shapes + transforms in, manifold out, no world state), so the
  invariant-engineer can test circle/circle, circle/polygon and polygon/polygon standalone.
- Broke the would-be world↔rules cycle by declaring `RuleContext` in `rules.md` and having the
  world implement it; rules therefore depend only on foundation + bodies.
- Fixed the **sub-step pipeline as 17 numbered steps** in `world.md` Conventions, because with a
  Gauss-Seidel solver the order is the result.
- Named every ordering determinism depends on in ADR-004 as a table (body iteration, pair order,
  contact solve order, island numbering, joint order, field order, rule order, event dispatch,
  warm-start serialisation).
- Chose **order-preserving splice removal** over swap-with-last (ADR-009). This is the keystone:
  index order == creation order == `serialize()` order == `loadScene()` order, which is what
  makes the §3 bit-exact round-trip reachable at all.
- Resolved the §3-vs-exactness contradiction with ADR-011: `serialize()` emits the §3 format
  *plus* an optional `state` block of exact doubles; `loadScene` prefers it when present, so the
  eight hand-authored benchmark scenes stay valid.
- Wrote 10 ADRs covering all eight decisions the brief named, plus anti-tunnelling and
  serialisation because both are cross-cutting and would otherwise be relitigated per module.

### §4 MUST → owning contract

| §4 MUST item | Owning contract | Notes |
|---|---|---|
| Fixed-timestep integration | `world.md` | accumulator + sub-step pipeline; ADR-003 |
| Gravity | `bodies.md` | `integrateVelocities`; gravity is *not* a field |
| mass / invMass / inertia / invInertia | `bodies.md` | `Infinity` reported, `0` used in the step path |
| Static and dynamic bodies | `bodies.md` | `BodyFlag.Static`; never integrated |
| Shapes: circle, box, convex polygon | `foundation.md` | `makeShape`; box → CCW polygon |
| Broadphase | `broadphase.md` | stateless sort-and-sweep; ADR-005 |
| Narrowphase circle–circle | `collide.md` | |
| Narrowphase circle–polygon | `collide.md` | |
| Narrowphase polygon–polygon | `collide.md` | SAT + incident-edge clipping |
| Manifolds: normals, depths, 1–2 points | `collide.md` | signed `sep`, normal A→B |
| Impulse contact resolution, restitution | `solver.md` | sequential impulses; ADR-002 |
| Coulomb friction (static + dynamic) | `solver.md` | one cone, `|jt| <= mu*jn` |
| Penetration correction, no sink/jitter | `solver.md` | pseudo-velocity position pass |
| Rotational dynamics, torque, rolling | `bodies.md` + `solver.md` | `applyImpulseAt` / tangent impulses |
| Resting bodies stay at rest | `islands.md` | per-island sleep; ADR-006 |
| Materials + per-body overrides | `bodies.md` | `resolveMaterial`, per-field precedence |
| Force fields: uniform, radial, drag | `fields.md` | |
| Field regions (all / aabb / circle) | `fields.md` | `regionContains`, tested at the COM |
| Sensors: events, never collide | `world.md` | excluded at pipeline step 5 only |
| Interaction rules, all six actions | `rules.md` | destroy/spawn queued, not immediate |
| `ruleFired` firing + action application | `rules.md` | via `RuleContext` |
| Distance joint, rigid and soft | `joints.md` | separate code paths; exact soft formula given |
| `serialize` / `loadScene` exact round-trip | `world.md` | `SceneState`; ADR-011 |
| Event bus, every `EventName` | `world.md` | `src/core/events/bus.ts`, flush per sub-step |

### Committed §4 SHOULD → owning contract

| Item | Owner |
|---|---|
| Revolute joint with motor and limits | `joints.md` |
| Anti-tunnelling | `broadphase.md` (swept AABB) + `collide.md` (speculative manifold) + `solver.md` (`sep/h` bias); ADR-010 |
| Warm starting | `solver.md` (cache + `exportWarmStart`) |
| Island-based solving | `islands.md`; ADR-007 |
| Sleeping (ADR-001 declines the exemption) | `islands.md`; ADR-006 |
| Ten-box stack standing and still | `solver.md` tuning + `islands.md` sleep (the measurable target for solver-surgeon) |

### The six "will bite" conventions → where each is stated

| Convention | Stated in |
|---|---|
| Contact normal direction (a→b) and the sign of penetration | `collide.md` Conventions (signed `sep`, negative = overlap) + restated in `world.md` for `SimEvent.normal` |
| Polygon winding (CCW) and box→polygon | `foundation.md` Conventions (exact vertex order, right-perpendicular normal) |
| Joint anchors: world at creation, what is stored, what round-trips | `joints.md` Conventions ("Anchors in, anchors out") + ADR-011 |
| `Infinity` mass vs zero inverse mass, the `0 * Infinity` trap | `bodies.md` Conventions (first bullet) + `solver.md` Invariants |
| Material + override resolution, missing material | `bodies.md` Conventions (per-field precedence; missing → defaults + `diagnostics()`) |
| Sensors: where they are excluded | `world.md` Conventions ("excluded at step 5 and nowhere else") + `solver.md` Out of scope |

### Stretch items with a named home

composite bodies → `bodies.md` + `foundation.md` Out of scope · one-way platforms and conveyor
surfaces → `solver.md` Out of scope (`tangentSpeed`, normal filter) · buoyancy → `fields.md`
Out of scope (fourth field kind) · raycast → `collide.md` + `foundation.md` Out of scope ·
time scaling → `world.md` Out of scope (scale `dt`, never `h`) · collision layers/masks →
`broadphase.md` Out of scope.

**What is not done**:
- No implementation exists. `src/` is still empty; `constraints`, `api` and `build` gates cannot
  pass yet and I did not run them.
- The eight benchmark scenes have no contract. They are `scene-author`'s deliverable against the
  §2 API, not a `src/core/` seam, so I deliberately left them out of the contract set.
- Solver and sleep constants are *starting points*, not tuned values. Nobody has run a stack.
- The §2 types are specified as "a verbatim transcription of §2" rather than retyped into
  `foundation.md`; the measuring instrument is `factory/gates/fixtures/api.conformance.ts`, and
  duplicating 90 lines of §2 into a contract would create a second source of truth that could
  drift from it.

**Numbers** (all in the `tuning.ts` file named beside them; starting values, not measurements):
- `src/core/solver/tuning.ts`: velocityIterations 8, positionIterations 3, baumgarte 0.2,
  linearSlop 0.005 m, maxLinearCorrection 0.2 m, restitutionThreshold 0.5 m/s
- `src/core/islands/tuning.ts`: linearTolerance 0.05 m/s, angularTolerance 0.05 rad/s,
  timeToSleep 0.5 s
- `src/core/collide/tuning.ts`: speculativeMargin 0.04 m, linearSlop 0.005 m (must equal the
  solver's)
- `src/core/broadphase/tuning.ts`: margin 0.01 m, sweepFactor 1.0, maxPairs 65536
- `src/core/fields/tuning.ts`: minRadius 1e-3 m, maxDragFactor 1.0
- Pipeline constants: `MAX_SUBSTEPS` 8 per `step(dt)` call; combination rules
  `friction = sqrt(fa*fb)`, `restitution = max(ea, eb)`
- Bit-packing limits that are *not* tunable: body `uid < 2**19`, manifold `fid < 2**13`
  (6 bits reference feature, 6 bits incident feature, 1 flip bit), so polygons are capped at
  64 vertices. Warm-start key `ua * 2**32 + ub * 2**13 + fid < 2**52`, exact as a double.

**Requests**:
- **To the orchestrator**: `WorldStats.stepTimeMs` (§2) needs a clock, and the `constraints`
  gate bans `performance.now`/`Date.now` in `src/core` (§1.4), correctly. I resolved it with an
  optional `WorldOptions.clock?: () => number` extension that defaults to `() => 0`. This needs
  your assent, because it means `stats().stepTimeMs` is `0` in bare Node and in the oracle, and
  the number the §5 debug overlay shows comes from the UI's injected clock. The alternative —
  letting the core call `performance.now` — is a §1.4 violation, so I did not take it.
- **To `ui-dev`**: pass `clock: () => performance.now()` into `createWorld`/`loadScene`, or the
  §5 MUST "step time in ms" overlay reads 0. Also: the drag constraint is a `revolute` joint
  built through the §2 API — no new joint kind, and `joints.md` says so.
- **To `scene-author`**: hand-authored scenes must have **no** `state` block. `06-attractor`
  needs `falloff: 'inverseSquare'`, and `fields.md` fixes the magnitudes as `strength`,
  `strength/r` and `strength/r²`, so the orbit radii follow from that and not from taste.
- **To `invariant-engineer`**: the Invariants sections are written as checkable propositions on
  purpose. The two that will catch the most: `uid[i] < uid[i+1]` after any add/remove sequence,
  and a brute-force O(n²) reference for the broadphase demanding pair *order* equality, not just
  set equality.

**Traps**:
- **`Infinity * 0 = NaN`.** The single most likely way to kill this engine. One `mass * x` in the
  step path with a static body poisons every body it touches within one step, and the symptom
  (everything vanishes) looks nothing like the cause. `bodies.md` forbids `mass` in the step path
  outright; there is no legitimate exception.
- **Swap-with-last removal.** It is the obvious optimisation, it passes every unit test, and it
  breaks the §3 round-trip in a way that only shows up after a body has been destroyed *and* the
  scene has been saved and reloaded. ADR-009 forbids it. Expect at least one implementer to
  reach for it anyway.
- **The reference-face flip.** In polygon–polygon SAT, when the two candidate separations are
  nearly equal the reference face alternates between frames, the feature ids change, warm
  starting resets every step, and a stack jitters for no visible reason. `collide.md` requires
  the `0.1 * linearSlop` bias towards keeping A's face. Do not drop it as a micro-optimisation.
- **Speculative contacts are not touches.** A manifold exists up to 0.04 m of separation
  (ADR-010). Firing `contactBegin` on manifold existence makes `07-domino-rules` score early and
  makes `05-newtons-cradle` fire five events before anything collides. `world.md` step 14 states
  the touching criterion.
- **`serialize()` forgetting the warm-start cache or the touching sets** passes the naive
  round-trip test (positions match at t0) and fails the conformance probe 120 steps later. The
  probe at `factory/gates/fixtures/runtime-probe.ts` already tests exactly this; read it before
  implementing `serialize`.
- **Typed-array reallocation.** `addBody` can grow and therefore replace every typed array in
  the store. Caching `const cx = store.cx` across an `addBody` silently writes into the old
  buffer. ADR-009 states it; it will still happen once.
- **Sorting pairs.** The sweep emits pairs in `minX` order, which is *not* ascending `(a, b)`.
  The re-sort in `broadphase.md` is contract, not polish — without it the contact solve order
  depends on body positions and two logically identical worlds can diverge.
- The §2 `BodyState.position` is the body **origin**, not the centre of mass, and they differ
  only for an off-centre polygon. That is the one case where a careless `position = cx` is right
  99% of the time and wrong in `03-ramp-friction` if a ramp is authored as an off-centre triangle.

**Factory feedback**:
- The `contracts` gate checks sections, ownership disjointness and the DAG — but not line count,
  which is the one sizing rule the brief states as a number ("~120 lines"). I trimmed `world.md`
  from 163 to 135 by hand and had no mechanical signal; a two-line check in `contracts.mjs`
  (warn over 120, fail over 160) would have told me immediately, and would stop the next
  architect from shipping a 300-line contract that passes green. Related: the gate's ownership
  extraction takes *any* backticked token containing `/` from the Ownership section, so a path
  mentioned in prose there becomes a phantom glob. It cost me nothing because I knew to avoid
  it, but it is a trap for a contract-change task.

## Orchestrator review — T001 — accepted, no gatekeeper gate

Design-stage tasks route to me rather than to the `gatekeeper` (PROTOCOL §3) because I am the
consumer of the artifact — I fan out from the mapping table, so a gate that passed it without me
reading it would be theatre. Verified independently: `GATE_RESULT PASS :: contracts:PASS`.
Spot-read `collide.md` and `world.md` in full; the signed-separation convention, the A→B normal
and the 17-step pipeline are stated unambiguously enough to implement against.

**Requests answered:**
- `WorldOptions.clock` — **accepted**, see `factory/decisions/ADR-012-step-time-clock.md`. Added
  the rule that every caller outside the core injects a real clock, which makes the restriction
  free rather than merely tolerable.
- Factory feedback — **both applied**, see `factory/CHANGELOG.md`. The line-count check now fails
  over 160 lines and the phantom-glob extraction is fixed.
- The four `Requests` addressed to other roles are carried into their briefs verbatim rather than
  left in this file, since PROTOCOL §1 says an agent only reads its own task file.

**One disagreement, recorded:** the handoff says the §2 types are deliberately *not* retyped into
`foundation.md` to avoid a second source of truth. I agree, but it means an implementer of
`foundation.md` must read `SPEC.md` §2 and the conformance fixture directly. That is now stated
explicitly in the slice-1 brief rather than left to inference.
