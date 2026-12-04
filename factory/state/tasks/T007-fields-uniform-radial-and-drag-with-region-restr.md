---
id: T007
title: Fields: uniform, radial and drag, with region restriction
stage: core-unit
owner: physics-dev
status: done
attempt: 1
base: 7f667e72255c51b47c90f7eaf172cb306e1f33b2
budget: 3
allowed:
  - src/core/fields/**
  - test/core/fields/**
forbidden: []
depends_on:
  - T002
contracts:
  - factory/contracts/fields.md
---

## Brief

Implement `factory/contracts/fields.md`: the three §2 field kinds — `uniform`, `radial`, `drag` —
each restrictable to a `Region` (`all`, `aabb`, `circle`). All three are §4 MUST.

### What the spec actually says, which is easy to get subtly wrong

- `uniform.force` is **force per unit mass** (§2 comment). So it is an *acceleration*: apply it as
  `v += force * h`, not `v += force * invMass * h`. A heavy and a light body must respond
  identically, exactly as gravity does. Getting this backwards produces a field that looks right
  until two different masses enter it.
- `radial.strength` **positive attracts** (§2). Sign errors here are invisible in a still frame
  and obvious in `06-attractor`, which is the scene that grades it.
- `falloff` is `'none' | 'linear' | 'inverseSquare'`, and `fields.md` fixes the magnitudes as
  `strength`, `strength/r` and `strength/r²`. Do not invent a different normalisation —
  `scene-author` derives `06-attractor`'s orbital radii from these exact formulas, so changing
  them silently breaks that scene's assertions.
- `drag.linear` and the optional `drag.angular` oppose motion. `fields.md` gives `maxDragFactor`
  to stop a large `linear * h` from reversing a body's velocity instead of damping it — a drag
  that overshoots zero is an energy *source* and will show up in an energy oracle as injection.
- Region membership is tested **at the centre of mass** (`fields.md`), not by shape overlap. State
  that in a test so nobody later "improves" it into an overlap test and changes every scene.

### Non-negotiable interactions with what already exists

- **Fields never wake a sleeper** — `ADR-006` and `factory/state/TRAPS.md`. A world-sized drag
  field would otherwise keep all 300 bodies awake forever and `08-stress-300` would never hold
  60 fps. There is already a test in `test/core/islands/sleep.test.ts` asserting a per-step force
  does not wake a sleeper; do not break it, and skip sleeping bodies when accumulating.
- Gravity is **not** a field — it lives in `src/core/bodies/integrate.ts`. Do not reimplement it.
- Static bodies are unaffected: skip them rather than relying on `invMass === 0`, and never write
  `mass * x` anywhere (`TRAPS.md`, the `Infinity * 0` trap).
- `minRadius = 1e-3` guards the radial singularity. A body exactly at the attractor centre must
  produce a finite force, not `Infinity` or `NaN`.

### Tests

- Each field kind × each region kind, including a body just inside and just outside each region
  boundary.
- Two bodies of very different mass in a `uniform` field get bit-identical velocity change
  (`Object.is`, not `toBeCloseTo`) — this is the per-unit-mass requirement.
- `radial` with positive strength pulls *towards* the centre; each `falloff` matches its
  closed-form magnitude at two radii.
- A body at the exact attractor centre stays finite.
- `drag` with an absurdly large `linear` damps towards zero and never reverses velocity.
- A sleeping body in every field kind is untouched and stays asleep.
- Determinism: the same world with fields stepped twice is bit-identical.

## Acceptance

- [ ] `node factory/gates/gate.mjs core-unit --task T007` exits 0
- [ ] Every export in the contract exists with its exact signature
- [ ] All three field kinds × all three region kinds work, each with a boundary test
- [ ] `uniform` is per-unit-mass, proven by a bit-identical heavy-vs-light test
- [ ] Each `falloff` matches its closed form; positive `strength` attracts
- [ ] A body at the radial centre produces a finite force
- [ ] `drag` cannot reverse velocity at any `linear` value
- [ ] Sleeping and static bodies are skipped — tested, and the existing islands sleep test still
      passes

## Handoff — physics-dev — 2026-12-04T00:27:22Z
**Result**: DONE
**Gates**: `GATE_RESULT PASS :: boundaries:PASS constraints:PASS unit:PASS` (unit: 28 files, 330 passed | 1 skipped)
**Files touched**: `src/core/fields/{tuning,region,store,apply}.ts`,
`test/core/fields/{harness,region.test,store.test,apply.test}.ts` (453 src+test lines of code,
882 with comments). Nothing outside the boundary; the islands sleep test was not touched and
still passes.

**What I did**:
- `region.ts`: point-in-region for `all`/`aabb`/`circle`, `undefined` → whole world. Boundaries
  **inclusive** on every kind. A negative or `NaN` circle radius is empty (`!(r >= 0)`), not a
  mirrored circle; an inverted `aabb` is empty by the comparison itself. An unrecognised `kind`
  returns `true` (same as `undefined`) — a scene with a typo'd region keeps its field, which is
  the louder failure than the field silently vanishing.
- `store.ts`: `count`/`id[]`/`desc[]` plain arrays (a world has a handful of fields, and
  `serialize` re-emits the desc verbatim). `pushField` deep-copies the desc field-by-field, so a
  caller mutating its own object afterwards cannot change the sim; the copy happens *before* any
  store mutation so an unknown kind throws `RangeError` with the store untouched. Absent
  optionals are omitted, not written as `undefined`. `removeFieldAt` is an order-preserving
  splice (insertion order is application order, ADR-004).
- `apply.ts`: one pass per field over all bodies, field insertion order outer / body index inner.
  `uniform` is `v += force * h` with **no mass term**; nothing in the file reads `mass` or
  `inertia`. Skip is by flag bit `Static | Asleep` (never `invMass === 0`), so sensors are
  affected and sleepers and statics are not — and nothing here can wake anything.
- `radial`: `d = center - position` (so `strength > 0` attracts), `r = max(dist, minRadius)`,
  magnitude `strength` / `strength/r` / `strength/r²`, and the direction is divided by the same
  `r`. That double use of `r` is what makes the centre safe: at `dist = 0` the numerator is
  exactly `0`, so the result is a finite `0` rather than `0/0`, and inside `minRadius` the
  magnitude stops growing *and* the direction shrinks linearly to zero.
- `drag`: multiplicative, `v *= 1 - min(rate*h, maxDragFactor)` with the rate clamped by
  `rate > 0 ? rate : 0` — that form (not `Math.max`) maps a negative rate *and* a `NaN` rate to
  0. At the clamp the factor is exactly 0, and the write is `lf === 0 ? 0 : v*lf` so full drag
  produces `+0` rather than `-0` for a negative velocity.
- Every kind skips its whole body loop if its hoisted per-field scalars are non-finite (and
  `applyFields` returns early on a non-finite `h`), which makes the contract's "never produces a
  non-finite velocity" true for an arbitrary desc, not just for the two cases `fields.md` names.
- Tests: 66, including the full 3 kinds × 4 region cases (`omitted`, `all`, `aabb`, `circle`)
  matrix with a body **on** each boundary (inside) and `1e-9` past it (outside).

**What is not done**: none of the committed scope. Not mine and still absent by design: the
`buoyancy` fourth kind (ADR-001 stretch), explosion/wind fields (MAY), handle-id allocation and
the `serialize()` projection of the field store (`world.md`), and the call site — nothing invokes
`applyFields` yet because `src/core/world/` does not exist. See **Requests**.

**Numbers**:
- `FIELD.minRadius = 1e-3`, `FIELD.maxDragFactor = 1.0` — unchanged from the contract, not tuned.
- Drag factor at `h = 1/60` reaches exactly 0 at `linear >= 60`; the test sweeps
  `1, 59, 60, 61, 1e3, 1e9, MAX_VALUE, Infinity` and asserts no sign change at any of them.
- Closed-form radial check uses `strength = 12` at `r = 2` and `r = 4`: `none` → `12, 12`;
  `linear` → `6, 3`; `inverseSquare` → `3, 0.75`. `scene-author` can take `06-attractor`'s
  circular-orbit speed straight from `v = sqrt(strength/r)` for `inverseSquare`.
- Mutation-tested six mutants to prove the suite bites, each killed: `uniform` × `invMass`
  (4 fails), radial sign flip (4), subtractive drag (3), `Asleep` dropped from the skip mask (3),
  `minRadius` removed (2), region check removed (6). Mutants were reverted; `git diff` on
  `src/core/fields/` is clean against the committed version.
- Full suite 4.7 s. Field pass is O(fields × bodies) with per-field scalars hoisted; no
  allocation in the loop.

**Requests**:
- To `physics-dev`/whoever owns `world.md`: call `applyFields(fs, s, h)` once per sub-step
  **before** `integrateVelocities`, or at least before the solver — it writes velocities, not the
  force accumulator, so `clearForces` neither helps nor hurts it. Order between fields and
  gravity does not matter for `uniform`/`radial` (both are additive) but it *does* for `drag`:
  calling `applyFields` after `integrateVelocities` drags this sub-step's gravity increment too,
  which is the more physical choice and the one I would pick. Pin it in `world.md` either way —
  it changes every scene's numbers by a sub-step of damping.
- To the same owner: `applyFields` does **not** consult the island set, by design. It cannot wake
  anything, so it needs no island input; do not pass one "for symmetry".
- To `core-architect`: `fields.md` specifies no `fieldToDesc` projection. `fs.desc[k]` is already
  a defensive copy of exactly a `FieldDesc`, so `serialize()` can emit it directly — but it must
  **copy again** on the way out if `Scene` objects are handed to user code, or a caller can
  mutate live sim state through the scene it was given.

**Traps**:
- **`uniform.force` is an acceleration. There is no mass term anywhere in `src/core/fields/`.**
  The heavy-vs-light test uses `Object.is`, not `toBeCloseTo`, because an `invMass` factor is
  invisible at `density: 1` — every disc in a naive test weighs the same and the bug ships. If
  you add a field kind, express it as an acceleration too.
- **Fields write velocities directly, not `fx`/`fy`.** Two consequences: `clearForces` has no
  effect on them, and a drag field's result depends on whether gravity has already been
  integrated this sub-step. Anything that assumes "all external influence arrives via the force
  accumulator" is wrong about this module.
- **Region membership is the centre of mass, at a point.** A body is fully in or fully out, and a
  10 m body centred 1 m outside an `aabb` is outside. `regionContains` takes `(x, y)` and not an
  AABB precisely so this cannot be "improved" into an overlap test; `06-attractor`'s radii depend
  on the point test. Boundaries are inclusive.
- **`radial` divides by `max(dist, minRadius)` twice** — once for the falloff magnitude and once
  to normalise the direction. Replacing the direction divisor with the true `dist` reintroduces
  `0/0` at the centre, and the symptom is one `NaN` body that poisons everything it contacts.
  There is no `if (dist === 0)` branch and there should not be one.
- **A drag field reaching the clamp writes `+0`, deliberately**, via `lf === 0 ? 0 : v*lf`. Plain
  `v *= 0` gives `-0` for a negative `v`, which `Object.is`/`toEqual` distinguish and which does
  not survive a JSON round-trip — the same trap as `jUpper` in T005.
- **A sensor *is* affected by fields.** Sensors are excluded from contact response only. Every
  "skip these bodies" mask elsewhere in the engine is a different mask from this one; copying
  `FROZEN` from `integrate.ts` is correct, copying a contact filter is not.
- **A non-finite desc skips the field silently** rather than throwing or writing `NaN`. If a
  scene's field appears to do nothing, check `Number.isFinite` on its numbers before suspecting
  the region. `world.md`'s loader should sanitise and report via `missing` so this path is never
  the user's first clue.
- **Nothing calls `applyFields` yet.** It is unreachable from any pipeline, so a `core-unit`
  green here is not evidence that fields work *in a world*. The first real test of the sign and
  the falloff is `06-attractor`.

**Factory feedback**:
- The brief and `fields.md` disagreed on nothing, which is new and worth recording — but both are
  silent on the one thing I could not settle inside my boundary: **where in the sub-step
  `applyFields` is called**. For `uniform` and `radial` it is a free choice; for `drag` it is a
  physics decision that changes every scene's damping and that no test in my boundary can pin.
  Contracts specify signatures and units well and pipeline *position* not at all — `joints.md`
  had the same gap (T005's handoff leaned on a test harness to encode the order). Suggest
  `world.md` carry a numbered sub-step list that each module contract points into, so "step 7"
  is a citable fact rather than something each implementer re-derives and the integrator
  guesses.

## Gate — attempt 1 — 2026-12-04T00:46:02Z
**Verdict**: PASS
**Scripts**: boundaries → PASS (20 files in boundary, 0 unowned, 0 forbidden) · seals → PASS
(49 sealed files across 5 tasks intact; 4 T002 files changed but authorised to open task T010) ·
constraints → PASS (29 core files, no banned deps, no DOM/entropy) · unit → PASS (tsc PASS;
29 files, 374 passed | 1 skipped)

```
GATE_RESULT PASS :: boundaries:PASS seals:PASS constraints:PASS unit:PASS
```

| # | Acceptance item | Result | Evidence |
|---|---|---|---|
| 1 | `gate.mjs core-unit --task T007` exits 0 | PASS | `GATE_RESULT` line above, run on a tree with only `factory/state/seals.json` dirty (someone else's T002 re-seal, see finding 6) |
| 2 | Every contract export exists with its exact signature | PASS | `FieldStore`/`createFieldStore`/`pushField`/`removeFieldAt` `src/core/fields/store.ts:12,18,66,76`; `applyFields` `apply.ts:33`; `regionContains` `region.ts:15`; `FIELD` `tuning.ts:8`. Shapes match `fields.md` §Exports verbatim, incl. `pushField → number` and `removeFieldAt → void` |
| 3 | 3 field kinds × 3 region kinds, each with a boundary test | PASS | `test/core/fields/apply.test.ts:22-48` generates 3 kinds × 4 region cases (`omitted`, `all`, `aabb`, `circle`) = 20 tests; for `aabb` and `circle` the "inside" point is exactly **on** the boundary and the "outside" point is `+1e-9` past it. Region unit coverage incl. inverted aabb, zero/negative/NaN radius: `region.test.ts:20-65` |
| 4 | `uniform` is per-unit-mass, proven bit-identically | PASS | `apply.test.ts:51-67`: mass ratio asserted `> 1e5`, then `Object.is(vx[light], vx[heavy])`. Mutant M1 (`+= dvx * s.invMass[i]`) → **4 failures**, exactly as the handoff claims. `grep -n "mass\|inertia" src/core/fields/*.ts` returns comments only — no mass term exists in the module |
| 5 | Each `falloff` matches its closed form; positive `strength` attracts | PASS | Re-derived independently, `strength = 12` at `r = 2, 4`: `none → 12, 12`; `linear → 6, 3`; `inverseSquare → 3, 0.75`. All six match `apply.test.ts:111-131` and `apply.ts:83-85`. Orbital identity also re-derived: `a = strength/r²` and `a = v²/r` ⇒ `v = sqrt(strength/r)` — the handoff's formula for `scene-author` is correct. Sign: `apply.ts:76-77` is `center − position`, asserted both ways at `apply.test.ts:86-99`; mutant M2 (sign flip) → 4 failures, M14 (`inverseSquare → linear`) → 2, M17 (dx/dy swapped) → 4 |
| 6 | A body at the radial centre produces a finite force | PASS | `apply.test.ts:145-159`: all three falloffs at `strength = 1e6`, finite **and** exactly `0` (the double use of `r` at `apply.ts:82,86`). Mutant M6 (`minRadius` floor removed) → 2 failures, M15 (direction divisor `r → dist`) → 2. Advisory limit in finding 4 |
| 7 | `drag` cannot reverse velocity at any `linear` | PASS | `apply.test.ts:204-221` sweeps `1, 59, 60, 61, 1e3, 1e9, MAX_VALUE, Infinity` and bounds each component inside `[0, v0]`. Re-derived the factor myself at `h = 1/60`: `60 * (1/60) === 1` exactly, so `lf` is exactly `0` from `linear = 60` upward and `0.01666666666666672` at `59` — never negative at any of the eight values, and `Math.min(…, maxDragFactor)` is what forbids it. Mutants M10 (clamp removed) → 3, M11 (`maxDragFactor 1.0 → 2.0`) → 2, M3 (subtractive drag) → 5, M12 (`-0` guard removed) → 1 |
| 8 | Sleeping and static bodies skipped; islands sleep test still passes | PASS | `apply.test.ts:269-309` — per kind, a sleeper keeps `{0,0,0}`, stays `isAsleep`, keeps `sleepTimer === 0`; a static keeps a hand-written non-zero velocity and `mass === Infinity`. `test/core/islands/sleep.test.ts:457` untouched (`git diff` shows no change) and green in the 374. Mutants M4 (`Asleep` dropped) → 3, M5 (`Static` dropped) → 3 |

**Mutation sweep**: 32 mutants, run in a clean copy of the tracked tree **outside the repo**
(`$SCRATCH/mut3`, `node_modules` symlinked, baseline verified `tsc` clean + 374 green before the
sweep; the working tree was never mutated). Each mutant ran the **full** suite plus `tsc --noEmit`,
then was reverted. **29 killed, 3 survivors.** All six mutants the handoff claims are reproduced
with the claimed failure counts (M1 4, M2 4, M4 3, M6 2, M7 6; the subtractive-drag mutant gave 5
rather than 3 because my form of it also damps `w`). Also killed: region boundary made exclusive
on aabb (4) and circle (5), `falloff` default `none → linear` (1), `angular` default `0 → 1` (2),
negative-`linear` clamp removed (2), both finiteness guards removed (1 each), `region all → false`
(7), `region undefined → false` (19), `removeFieldAt` swap-with-last (1), desc stored by reference
(3), shallow `cloneVec2` (2), `pushField` mutating `count` before cloning (1), field loop skipping
the last field (30), drag applying `lf` to `w` (2), uniform writing `w` (1).

**Residue findings** (all advisory — none blocks):

1. **Surviving mutant: `apply.ts:104`, `if (lf === 1 && af === 1) return` → `if (lf === 1) return`
   kills no test.** No test exercises an *angular-only* drag. `{kind:'drag', linear: 0, angular: 2}`
   works in the shipped code (probe: `w` goes `1 → 0.9666666666666667`, `vx` unchanged), but
   nothing pins it — `apply.test.ts:195` is the mirror case (`linear: 5`, `angular` omitted), which
   leaves `lf !== 1`. A scene that damps spin only is plausible, and the line that makes it work is
   unprotected. One test: `{linear: 0, angular: 2}` must change `w` and not `vx`.
2. **Surviving mutant: `apply.ts:34`, deleting `if (!Number.isFinite(h)) return` kills no test.**
   `apply.test.ts:385-393` ("is a no-op for an empty store or a non-finite `h`") passes without the
   guard, because the only field in it is `uniform` and `dvx = 1 * NaN` is then caught by the
   *uniform's own* finiteness guard at `apply.ts:54`. The `h` guard is the sole protection for the
   drag path: with it removed, `{kind:'drag', linear: 1}` at `h = NaN` gives `lf = 1 − min(NaN,1) =
   NaN` and writes NaN velocities. Same weak-assertion class as D003. Add a `drag` (and a `radial`)
   desc to that test's loop.
3. **Surviving mutant: `region.ts:32-36`, unrecognised `kind` → `false` kills no test.** The `true`
   is a deliberate, documented choice (a typo'd region keeps its field — the louder failure), and
   `store.ts` cannot produce such a region, but `regionContains` is exported and a hand-built or
   scene-loaded region can reach it. An undocumented-by-test decision is one a later refactor
   flips for free. One assertion in `region.test.ts` pins it.
4. **The handoff over-claims the finiteness invariant.** It says the per-field guards make
   "`applyFields` never produces a non-finite velocity" true "for an arbitrary desc, not just for
   the two cases `fields.md` names". Three counter-examples, all run against the shipped code:
   (a) `{kind:'drag', linear: Infinity}` at `h = 0` → `vx = vy = NaN` (`Infinity * 0 = NaN` inside
   `Math.min`, and `h = 0` passes the finite-`h` guard); (b) `{kind:'radial', strength: 1e308}` with
   a body exactly at the centre → `NaN, NaN` at **every** falloff, because `mag * h / minRadius`
   overflows to `Infinity` and `Infinity * 0 = NaN`; (c) the same desc `1e-6` off-centre →
   `-Infinity, NaN`. The overflow threshold is ~`1e298` for `none` and ~`1e298` for
   `inverseSquare`, and `h = 0` is not reachable from a fixed sub-step, so no scene can hit either
   — the *contract's* invariant (which scopes itself to "a radial field at exactly its own centre"
   and "a drag field with a huge `linear`") does hold, and `apply.test.ts:365-383` covers the
   non-finite descs. The claim of generality is what is wrong, and T012 should not build on it:
   `world.md`'s loader must sanitise field numbers rather than rely on this module absorbing
   anything. Narrow the sentence, or clamp `a` in `applyRadial` and `lf`/`af` in `applyDrag`.
5. **`fields.md` contradicts itself about what fields write, and an islands test inherited the
   wrong half** (neither is in T007's boundary; for `core-architect` and the T012 owner). The
   contract's opening line calls this "the only module that writes to the body force accumulators
   besides gravity", while its own Exports comment and Conventions say it writes velocities
   directly — the implementation follows the latter, correctly. Consequence: the test the brief
   points at, `test/core/islands/sleep.test.ts:457` ("does not wake anything for a force written
   into the accumulator (fields)"), writes `s.fx/s.fy` and never calls `applyFields`, so it is a
   valid ADR-006 test of the *accumulator* path but is not evidence about this module. The real
   ADR-006 coverage for fields is `apply.test.ts:271-282`, which exists and passes. Fix the
   contract's first line and that test's comment.
6. **Not attributable, noted for the record**: `factory/state/seals.json` was modified in the
   working tree during this gate (a T002 re-seal with note `"gatekeeper PASS attempt 1
   (post-T010)"` and new hashes for `bodies/store.ts` and two `test/core/bodies/` files). Not
   T007's, does not touch `src/core/fields/**` or `test/core/fields/**`, and the four affected
   files are the ones the `seals` gate already reports as authorised to open task T010. The tree
   was otherwise clean, so every red/green above is attributable.

**Blocking**: none.

**Advisory**: findings 1-3 are three small test additions that would take the fields suite from
29/32 to 32/32 mutants killed; worth folding into whatever task next opens this boundary rather
than reopening T007. Finding 4 is a one-sentence correction to the handoff plus a `world.md`
loader duty. Finding 5 is a contract edit. The handoff's own open Request — **where in the
sub-step `applyFields` is called** — remains unresolved and is the one thing no test in this
boundary can pin; `drag` makes it a physics decision, not a free choice, and it belongs in
`world.md` before `06-attractor` or any damped scene is authored.
