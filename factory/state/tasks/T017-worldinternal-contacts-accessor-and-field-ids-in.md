---
id: T017
title: WorldInternal contacts() accessor and field ids in serialize
stage: core-impl
owner: physics-dev
status: ready
attempt: 1
base: d41d99a219805ebcd7a9d3e0940881b627f66588
budget: 2
allowed:
  - src/core/world/**
  - test/core/world/**
forbidden: []
depends_on:
  - T012
contracts:
  - factory/contracts/world.md
---

## Brief

Two small additions requested by `ui-dev` (T015) while it was building the debug overlay. Both are
~10 lines. Read `factory/contracts/world.md`, then `src/core/world/world.ts` and
`src/core/world/serialize.ts`, then `factory/state/TRAPS.md`.

### 1. `WorldInternal.contacts()` — this unblocks a §5 MUST

§5 MUST requires a debug overlay with "contact points and normals". The §2 surface exposes only
`stats().contactCount`; `st.contacts` / `st.manifolds` exist in `WorldState` but are unreachable,
and the event bus carries `point`/`normal` on `contactBegin` only. So without this, the best the UI
can do is render each pair's **first-touch** point for as long as it stays in the touching set —
which looks correct for a settled stack and is visibly stale for a rolling circle or a sliding box.

Add to `WorldInternal` (**not** §2 — same precedent as `diagnostics()`; §2 permits extra exports
and the `api` gate applies `Exact<>` only to `Vec2`, `BodyState` and `WorldStats`, so this cannot
affect conformance):

```ts
contacts(): { a: string; b: string; point: Vec2; normal: Vec2; separation: number; impulse: number }[]
```

Read straight off `st.contacts` / `st.manifolds` as of the **last completed sub-step**. Allocating
is fine — it is called at debug rate and only when the overlay layer is on. Requirements:

- **`normal` points from `a` to `b`**, matching §2 `SimEvent.normal` and `collide.md`. I have
  already told `ui-dev` to rely on this.
- **`separation` is signed and negative when overlapping.** Do not introduce a positive-depth
  field — the engine stores separation and only separation, and a second field with the opposite
  sign is how two modules come to disagree (`collide.md` Conventions).
- `a`/`b` are §2 body **ids**, not indices — the UI has no access to indices, and indices shift on
  `removeBodyAt`.
- `impulse` is the accumulated normal impulse, the same quantity `SimEvent.impulse` reports.
- A sleeping island produces no constraints, so its contacts will be absent. That is correct
  behaviour, not a bug — but **say so in your handoff**, because the UI will show markers vanish
  when a pile settles and that needs to be a documented behaviour rather than a surprise.

### 2. Field handle ids in `serialize()`

`FieldDesc` has no `id` in §2, so serialized fields carry none and `remove(handleId)` cannot target
a specific field after a scene reload — which the §5 SHOULD field-placement tool needs. `ui-dev` is
currently working around it by relying on `populate` adding fields in scene order against a fresh
`nextField`, so field *k* is `f{k}`. That is correct today and it is an **undocumented coupling to
`allocId` ordering** that a future change to `populate` would break silently.

Fix it the way joints already work: emit `id` on serialized field entries (`SceneJoint` has `id`
and `jointToDesc` sets it — follow that precedent exactly), and have `pushField` prefer a supplied
id. Keep the §3 scene format valid: the field `id` must be an *optional* extension, because the
eight hand-authored benchmark scenes do not carry one.

### Constraints

- **Do not change anything else.** T012 is sealed and gate-verified; this is additive. Every one of
  the 529 existing tests must still pass, and the §3 round-trip must stay bit-exact — if emitting
  field ids changes what `serialize()` produces, the round-trip must still reproduce exactly.
- Mutate only in scratch copies outside the repo.

## Acceptance

- [ ] `node factory/gates/gate.mjs core-impl --task T017 --only boundaries,seals,constraints,api`
      exits 0 (scoped: two other tasks are writing `scenes/**`, `test/oracle/**` and `src/app/**`,
      so the tree-wide `build` script is excluded — run it separately if the tree is quiet)
- [ ] `contacts()` returns live per-sub-step data with `normal` a→b, signed `separation`, body ids
      not indices, and the accumulated normal impulse
- [ ] A test asserts the contact point and normal for a known resting box against hand-computed
      values, and asserts the list is empty for a sleeping island
- [ ] Serialized fields carry an optional `id`; `pushField` prefers a supplied one; a scene with
      **no** field ids still loads (the eight benchmark scenes have none)
- [ ] The §3 round-trip is still bit-exact — all 11 runtime-probe checks pass
- [ ] 529 existing tests still pass; state before/after counts
