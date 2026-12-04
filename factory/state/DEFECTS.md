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

### D004 — islands: no test supplies a high-index-first edge; the textbook union passes anyway — severity: major
**Found by**: `gatekeeper` on T006, mutation M20.
**Repro**: in `src/core/islands/build.ts`, replace the union body (lines 78-79) with the textbook
first-root-wins `parent[rb] = ra`.
**Measured**: all 45 islands tests pass. The gatekeeper's probe kills it with 2 failures.
**Why it matters**: `ADR-007` explicitly forbids that union ("the root choice must not depend on
traversal history"), and it produces garbage numbering because `build.ts:140` reads
`out.islandOf[r]` for a root above `i` that the ascending scan has not written yet. Island
numbering is the one property the solver's Gauss-Seidel order — and therefore every determinism
oracle — rests on.
**Root cause of the gap**: every contact pair in both test files is written low-index-first, and
the one test named "is independent of the order edges are supplied in" permutes the *sequence* of
pairs but never the *orientation within* a pair, so its name over-claims what it asserts.
`jointA`/`jointB` come from the `JointStore` where the caller chose which body is A, so
high-first edges are expected input, not hypothetical.
**Fix**: lift the gatekeeper's three probe tests (contact high-first, joint high-first, descending
chain) into `test/core/islands/build.test.ts`. They already pass against the shipped code — this
is a coverage fix, not a behaviour fix.
**Status**: assigned T010

### D005 — islands: no boundary-value test on the three tuning numbers — severity: minor
**Found by**: `gatekeeper` on T006, mutants M5 (`>` vs `>=` on the timer) and M15 (`<=` vs strict
`<` on both tolerances) — both survived.
**Why it is currently unobservable**: at `h = 1/60` the sleep timer never lands exactly on `0.5`,
so the comparison operator cannot be distinguished. At `h = 0.25` two additions give exactly `0.5`
and the mutants diverge by a full sub-step.
**Why it will stop being unobservable**: `src/core/islands/tuning.ts` belongs to `solver-surgeon`.
The moment those three numbers are retuned, the relationship between `h` and `timeToSleep`
changes and these comparisons start to matter — silently.
**Fix**: tests at `|v| === linearTolerance`, `|w| === angularTolerance`, and a `h = 0.25` timer
case. All three pass against shipped code and kill both mutants.
**Status**: assigned T010

### D006 — islands: "a sensor overlap does not wake a body" rests on inference across two files — severity: minor
**Found by**: `gatekeeper` on T006.
`build.test.ts:270` covers the mechanism (a sensor contact is not an island edge) and mutant M11
bites, but nothing asserts the *consequence* — that an awake sensor overlapping a sleeping island
leaves it asleep. The gatekeeper probed it; it passes.
**Fix**: one test. **Status**: assigned T010

### D007 — `updateSleep` can leave a body asleep with non-zero stored velocity — severity: minor, by design
**Found by**: `gatekeeper` on T006, finding 4.
If anything writes `vx` on a sleeping body without calling `wakeBody`, `sleepCandidate` goes
false, `sleepTimer` resets, `anyAwake` stays false, and the island stays asleep holding motion it
will never integrate. This is **correct per contract** — the pipeline owns the §2 mutation wake —
but it is silent, and it is the shape the `world.md` bug will take.
**Orchestrator decision**: not hardening in-module. The gatekeeper correctly declined to ask for
it, since it would change the contract's division of duty. Instead this is carried into the
`world.md` brief as a named failure mode, and the `invariant-engineer` gets an oracle for it:
*no body is ever asleep with non-zero velocity*. That catches it wherever it originates, which is
better than a local guard that hides a pipeline bug.
**Status**: carried into T0xx (world) brief + oracle requirement
