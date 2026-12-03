---
id: T002
title: Foundation and bodies: types, math, PRNG, shapes, mass, store, integration
stage: core-unit
owner: physics-dev
status: ready
attempt: 1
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
