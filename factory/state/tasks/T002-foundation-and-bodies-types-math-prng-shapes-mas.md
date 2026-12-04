---
id: T002
title: Foundation and bodies: types, math, PRNG, shapes, mass, store, integration
stage: core-unit
owner: physics-dev
status: done
attempt: 1
base: 3fb1236516cdf8a9abdfb81d3cc36775fd55d8fe
budget: 3
allowed:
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

## Gate — attempt 1 — gatekeeper — 2026-12-04T02:05:00Z

**Verdict**: CONDITIONAL PASS. Every acceptance item is met and the handoff is honest. The one
red script is a false positive attributable to the *orchestrator's own* commits, not to T002, so
I will not fail the work for it — but PROTOCOL §4 forbids me passing a task whose scripts are red,
so the verdict becomes an unqualified PASS the moment the gate stops attributing orchestrator
edits to this task (one-line fix, below). Two low-severity defects for follow-up; neither is in
the acceptance list and neither contradicts a handoff claim materially.

**Gates (re-run, not inherited)**: `GATE_RESULT FAIL :: boundaries:FAIL constraints:PASS unit:PASS`
- `constraints` **PASS**, and the three bugs the handoff identified are genuinely fixed: the gate
  now reports `src/core/index.ts absent — not required at stage core-unit` and
  `§1.5 gravity-default check deferred`, so the comment-satisfiable `/-9\.81/` hole is closed.
- `unit` **PASS** — `tsc --noEmit` clean, 11 files / 85 tests. Per-directory: 43 in
  `test/core/foundation/**`, 42 in `test/core/bodies/**`. 862 source lines over 12 files. Every
  number in the handoff's `## Numbers` reproduces exactly.
- `boundaries` **FAIL**, 3 files: `factory/contracts/foundation.md`, `factory/contracts/world.md`,
  `factory/state/TRAPS.md`. None is T002's. `git log 3fb1236..HEAD --` attributes the two contract
  files to `34c2b7c` (the orchestrator's own "contract amendment" — the diff is self-labelled
  *"Orchestrator amendment, 2026-12-04 (after T002)"*) and `TRAPS.md` to `ccaa1a0`, a later
  wave-2 commit made after T002 finished. The other 29 changed files are all inside
  `allowed:`. This is exactly the false-positive class `boundaries.mjs`'s own comment says the
  `ORCHESTRATOR_ONLY` list exists to prevent; the list is just incomplete —
  `factory/contracts/**` and `factory/state/**` (beyond the three `ALWAYS` entries) are not in it,
  and `factory/*.md` only matches the top level. **Required**: add `factory/contracts/**` and
  `factory/state/**` to `ORCHESTRATOR_ONLY` (orchestrator's file, not mine), re-run, and this
  verdict is PASS with no attempt burned. Note the second half of the problem independently:
  diffing from `task.base` means *every* later orchestrator commit will keep landing on this
  task's boundary report.

**Acceptance, item by item**

1. *Gate exits 0* — no, see above; sole cause is outside T002.
2. *Every export in both contracts' `## Exports` exists with that exact signature* — **verified**.
   I diffed the contracts' export lists against the actual `export` statements: all 47 present,
   nothing missing, no signature drift (read by hand, and `tsc --noEmit` plus call sites in the
   tests pin them). `BodyFlag` lives in `flags.ts` and is re-exported from `store.ts`, so the
   contract's import point works as written.
3. *`types.ts` transcribes SPEC §2* — **verified mechanically, not by eye**. I extracted the §2
   ```ts``` block from `SPEC.md` and `diff -u`'d it against `types.ts` with the header comment
   stripped. The result is byte-identical from `Vec2` through `WorldStats` — same names, same
   field order, same optionality, same inline comments — with exactly three deltas: `+ clock?:
   () => number` on `WorldOptions`, `+ Material`/`MaterialTable`, and the absent
   `World`/`createWorld`/`loadScene`. The first two are the sanctioned extensions. The third is
   the ordering problem the orchestrator has since resolved by moving the file's ownership to
   `world.md`, which makes the omission retroactively correct rather than a gap. Checked against
   `api.conformance.ts`: `Exact<>` is applied only to `Vec2`, `BodyState` and `WorldStats` — all
   three byte-identical to §2 — and `WorldOptions` is only assignability-checked, so `clock?`
   cannot fail the `api` gate later. **No type widened, no required field added or dropped.**
4. *Zero imports outside `src/core/`; `math/**` and `shapes/**` do not import `bodies/**`* —
   **verified**. The only imports in those two directories are `../types`, `../math/aabb` (type)
   and `./massprops`. `dag.test.ts` enforces it. (Weakness worth knowing: that test's second case
   only asserts a specifier `startsWith('.')`, so a hypothetical `'../../ui/x'` would pass it —
   the `constraints` gate is what actually catches escapes.)
5. *No `mass`/`inertia` in `integrate.ts` or `applyImpulseAt`* — **verified by reading both and by
   the test**. `integrate.ts` references only `invMass`/`invInertia`; `dag.test.ts` strips comments
   first and then asserts the absence of `.mass[`/`.inertia[` *and* the presence of `invMass`, so
   it cannot pass vacuously. I confirmed it bites: mutating gravity to
   `(gy * s.mass[i] * im + …)` — arithmetically equivalent, one ULP apart — fails the
   `Object.is(s.vy[0], s.vy[1])` heavy-vs-light test.
6. *`removeBodyAt` is an order-preserving splice, proven by a test* — **verified**. `copyWithin(i,
   i+1, n)` per typed array plus `splice(i, 1)` per reference column, vacated tail zeroed, `byId`
   rebuilt from scratch. No swap-with-last anywhere in `src/core/bodies/` (the only `last`
   identifier is the tail-clearing index). `store.test.ts` removes from the middle, then pushes
   twice, and asserts `uid[i] < uid[i+1]` across the whole store. I replaced the splice with a
   swap-with-last: 2 tests fail. `byId` rebuild removed: 1 test fails.
7. *Tests exist in both directories and pass; count stated* — yes, 43 + 42 = 85, count stated
   correctly in the handoff.

**Stub hunt — I ran a mutation sweep rather than reading for plausibility.** I copied `src/` and
`test/` to a scratch directory (no repo file touched), introduced 17 single-point defects, and ran
the suite against each. **16 of 17 were caught**: flipped edge normals (2 failures), swap-with-last
(2), sleeping bodies integrating (1), gravity via `mass` (1), material accepting out-of-range
candidates (1), box inertia `/6` instead of `/12` (4), convexity check disabled (1), `byId` not
rebuilt (1), a changed mulberry32 constant (1), the triangle fan starting at vertex 1 instead of
0 (12), `readBodyState` returning the live `tags` array (1), static `mass` finite instead of
`Infinity` (2), `normalize(0,0)` returning NaN (1), AABB touching no longer counting as overlap
(1), and the clockwise-reversal branch disabled (1). These are not stubs; the suite has teeth. Of
85 assertions-worth I sampled, exactly one is weak: `shape.test.ts:55` is
`expect(Math.hypot(nx,ny) - 1).toBeLessThan(1e-12)` without `Math.abs`, so it is one-sided — but
the same test pins the square's four normals to exact literals, so nothing is actually unchecked.
No vacuous tolerances: the only `toBeCloseTo` below precision 11 is `(ratio, 3)` on an exact
100000, and the 64-gon bounds are bracketed on both sides (`> 0.995` **and** `< 1`). The
closed-form figures reproduce: 64-gon area ratio 0.99839, inertia ratio 0.99679 — the handoff's
0.16% / 0.3% is right.

**The one mutant that survived, and the honest-limitation claim it belongs to.** The handoff
reports that `originOf`/`setOrigin` cannot round-trip bit-exactly for an arbitrary angle, mitigated
by special-casing `localC === (0,0)`. The limitation is real and the magnitude is right — I
measured 1.2% of components non-bit-exact over 100k random `(c, localC, angle)` triples with
`|c| <= 100`, max error 7.1e-15, i.e. well under one ULP at that magnitude (the handoff's 2.3% at a
different sampling is the same phenomenon). The tests do exercise both branches: bit-identity via
`Object.is` for a box and a circle, exact round-trip at angle 0 for an off-centre polygon, and a
`< 1e-15` bound over 64 angles — a bound ~1.1 ULP at the tested magnitude, so tight, not vacuous.
**But the mitigation itself is not covered**: deleting the zero-`localC` fast path from
`originOf` *and* from `setOrigin` leaves all 85 tests green. The reason is that the fast path is
less load-bearing than the handoff implies — with `localC` exactly zero the slow path computes
`cx - (c*0 - sn*0)`, which is `cx - 0`, which is exact for every finite `cx` **including `-0`**
(IEEE: `-0 - 0 === -0`). So in `originOf` the fast path is a pure trig-call saving with no
observable difference at all, and only `setOrigin` behaves differently (`-0 + 0 === +0`), for a
`-0` input alone. The claim "every circle and every box round-trips bit-identically" is true; the
parenthetical "(and a `-0` in a scene file survives)" is true only of `setOrigin` and is the one
thing no test asserts. Not a defect — a one-line test would close it.

**Defects found (both low severity, neither gating; recommend DEFECTS.md)**

- **D1 — `pushBody` can leave the store corrupted when the throw comes from `recomputeMass`.**
  `makeShape` validates extents for finiteness but never for overflow, so
  `{ kind: 'box', width: 1e200, height: 1e200 }` (or `{ kind: 'circle', radius: 1e200 }`) is
  accepted; `s.count` is then incremented and the row written, and `recomputeMass` throws
  `RangeError` on the resulting `Infinity` mass. Observed afterwards: `count: 1`, `mass: 0`,
  `invMass: 0`, and a live `byId` entry — a zero-inverse-mass ghost body. The handoff's claim that
  "a `RangeError` from a bad desc leaves `count` untouched and the store uncorrupted (tested)" is
  true for the shape-rejection path it tests, and false for this one. Note the asymmetry it comes
  from: the polygon path *does* reject a non-finite area inside `makeShape`, the circle and box
  closed forms do not. Fix is inside T002's boundary and is one line — derive the mass before
  `s.count = i + 1`, or add the same `Number.isFinite(area)` check to the two closed forms.
- **D2 — a non-finite `position` or `angle` is accepted silently.** `pushBody` validates the
  shape desc thoroughly and the pose not at all: `position: { x: NaN }, angle: NaN` yields a body
  with `cx = NaN` whose `BodyState.position.x` serializes to JSON `null`, which then reloads as a
  different scene. Arguably `world.md`'s scene-validation job rather than this module's, which is
  why I am not counting it against T002 — but it needs an owner before `loadScene` sees untrusted
  files, and the handoff's `## Requests` does not mention it. Same class, lower stakes: a duplicate
  `id` in two `pushBody` calls leaves `count: 2` with `byId.size: 1` (the contract does assign id
  uniqueness to the world).

**Contract intent** — I read both contracts in full against the implementation. Nothing is
nominally present and semantically hollow. Specifically checked and correct: the outward normal is
the *right* perpendicular (`nx = ey/len`, `ny = -ex/len`) and the hand-checked square gives
bottom/right/top/left as `(0,-1) (1,0) (0,1) (-1,0)`; convexity and the normals are computed on
the final shifted-and-rewound vertices, so the `Shape` the engine sees is the one that was
validated; `massProps` fans from vertex 0 in ascending index with all three sums in one loop, as
the contract's float-accumulation-order clause requires; material resolution is per field with
first-*valid*-match-wins; `store.ts` contains no typed-array local anywhere, which is a structural
guarantee rather than a convention, and `ensureCapacity` is the first statement of `pushBody`.
Two judgement calls the contracts leave open, both documented in the handoff and both defensible:
a restitution of 1.4 is clamped to 1 while a density of 0 falls through to the next source (an
asymmetry, but the clamp is the more faithful reading of §2's "0..1"), and `desc` is stored by
reference for serialize fidelity (so a caller mutating a desc post-`addBody` desyncs mass from
shape — worth a line in `world.md`'s brief).

**Honesty of the handoff**: high, and specifically higher than it needed to be. `PARTIAL` was the
correct self-assessment, the `World` omission is argued from the four alternatives rather than
asserted, the ULP limitation is quantified instead of hidden, and both `## Requests` to the
orchestrator about the gates were correct and have since been fixed. The one overstatement is the
`-0` parenthetical dissected above, and one under-tested claim (D1's "uncorrupted") — neither is
a stub passed off as finished.

**Required before this becomes PASS**: the `ORCHESTRATOR_ONLY` addition in
`factory/gates/boundaries.mjs`. **Recommended, not blocking**: D1 fixed in this task's boundary
(it is three lines including a test); D2 assigned to `world.md`; `Math.abs` added at
`shape.test.ts:55`; one assertion that `setOrigin` preserves a `-0` origin.

## Orchestrator resolution — T002 — PASS

The gatekeeper's `FAIL (not attributable)` reasoning is accepted in full and its required fix is
applied: `factory/contracts/**` and `factory/state/**` added to `ORCHESTRATOR_ONLY`, and the
boundary gate's semantics rewritten (CHANGELOG, "boundary gate semantics"). `boundaries` now
reads `PASS :: 30 file(s) in boundary, 0 unowned, 0 forbidden`.

`unit` is currently red on wave 2's in-progress `src/core/{collide,broadphase,joints,islands}/`
code, which is **my** sequencing error, not T002's: I launched wave 2 and this gate in the same
batch. The authoritative `unit` measurement for T002 is the gatekeeper's own re-run when the tree
was quiet — `tsc --noEmit` clean, 11 files / 85 tests, every number in `## Numbers` reproducing —
confirmed independently by its 17-mutant sweep in which 16 mutants were caught. On that evidence
T002 is **PASS**; no attempt burned.

**Verdict: PASS.** Follow-ups routed, not absorbed:
- D001 (ghost body when `recomputeMass` throws) → T007, with D003's two test fixes.
- D002 (non-finite pose / duplicate id accepted) → carried verbatim into the `world.md` brief,
  since the gatekeeper correctly placed scene validation there and the real defect was that it
  had no owner.
- The gate's own praise is worth recording as a method note: it ran a **mutation sweep** rather
  than reading for plausibility, and verified the §2 transcription by extracting the spec's code
  block and `diff -u`-ing it rather than by eye. Both are now expectations I will state in future
  gatekeeper briefs.

## Orchestrator note 2 — `src/core/types.ts` removed from this task's boundary

The `seals` gate flagged `src/core/types.ts` as changed-without-a-new-attempt under T002's seal
after T012 appended the §2 `World` interface to it. The gate was right and the stale fact was this
task's `allowed:` list: ownership of that file **transferred to `factory/contracts/world.md`** on
2026-12-04, because §2's `World` declares `serialize(): Scene` and `Scene` belongs to the DAG sink,
so the file could not compile in slice 1. The transfer is recorded in both contracts' amendments.

I have removed the glob here rather than re-sealing around it, because the seal was correct and the
*ownership record* was what had drifted. T002 created the file; T012 owns it. This is the third
time the integrity gate has caught a bookkeeping error of mine rather than a code problem, which
is roughly what I would hope a baseline-comparison gate is for.
