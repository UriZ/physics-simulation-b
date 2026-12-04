# Defects

Filed by `invariant-engineer`, `browser-qa` and `gatekeeper`. Fixed by `physics-dev`,
`solver-surgeon` or `ui-dev` — never by the filer. Format is in the invariant-engineer definition.

<!-- open defects first -->

### D001 — `pushBody` leaves a ghost body when `recomputeMass` throws — severity: major
**Found by**: `gatekeeper` on T002 (mutation/robustness sweep), not by the task's own tests.
**Oracle**: none yet — found by inspection, needs one.
**Repro**: `pushBody` with `{ kind: 'box', width: 1e200, height: 1e200 }` or
`{ kind: 'circle', radius: 1e200 }`.
**Measured**: after the `RangeError`, store has `count: 1`, `mass: 0`, `invMass: 0` and a live
`byId` entry — a zero-inverse-mass ghost body.
**Expected**: the store is untouched, as it is for the shape-rejection path.
**Hypothesis**: confirmed, not a guess. `makeShape` checks extents for *finiteness* but not for
overflow, and the asymmetry is the cause: the polygon path rejects a non-finite area inside
`makeShape`, while the circle and box closed forms do not. `s.count` is incremented and the row
written before the mass is derived, so the throw happens after the store is already mutated.
**Scope note**: this makes T002's handoff claim "a `RangeError` from a bad desc leaves `count`
untouched and the store uncorrupted (tested)" true for the path it tested and false for this one.
**Fix**: inside `src/core/bodies/**` — derive the mass before `s.count = i + 1`, or add the same
`Number.isFinite(area)` check to the circle and box closed forms. Three lines plus a test.
**Status**: assigned T007

### D002 — a non-finite `position` or `angle` is accepted silently — severity: major
**Found by**: `gatekeeper` on T002.
**Repro**: `addBody({ shape: {...}, position: { x: NaN, y: 0 }, angle: NaN })`.
**Measured**: body created with `cx = NaN`; `BodyState.position.x` serialises to JSON `null`,
which then reloads as a *different scene*. Related, same class: two `pushBody` calls with a
duplicate `id` leave `count: 2` with `byId.size: 1`.
**Expected**: untrusted scene input is rejected or sanitised at the boundary, never stored, and
never logged to the console (§7.3).
**Hypothesis**: `pushBody` validates the shape desc thoroughly and the *pose* not at all. The
gatekeeper judged this `world.md`'s scene-validation responsibility rather than `bodies.md`'s,
which is why it did not count it against T002 — but it had no owner, which is the actual defect.
**Fix**: owned by the `world.md` implementation. `loadScene` and `addBody` must validate pose and
id before reaching `pushBody`. Id uniqueness is already assigned to the world by contract.
**Status**: assigned T008 (world) — carried into that brief

### D003 — two weak assertions in T002's suite — severity: minor
**Found by**: `gatekeeper` on T002.
1. `test/core/foundation/shape.test.ts:55` — `expect(Math.hypot(nx,ny) - 1).toBeLessThan(1e-12)`
   is one-sided (no `Math.abs`), so a unit-length failure in one direction passes. Harmless in
   practice because the same test pins the square's four normals to exact literals.
2. The `localC === (0,0)` fast path in `originOf`/`setOrigin` is **not covered**: deleting it from
   both leaves all 85 tests green. The gatekeeper worked out why — with `localC` exactly zero the
   slow path computes `cx - 0`, exact for every finite `cx` including `-0`, so in `originOf` the
   fast path is a pure trig saving with no observable difference. Only `setOrigin` differs
   (`-0 + 0 === +0`), and only for a `-0` input. So T002's claim "every circle and box round-trips
   bit-identically" is true, and its parenthetical "(and a `-0` in a scene file survives)" is true
   of `setOrigin` alone and is the one thing no test asserts.
**Fix**: add `Math.abs`; add one assertion that `setOrigin` preserves a `-0` origin.
**Status**: assigned T007
