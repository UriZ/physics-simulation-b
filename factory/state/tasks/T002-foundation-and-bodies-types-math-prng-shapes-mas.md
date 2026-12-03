---
id: T002
title: Foundation and bodies: types, math, PRNG, shapes, mass, store, integration
stage: core-unit
owner: physics-dev
status: ready
attempt: 1
base: 3fb1236516cdf8a9abdfb81d3cc36775fd55d8fe
budget: 3
allowed:
  - src/core/types.ts
  - src/core/math/**
  - src/core/shapes/**
  - src/core/bodies/**
  - test/core/foundation/**
  - test/core/bodies/**
forbidden: []
depends_on:
  - T001
contracts:
  - factory/contracts/foundation.md
  - factory/contracts/bodies.md
---

## Brief

Implement **two contracts**: `factory/contracts/foundation.md` and `factory/contracts/bodies.md`.
They are one task because they are tightly coupled — shape vertices are centroid-relative and the
body store holds the centroid that `makeShape` produced — and because together they are the
bottom of the dependency DAG that six other tasks are waiting on. Read both contracts in full
before writing anything.

### Where the §2 types come from

`foundation.md` deliberately does **not** retype SPEC §2 into the contract, to avoid a second
source of truth that could drift. So for `src/core/types.ts` your sources are, in this order:

1. `SPEC.md` §2 — the authoritative text. Transcribe it exactly: same names, same optionality,
   same field order. Do not widen a type, do not add a field, do not "improve" a union.
2. `factory/gates/fixtures/api.conformance.ts` — the measuring instrument. It is factory-owned
   and **read-only for you**, but read it carefully: it is a transcription of §2 with exact-shape
   assertions, and it is what the `api` gate type-checks later. If your `types.ts` and that file
   disagree, you are wrong. Note it uses `Exact<>` mutual-assignability on `Vec2`, `BodyState`
   and `WorldStats`, so a single extra required field on those is a failure.
3. `factory/contracts/foundation.md` for the two *extensions*: `Material`/`MaterialTable`, and
   `WorldOptions.clock?: () => number` (assented in `factory/decisions/ADR-012-step-time-clock.md`
   — the core never calls a clock itself; callers outside `src/core/` inject one).

`Scene` and `SceneState` are **not yours** — `factory/contracts/world.md` owns them, and
`src/core/index.ts` does not exist yet. Do not create it. Your stage is `core-unit` precisely
because the public surface is assembled last.

### Traps the architect flagged, carried over verbatim

Read these as instructions, not as warnings. They are the failures it expects from this task:

- **`Infinity * 0 = NaN`.** One `mass * x` in the step path with a static body poisons every body
  it touches within one step, and the symptom (everything vanishes) looks nothing like the cause.
  `bodies.md` forbids `mass` in the step path outright; there is no legitimate exception. Use
  `invMass`/`invInertia` only.
- **Swap-with-last removal.** It is the obvious optimisation for `removeBodyAt`, it passes every
  unit test, and it breaks the §3 round-trip only after a body has been destroyed *and* the scene
  saved and reloaded. ADR-009 forbids it. Order-preserving splice, and rebuild `byId`.
- **Typed-array reallocation.** `pushBody` can grow and therefore replace every typed array in
  the store. Caching `const cx = store.cx` across a `pushBody` silently writes into the old
  buffer. Write your growth path so this is impossible to get wrong by accident, and say in your
  handoff how.
- **The outward edge normal is the *right* perpendicular** — `normalize(q.y - p.y, -(q.x - p.x))`
  for the edge `p -> q` with CCW winding. Get this backwards and every contact normal in the
  engine inverts. Test it against a known square.
- **`BodyState.position` is the body origin, not the centre of mass.** They differ only for a
  polygon whose point list is not centred on its own centroid — which `03-ramp-friction` may hit
  if a ramp is authored as an off-centre triangle. `originOf`/`setOrigin` must round-trip exactly.

### Tests

`test/core/foundation/**` and `test/core/bodies/**` are yours. Write the mechanical unit tests as
you go — they are not the physics oracle (a different role owns that, and will write its own
tests against these same contracts without reading your implementation). Cover at minimum:
the CCW/centroid-relative invariants on a hand-checked square and triangle, `makeShape` rejecting
each class of bad desc with `RangeError`, `massProps` against the closed-form disc and rectangle
values, the PRNG stream being reproducible through `state()`/`setState()`, material resolution
precedence per field including a missing material name, static-body `Infinity`/`0` pairs,
`removeBodyAt` preserving `uid[i] < uid[i+1]`, `originOf`/`setOrigin` round-trip on an off-centre
polygon, and gravity accelerating a heavy and a light body identically.

## Acceptance

- [ ] `node factory/gates/gate.mjs core-unit --task T002` exits 0
- [ ] Every export named in both contracts' `## Exports` exists with that exact signature
- [ ] `src/core/types.ts` transcribes SPEC §2; no type widened, no required field added or
      dropped. (Not gated yet — the `api` gate runs once `index.ts` exists — so I will diff it
      against §2 by hand at review.)
- [ ] Zero imports from outside `src/core/`, and nothing in `src/core/math/**` or
      `src/core/shapes/**` imports from `src/core/bodies/**` (foundation is the DAG root)
- [ ] No `mass`/`inertia` read anywhere in `integrate.ts` or `applyImpulseAt`; only the inverses
- [ ] `removeBodyAt` is an order-preserving splice, and a test proves `uid` stays ascending after
      a remove-from-middle followed by two pushes
- [ ] Tests exist in both test directories and pass; state the count in your handoff

## Handoff — physics-dev — 2026-12-04T01:50:00Z

**Result**: PARTIAL — all code and tests are done and green; `World` is **not** in `types.ts`
(it cannot compile yet, see below) and the `constraints` gate is red for a structural reason that
is outside my boundary.

**Gates**: `GATE_RESULT FAIL :: boundaries:PASS constraints:FAIL unit:PASS`
The single constraints violation is `src/core/index.ts missing — §1.3 requires the public surface
there`. `src/core/index.ts` is owned by `world.md`, is not in my `allowed:` globs, and my brief
says explicitly not to create it. Every other check in that gate passes (no banned deps, no
DOM/entropy in core, all core imports relative and inside `src/core`). See `## Requests`.

**Files touched** (12 source, 11 test, 862 source lines):
- `src/core/types.ts`
- `src/core/math/vec2.ts`, `rot.ts`, `aabb.ts`, `rng.ts`
- `src/core/shapes/massprops.ts`, `shape.ts`
- `src/core/bodies/flags.ts`, `store.ts`, `state.ts`, `material.ts`, `integrate.ts`
- `test/core/foundation/vec2.test.ts`, `rot.test.ts`, `aabb.test.ts`, `rng.test.ts`,
  `shape.test.ts`, `massprops.test.ts`, `dag.test.ts`
- `test/core/bodies/store.test.ts`, `state.test.ts`, `material.test.ts`, `integrate.test.ts`

**What I did**:
- Transcribed SPEC §2 into `types.ts` field-for-field, in §2 order, plus the two sanctioned
  extensions (`Material`/`MaterialTable`, `WorldOptions.clock?: () => number`). Checked against
  `factory/gates/fixtures/api.conformance.ts` by eye, field by field, including the three
  `Exact<>` shapes.
- `makeShape`: validates first, then normalises. Polygon path = count 3..64 → every coordinate
  finite → `massProps` area > 0 → shift by `-centroid` → reverse if the signed area is negative →
  bounding radius → convexity → unit outward normals `(ey, -ex)/|e|`. Convexity and the normals
  are computed on the **final, shifted** vertices, so the `Shape` the engine sees is the thing
  that was checked. A box is built as the four contracted vertices and goes through the same
  normalisation; it keeps `kind:'box'` in its `BodyDesc`.
- `massProps`: triangle fan rooted at vertex 0, ascending index, all three sums (`a2`, centroid,
  second moment) accumulated in that one loop and relative to vertex 0, then parallel-axis back
  to the centroid. Closed forms for circle and box rather than a polygon approximation.
- Typed-array safety is structural, not a convention: `store.ts` contains **no local alias of a
  typed array anywhere**. `ensureCapacity(s, s.count + 1)` is the first statement of `pushBody`
  and every subsequent access is a fresh `s.<arr>[i]`, so there is no expression in the file that
  a reallocation could invalidate. Growth and the removal shift both iterate one `F64_KEYS` list,
  so a new column cannot be added to the store and silently missed by either.
- `removeBodyAt` is `copyWithin(i, i+1, count)` per typed array plus `splice(i, 1)` per reference
  column, then it zeroes the vacated tail slot and rebuilds `byId` from scratch. Throws
  `RangeError` on an out-of-range index rather than corrupting the store.
- `integrate.ts` reads only `invMass`/`invInertia` — `dag.test.ts` asserts mechanically that the
  file contains no `.mass[` or `.inertia[`. Gravity enters as an acceleration
  (`(gx + fx*invMass) * h`), so a 100000:1 mass ratio gives bit-identical `vy` (tested with
  `Object.is`). Static **and** sleeping bodies are skipped by both integrators
  (`islands.md`: "sleeping bodies skip velocity and position integration").
- `resolveMaterial` is per field, first *valid* match wins: an out-of-range or non-finite
  candidate (`density: 0`, `friction: -1`, `NaN`) falls through to the next source instead of
  being stored, because a zero mass becomes `Infinity`/`NaN` in the solver far from the cause.
  Restitution is clamped to `<= 1` after selection (§2 says 0..1). A missing material returns the
  defaults and sets `missing`; it never throws and never logs.

**What is not done**:
- **`World` is not declared in `types.ts`.** §2's `serialize(): Scene` needs `Scene`, which
  `world.md` puts in `src/core/world/scene-types.ts` — a file that does not exist yet and is
  outside my boundary. Every alternative I could reach from inside the boundary is worse than
  leaving it out: declaring my own `Scene` duplicates world-owned types (the exact second source
  of truth T001 avoided); `serialize(): unknown` or a generic `World<TScene = unknown>` both fail
  the conformance fixture's `const _serialize: () => Scene = w.serialize.bind(w)`; and importing
  from the missing module turns the `unit` gate red. `types.ts` carries a comment with the exact
  two-line patch. Nothing else in slice 1 needs `World`.
- No `src/core/index.ts`, by instruction. No raycast, no transform caching, no pooling (out of
  scope in `foundation.md`).

**Numbers**:
- 85 tests in 11 files, all passing: 43 in `test/core/foundation/**` (vec2 4, rot 5, aabb 3,
  rng 5, shape 15, massprops 8, dag 3), 42 in `test/core/bodies/**` (store 12, state 9,
  material 10, integrate 11). `tsc --noEmit` clean. Suite runtime ~1.6 s.
- Constants I chose, not inherited: `createBodyStore` default capacity **256**, growth by
  doubling; polygon vertex cap **64** (from `collide.md`'s 6-bit feature index); convexity
  tolerance **`-1e-12 * max(1, boundingRadiusSq)`** on the shifted vertices — anything more
  negative than that is a genuinely reflex corner, and the tolerance exists only to absorb the
  rounding of the centroid shift on an exactly-collinear triple.
- A zero-length polygon edge (repeated point) is rejected exactly at `len === 0`, no tolerance.
- `massProps` on a regular inscribed 64-gon undershoots the disc by 0.16% in area and 0.3% in
  inertia — expected (`(2π/n)²/6`), recorded so nobody reads it as a bug.
- **`originOf`/`setOrigin` cannot round-trip bit-exactly for an arbitrary angle.** `fl(fl(c-r)+r)
  !== c` for about **2.3%** of random `(c, localC, angle)` triples (measured: 7043 of 300000
  components with `|c| <= 100`, `|localC| <= 2`). The error is at most one ULP (`< 5e-16` for
  `|c| < 4`) and a compensated subtraction does not fix it — the information is gone. What I did
  instead: both functions special-case `localC === (0,0)` with a plain assignment, so every
  circle and every box round-trips **bit-identically** (and a `-0` in a scene file survives);
  off-centre polygons round-trip exactly at angle 0 with representable coordinates and to within
  one ULP otherwise. Tests assert both, at 64 angles.
- `mass`/`inertia` are `Infinity` and `invMass`/`invInertia` exactly `0` for statics;
  `recomputeMass` with `static: true` ignores density in both directions (tested by toggling the
  flag and back).

**Requests**:
- **To the orchestrator (gate):** the `constraints` gate cannot pass at stage `core-unit` for any
  bottom-of-DAG task, because it requires `src/core/index.ts`, which the *last* module in the DAG
  owns. This is the same structural problem that created the `core-unit` stage (CHANGELOG,
  "new `core-unit` stage and `unit` gate") — the `index.ts` existence check just wasn't included
  in that fix. Suggested: make that one check conditional (`if (ctx.stage !== 'core-unit')`), or
  drop `constraints` from `core-unit` and keep it from `core-impl` on. I did not touch the gate.
- **To the orchestrator (gate, second hole):** the §1.5 gravity check (`/-9\.81/` over core
  source) currently **passes on my work by accident** — it greps *unstripped* source, so the §2
  comment `// default { x: 0, y: -9.81 }` in `types.ts` satisfies it. A behavioural constraint
  that a comment can satisfy is not checking anything. Scan `strip(src)` instead (the function is
  already in `constraints.mjs` and used for the DOM/entropy scans) once `world.md` ships the real
  default.
- **To whoever implements `world.md`:** add `src/core/types.ts` to that task's `allowed:` globs,
  and append to it:
  `import type { Scene } from './world/scene-types'` plus the §2 `World` interface verbatim with
  `serialize(): Scene`. The file has a comment at the top saying exactly this. Also: `serialize()`
  must write `cx, cy` (as `BodyRuntimeState` already does) and **never** re-derive the COM from
  `BodyState.position`, or a reload shifts off-centre polygons by an ULP and the round-trip stops
  being bit-exact — see the measurement above.
- **To whoever implements `world.md` / `rules.md`:** every density written into the store must
  come from `resolveMaterial`, including after a `setMaterial` rule action. `recomputeMass` throws
  `RangeError` on a density that is not finite and positive, deliberately: untrusted input is
  already sanitised by `resolveMaterial`, so reaching that throw means a code path bypassed it.
  Untrusted scene values never throw — they fall back and are reported via `missing`.

**Traps**:
- **`makeShape` returns `kind: 'polygon'` for a §2 `box`.** Anything switching on `Shape.kind`
  sees two kinds, never three. The `'box'` survives only in `BodyDesc`, which is what makes
  `serialize()` re-emit a box.
- **`BodyFlag` lives in `src/core/bodies/flags.ts`** and is re-exported from `store.ts`. That is
  not decoration: it is what keeps `store → {state, material}` acyclic. Importing `BodyFlag` from
  `store.ts` is fine (that is what the contract says) but **do not** add a runtime import of
  `store.ts` into `state.ts`, `material.ts` or `integrate.ts` — they only import its *types*.
- **Normals and perpendiculars produce `-0` on axis-aligned components** (`-ex/len` with
  `ex === 0`). Arithmetically identical to `0` and stable across runs, but `toEqual`/`Object.is`
  distinguish them, so an oracle comparing a normal against a literal `0` will fail for a reason
  that has nothing to do with physics. Two of my own tests hit exactly this.
- **`pushBody` sets `s.count` *before* writing the row**, so `recomputeMass(s, i)` and
  `setOrigin(s, i, …)` see a valid body. It calls `makeShape` *before* that, so a `RangeError`
  from a bad desc leaves `count` untouched and the store uncorrupted (tested). Keep that order.
- **`removeBodyAt` invalidates every index at or above `i`.** It rebuilds `byId` but it cannot
  know about your contact list, joint indices, island membership or warm-start indices. Rebuild
  or remap them in the same sub-step (ADR-009). The uid-keyed caches need nothing.
- **`readBodyState` copies `tags`** so a UI caller cannot mutate store state through the §2
  projection. If a rule needs to *change* tags it must write `store.tags[i]`, not the projection.
- **A static body is never reported `asleep: true`** even with the flag set
  (`islands.md`), but `isAsleep(s, i)` reads the raw bit. Use `readBodyState` for anything
  user-visible and `isAsleep` for the step path.

**Factory feedback**:
- My brief told me, correctly, not to create `src/core/index.ts`, and my stage's gate set then
  required it to exist — so the one honest outcome available to me was a red gate on an
  instruction I was given. That is the habit `PREAMBLE.md` rule 5 and the `core-unit` stage both
  exist to prevent, and it cost me a decision I should not have had to make (plus the whole
  `World`/`Scene` analysis above, which is the same ordering problem one layer up: the contract
  assigns `World` to a file in slice 1 and `Scene` to a file in the last slice). Two cheap fixes:
  make the `index.ts` check stage-conditional, and have the `contracts` gate flag a contract whose
  `## Exports` block references a type owned by a contract later in the DAG.
