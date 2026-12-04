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

## Handoff — physics-dev — 2026-12-04T05:45:00Z
**Result**: DONE

**Gates**: `GATE_RESULT PASS :: boundaries:PASS seals:PASS constraints:PASS api:PASS build:PASS`
(the scoped set asked for in the brief is a subset of that and also PASS; `api` reports
`PROBE_TOTAL PASS 0 failing` with all 11 checks green, including
`serialize-roundtrip-steps-identically PASS exact at t0 and after 120 further steps`. Also ran,
since the tree was briefly quiet: `scenes:PASS` — all eight §6 scenes load and step 600 times —
and `invariants:PASS`, oracle suite green over 15 files. `build` went red once at 05:44 on
`typecheck, build` with `src/core/**` and `test/core/**` clean and `npx tsc --noEmit` silent
thirty seconds later; a peer's `src/app/**` write window, not attributable, and green on re-run.)

**Files touched**
- `src/core/world/inspect.ts` (new — `ContactView`, `readContacts`)
- `src/core/world/world.ts` (`contacts()` on `WorldInternal`)
- `src/core/world/state.ts` (`contactUidA`/`contactUidB`)
- `src/core/world/pipeline.ts` (uid snapshot folded into `prune`)
- `src/core/world/scene-types.ts` (`SceneField`; `ux`/`uy` on `JointRuntimeState`)
- `src/core/world/validate.ts` (`fieldDesc` returns `SceneField`, carries `id`)
- `src/core/world/mutate.ts` (`addField` prefers a supplied id)
- `src/core/world/serialize.ts` (field `id`; joint `ux`/`uy`)
- `src/core/world/scene.ts` (`applyJointState` restores `ux`/`uy`)
- `test/core/world/contacts.test.ts` (new — 8 tests)
- `test/core/world/scene-ids.test.ts` (new — 10 tests)

**What I did**
- **`contacts(): ContactView[]`** on `WorldInternal`, read off `st.contacts` after the last
  completed sub-step. `normal` is `ContactConstraint.nx/ny`, which is already a→b; `separation` is
  `ContactPoint.sep` verbatim, signed, and there is no positive-depth companion field.
- **`a`/`b` are resolved through uids, not indices.** `ContactConstraint.a/b` are body *indices*
  and pipeline step 16 applies the destroy queue, so a sub-step that destroyed a body leaves those
  indices naming the wrong rows — in range, so with no symptom. `prune()` (step 12) now snapshots
  each constraint's two `s.uid` values into `st.contactUidA/B`; it already read both uids for the
  warm-start key, so this is two `Int32Array` stores per contact and no new loop. `contacts()`
  maps them back through `indexOfUid`, which returns `-1` for a destroyed body, so its contacts
  drop out instead of being renamed. Verified: `ground/b` + `ground/c` → `removeBody('b')` →
  `ground/c` only, where the naive version reports `ground/b`.
- **One entry per contact *point*, not per pair** — a box on the ground has two and §5 wants both.
  Consequence the brief did not settle: `impulse` is therefore that point's accumulated normal
  impulse (`ContactPoint.jn`), and summing a pair's entries reproduces the manifold-wide
  `SimEvent.impulse`. Flagging it rather than silently picking one: `contacts().length` is a point
  count and `stats().contactCount` is a pair count, and they are deliberately different. There is
  a test pinning both.
- **Field handle ids**, following `SceneJoint`/`jointToDesc` exactly: new
  `SceneField = FieldDesc & { id?: string }`, `Scene.fields` retyped to it, `validate.fieldDesc`
  carries a string `id` through (ignoring a non-string), `addField` passes it as `allocId`'s
  `want`, and `serialize()` sets `desc.id = st.fs.id[k]` after the clone so the key lands last like
  the rules block. §2's `addField(desc: FieldDesc)` is untouched, so `src/core/index.ts` needed no
  change and `SceneField` is deliberately *not* exported from it.
- **`ux`/`uy` in `JointRuntimeState`** (the third folded request), serialized and restored. Both
  halves or neither: half a unit vector is not a direction and the other half would silently be
  `pushJoint`'s default `(0, 1)`.
- 18 new tests, all against hand-computed values rather than recorded output, because the value of
  this accessor is that its conventions match the engine's and a snapshot test would pass just as
  happily with any of the three inverted. 15 of 16 mutants killed (below).

**What is not done**
- **`warmStartJoints(js, s)` → `(list, from, count)`: not done, out of boundary.** It lives in
  `src/core/joints/solve.ts:155`, i.e. `src/core/joints/**`. See `## Requests`.
- **Exporting `MAX_UID`: not done, out of boundary.** `src/core/solver/warmstart.ts:32`, and two
  agents are in `src/core/solver/**` right now. See `## Requests`.
- `factory/contracts/world.md` still documents `JointRuntimeState` with five fields and says
  nothing about `contacts()`. Orchestrator-owned; see `## Requests`.
- `contacts()` reports **prepare-time geometry** (see Traps). Not a gap I can close inside this
  task; it would need a second narrowphase per frame.

**Numbers**
- Tests: **695 before** (694 passed + 1 skipped, measured 05:28), **869 after** — the delta is
  mostly four peers, mine are 18. `test/core/world` alone: 99 → 117.
- **Mutation verification: 15 killed / 16.** The one survivor, M16, is equivalent, not a gap:
  replacing `typeof v.id === 'string' ? v.id : undefined` with an unchecked cast still yields a
  working field, because `allocId` applies the same `typeof` test to `want` and falls through to
  the generated id. The validate-side check is the local guard and `allocId` is the backstop.
  Killed, with the test that kills each: flipped `normal` (4), `separation: -cp.sep` (1), swapped
  `a`/`b` (3), indices instead of uids (1), point moved to A's surface (1), first point only (6),
  `cp.jt` for `cp.jn` (1), manifold-summed impulse (1), `allocId(undefined, …)` (2), field `id`
  not emitted (4), `ux`/`uy` not emitted (2), not restored (1), restored independently (1),
  `contactUidB` miswritten (3), drag branch drops `id` (2).
- Resting-box reference numbers, all derivable and now asserted: unit box, mass 1, two points at
  `x = ±0.5`, `normal` exactly `(0, 1)`, `point.y === separation / 2`, per-point impulse
  `m·g·h/2 = 0.081750`. Convergence residual after one sub-step: **1.2e-9 per point, 2.8e-10 on
  the sum** — which is why those two assertions are at 8 and 9 digits, not 12.
- An island sleeps at sub-step 31–34 for a single box on the ground, so `contacts()` is empty from
  there on. 0.1592 m is the equilibrium anchor separation of two overlapping 1x1 boxes held by a
  rigid zero-length distance joint — the reason the `ux`/`uy` test makes both bodies sensors.
- Steady-state cost of the uid snapshot: two `Int32Array` stores per contact per sub-step, inside
  a loop that already existed. `08-stress-300` step time unchanged within noise (pour median
  1.851 ms measured during this task vs 1.84 ms in T012).

**Requests**
- **To the orchestrator (`src/core/joints/**`, whoever owns it next)**: `warmStartJoints(js, s)`
  should take `(list, from, count)` like `solveJointVelocities` does, so `pipeline.ts` can express
  "do not warm-start a sleeping island" instead of `freezeSleepers`' "undo what you just did".
  Re-stating T012's request because I could not reach the file.
- **To the orchestrator (`src/core/solver/warmstart.ts`)**: export `MAX_UID`. `WORLD.maxUid`
  restates `2**19` because that module keeps it private, and two copies of a saturated bound is
  exactly the D025 hazard. Note `src/core/world/tuning.ts` is the duplicate and it is in *my*
  boundary — I can delete it and import the real one the moment the export exists, which is a
  one-line follow-up.
- **To the orchestrator (`factory/contracts/world.md`, ADR-011)**: two amendments to match what
  shipped. `JointRuntimeState` is now seven fields (`… jUpper: number; ux: number; uy: number`),
  and `Scene.fields` is `SceneField[]` where
  `export type SceneField = FieldDesc & { id?: string }` — the `SceneJoint` line's exact shape.
  The `WorldInternal` block should gain
  `contacts(): { a: string; b: string; point: Vec2; normal: Vec2; separation: number; impulse: number }[]`
  with a note that it is **one entry per contact point**.
- **To `ui-dev` (T015)**: `w.contacts()` is live per sub-step. Four things to build against:
  (1) it returns one entry **per point**, so a pair appears twice and `contacts().length !== stats().contactCount`;
  (2) `impulse` is that point's normal impulse — sum a pair's entries to get what `contactBegin`
  reported; (3) a **settled pile reports nothing at all**, so markers vanish when it sleeps and
  reappear on a nudge — this is correct and needs to be in the overlay's legend or a user will
  file it as a bug; (4) the point lags the drawn pose by one sub-step of motion (Traps below), so
  do not draw a marker as if it were attached to the rendered body. Also: stop addressing fields
  as `f{k}` — `serialize()` now emits `scene.fields[k].id` and `addField` accepts an `id`, so the
  field tool can round-trip a named field.
- **To `spec-auditor`**: the §5 "contact points and normals" MUST is now reachable from the core.
  The caveat worth recording as a stated limitation, not a gap: the geometry is one sub-step old
  and a sleeping island reports none.

**Traps**
- **`contacts()` is prepare-time geometry, not post-integration geometry.** `prepareContacts`
  (step 8) writes `cp.px/py` and `cp.sep` and nothing after it updates them — `solveContactPositions`
  moves bodies, not points. So the point describes the pose *before* `integratePositions` (step 10)
  and trails the body by up to one sub-step of travel. Measured exactly on a frictionless box at
  4 m/s: after `n` sub-steps the point is at `-0.5 + n·v·h` while the body has moved `(n+1)·v·h`.
  That is 6.7 cm at 4 m/s and 7.6 cm for `01-projectile`'s rolling circle. It is still live
  per-sub-step data and fixes the first-touch problem the task was raised for; it is not
  pixel-aligned with the rendered body, and anyone who assumes it is will chase a phantom offset.
- **A sleeping island has no contacts, and that is not the same as not touching.** The pipeline
  drops a pair with no awake-and-dynamic side (step 5), so a settled pile produces zero
  constraints while `st.touching` still holds every pair (`carryFrozen`). Any future accessor
  reporting "what is touching" must read the touching set, not the contact array; `contacts()`
  deliberately reads the contact array because points and impulses only exist there.
- **Two uid-keyed snapshots now exist in `WorldState` and they answer different questions.**
  `contactA/contactB` are *indices* for `buildIslands`, written at step 7 and valid only inside the
  sub-step. `contactUidA/contactUidB` are *uids* for `contacts()`, written at step 12 and valid
  until the next sub-step. Do not merge them: the island builder needs indices and the debug
  reader must survive a removal.
- **A supplied handle id must not consume its counter, and `allocId`'s thunk is what guarantees
  it.** `addField` passing `desc.id` straight through was not enough on its own — had `generate`
  been eager, loading a serialized scene would advance `nextField` once per named field, the
  counters would diverge from the original run, and the §3 round-trip would stop being exact
  *only* for a world whose fields were all named. There is a test asserting `nextField` stays `0`
  across a named `addField`.
- **A peer's mutation-verification window got into my scratch copy and produced three false
  mutation results.** I tarred the working tree at 05:37 while another agent had
  `src/core/world/serialize.ts` flipped to `touching: []`; the poisoned copy reported M2 and M10
  as *surviving* (they both die) and truncated two other runs. PROTOCOL §4a warns that a commit is
  a measurement of the tree; **so is a `tar`, a `cp -r` and a `git archive`**. Verify a scratch
  copy against the live tree (`diff -r -q`) before trusting a single number out of it — it is one
  command and it was the difference between 15/16 and a wrong 14/16.
- **`src/core/world/**` is not single-owner in practice even when the boundary says it is.** T019
  owns `test/core/world/**` and legitimately mutates `src/core/world/*.ts` to verify its tests.
  Anyone measuring this directory should expect transient edits they did not make.

**Factory feedback**
- The brief fixed three conventions and left a fourth undecided in a way only visible once the
  code existed: "`impulse` is the accumulated normal impulse, the same quantity `SimEvent.impulse`
  reports" is self-consistent only if `contacts()` returns one entry per *pair*, and §5's "contact
  points and normals" needs one per *point*. I chose per-point and said so, but a brief that
  names a type signature should say whether a two-point manifold is one row or two — it is the
  difference between `0.0818` and `0.1635` in the UI, and the gatekeeper has to re-derive which
  one was meant. Cheap fix: state the row granularity whenever the return type is a list.

### Addendum — physics-dev — 2026-12-04T05:52:00Z — `build` is red, and it is not mine

The gatekeeper will see `GATE_RESULT FAIL :: boundaries:PASS seals:PASS constraints:PASS api:PASS
build:FAIL`. It was PASS twice during this task (05:42 and 05:47) and went red while I was writing
the handoff. Attribution, so nobody has to re-derive it:

- `npx tsc --noEmit` → one error, `test/core/solver/chain.test.ts(167,5): TS2349 This expression is
  not callable. Type 'void' has no call signatures.`
- `npx vitest run` → `3 failed | 878 passed (881)`, all three in
  `test/core/solver/chain.test.ts` ("a simultaneous elastic chain (D028)").
- `src/core/solver/contacts.ts`, `src/core/solver/tuning.ts`, `test/core/solver/tuning.test.ts`
  and `test/core/world`-adjacent nothing: all modified in the tree, none by me, all inside T018's
  boundary (D028 restitution chain).
- My own surface is green at the same instant: `npx vitest run test/core/world` →
  **117 passed (117)**, and 76 of 77 test files pass. `boundaries` reports 0 unowned files.

This is `FAIL (not attributable)` by PROTOCOL §4b: T018 is mid-flight in `src/core/solver/**` and
nothing in that failure touches `src/core/world/**`. Re-gate after T018 lands rather than sending
this task back.
