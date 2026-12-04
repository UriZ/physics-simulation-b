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
**Correction (T010)**: the two fixes are **not** alternatives, and the `makeShape` one does not
close the class. Four further descs reach the identical ghost body with a *finite* area:
`circle r=1e80` and `polygon` at `1e100` (area finite, `unitInertia` overflows), and any finite
area with a large enough density (`mass = density * area`). The polygon path held up as the
correct model has the same hole. Only ordering closes it, because the throw depends on the
density, which `makeShape` never sees.
**Fixed by (T010)**: both layers. (1) `makeShape` now rejects a non-finite area in the circle and
box closed forms, removing the documented asymmetry and the `boundingRadius: Infinity` shape.
(2) `recomputeMass`'s body is factored into a pure `deriveMass(shape, density, isStatic, id)` in
`material.ts`, which `pushBody` calls as a pre-flight *before* writing any column — so the
`RangeError` leaves the store untouched by every route, including the density one. The
`TRAPS.md` ordering invariant is preserved: nothing was reordered, only a check added ahead of
the mutation.
**Status**: fixed (T010)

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
**Fixed by (T010)**: D003.1 — `Math.abs` added at `shape.test.ts:56`, and at the two other
`hypot` assertions in the same file (lines 104 and 161) which had the same one-sided form.
Verified by mutating `nx[i] = ey / len` to `ey / len * 0.5`: the one-sided assertion passes the
half-length normal (`hypot - 1 === -0.5 < 1e-12`), the two-sided one rejects it.
D003.2 — one test, `state.test.ts` "setOrigin preserves a -0 origin component on a centred
shape". Deleting `setOrigin`'s fast path fails it. Deleting `originOf`'s fast path leaves the
whole suite green, as the gatekeeper predicted, so there is deliberately **no** test asserting
that one is observable; the comment on the new test says so, to stop the next reader adding one.
**Status**: fixed (T010)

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
**Fixed by (T010)**: three tests folded into `build.test.ts`'s "numbering and determinism" block,
asserting `islandOf` as well as membership. The over-claiming test is renamed to "is independent
of the sequence the edge **pairs** are supplied in", with a comment pointing at the orientation
axis. Mutation-verified: `parent[rb] = ra` (M20) kills the contact and joint cases; union-by-
*higher*-index kills 7 tests including both. **The descending-chain test does not kill M20** — a
one-island partition is orientation-invariant, so numbering stays `[0,0,0,0,0]` either way. It
kills a different mutant (skipping edges where `a >= b`, i.e. "normalising" by dropping
high-first pairs) and is kept for that, not for M20. `src/core/islands/` untouched.
**Status**: fixed (T010)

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
**Fixed by (T010)**: two tests in `sleep.test.ts`. The tolerance one asserts `sleepCandidate`
directly at the boundary and one ULP inside it (`tol * (1 - Number.EPSILON)`), which kills M15
without needing 200 sub-steps. The timer one uses `h = SLEEP.timeToSleep / 2` rather than a
literal `0.25`, so it keeps landing exactly on the boundary after a retune — `x/2 + x/2 === x` is
exact for any double — and kills M5. `src/core/islands/` untouched.
**Status**: fixed (T010)

### D006 — islands: "a sensor overlap does not wake a body" rests on inference across two files — severity: minor
**Found by**: `gatekeeper` on T006.
`build.test.ts:270` covers the mechanism (a sensor contact is not an island edge) and mutant M11
bites, but nothing asserts the *consequence* — that an awake sensor overlapping a sleeping island
leaves it asleep. The gatekeeper probed it; it passes.
**Fix**: one test.
**Fixed by (T010)**: `sleep.test.ts`, "an awake sensor overlapping a sleeping island leaves it
asleep" — the body sleeps while the sensor is a separate island, then the sensor contact is
supplied and the body must stay asleep. Dropping `contactAdmitted` from the union loop (M11)
fails it alongside the existing mechanism test, so the consequence is now pinned in the same file
as the sleep behaviour it is about. `src/core/islands/` untouched.
**Status**: fixed (T010)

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

### D008 — narrowphase: `fid`'s incident half can be built from array order and no test notices — severity: major
**Found by**: `gatekeeper` on T003, mutant M09 (survivor).
**Repro**: at `src/core/collide/narrowphase.ts:334,341`, replace `packFid(refIsB, refEdge, ie)` /
`(…, ie2)` with `packFid(refIsB, refEdge, c)` — the output slot counter.
**Measured**: all 53 collide tests pass.
**Why**: every `fid`-asserting test is a configuration where `ie = 0, ie2 = 1`, which the counter
reproduces exactly. The implementation is correct; the tests cannot tell.
**Why it matters**: `collide.md` forbids this explicitly ("never from a counter, a hash of floats,
or array order") because the solver matches warm-start impulses on `fid` across steps. Built from
array order, `fid` changes whenever clipping emits points in a different order, warm starting
resets every step, and a stack jitters — with nothing pointing back here. Same class as D004: the
property the solver depends on is unpinned, and the mutation is one a future tidier would make.
**Fix**: an incident-vertex-index assertion at a configuration where `ie != 0`.
**Status**: assigned T011

### D009 — narrowphase: `collidePair`'s speculative band is untested at the pair level — severity: major
**Found by**: `gatekeeper` on T003, mutant M19 (survivor).
**Repro**: drop `+ MARGIN` from the bounding-circle reject at `narrowphase.ts:366`.
**Measured**: all tests pass. Verified behaviourally different, not an equivalent mutant: two
r=0.5 circles at `(0,0)` and `(1.02,0)` give `collidePair = true, sep = 0.02` today and `false`
with the margin dropped, because `reach` falls from 1.04 to 1.00.
**Why**: every `collidePair` test is either deeply overlapping or 40 m apart, so the speculative
band is never exercised at this level — and ADR-010's entire anti-tunnelling approach rests on
that band existing.
**Fix**: one assertion in the band. **Status**: assigned T011

### D010 — narrowphase: two reject-path claims are true of the code but untested — severity: minor
**Found by**: `gatekeeper` on T003, mutants M24 and M27 (survivors).
- M24: removing `m.count = 0` from `collidePair`'s reject path (`narrowphase.ts:368`) survives.
  The handoff claims "every `false` path sets `m.count = 0`, so a caller that ignores the return
  value cannot read a stale manifold as live" — true of the code, but the only test asserting it
  checks a *fresh* manifold, where the assertion is vacuous.
- M27: removing the "both endpoints outside the side plane" clip rejection survives.
**Severity**: low — the contract's callers check the return value — but both are claims currently
resting on inspection. **Status**: assigned T011

### D011 — broadphase: the AABB bit-identity test only catches box-symmetric drift — severity: major
**Found by**: `gatekeeper` on T004.
`aabbs.test.ts` pins `computeAabbs`'s inlined polygon arithmetic against `shapeAabb` over 40
seeded **boxes**. A box's vertex set is symmetric under both coordinate sign flips, so its AABB
extents are identical whichever rotation row is negated: the mutant `wy = c*vy - sn*vx` is
bit-identical for every box and passes all 30 tests, while producing *wrong bounds* for an
arbitrary convex polygon — false negatives, i.e. the tunnelling class ADR-005 calls a correctness
bug. Arbitrary convex polygons up to 64 vertices are fully supported, so this is live, not
hypothetical.
**Fix**: add six rotations of one asymmetric triangle (`[(-0.5,-0.2), (0.9,-0.2), (0.1,1.3)]`) to
the existing loop. The gatekeeper verified this kills the mutant and passes on the real code.
**Status**: assigned T011

### D012 — broadphase: the stale-AABB guard does not fire in the normal case — severity: major
**Found by**: `gatekeeper` on T004.
The `RangeError` throws only when `aabbs.capacity < s.count`. `createAabbArrays` defaults to 256
and grows by doubling, so the normal case has spare capacity and nothing throws. Confirmed: 4
bodies, capacity 32, two bodies pushed at (50,50) without recomputing → `findPairs` returns
silently with rows 4 and 5 still `[0,0,0,0]`, a degenerate point box at the origin, emitting
false-positive pairs `(0,4)` and `(0,5)` and capable of missing every real pair those bodies have.
Exactly the symptomless tunnelling the guard was added to prevent.
**Note**: T004's `## Requests` tells the world-pipeline author that misuse "throws rather than
dropping pairs". That advice is wrong and the next consumer would have acted on it. The
*operational* advice is unchanged and correct: call `computeAabbs` every sub-step after any add or
remove.
**Fix**: a generation counter on the body store, compared in `findPairs`. Assigned alongside the
world pipeline, since that is the only caller.
**Status**: assigned T011 (guard) + carried into the world brief (the operational rule)

### D013 — broadphase: `maxPairs` clamp drops order-dependent pairs, only `count` asserted — severity: minor, no action
**Found by**: `gatekeeper` on T004. The `(minX[i], i)` tie-break is unobservable *because* the
`(a,b)` re-sort makes sweep order irrelevant — a desirable property, not a gap — with one
exception: once `maxPairs` clamps, *which* pairs are dropped depends on sweep order, and the clamp
test asserts only `count`. Recorded so nobody later mistakes "mutant survived" for "code wrong".
**Status**: wontfix (recorded deliberately)

### D014 — rigid distance joints violate the `linearSlop` invariant at >= 6 chained links — severity: minor
**Found by**: `gatekeeper` on T005, finding 5, with a measured N-vs-error table.
At the default 8 velocity / 3 position iterations, a chain of rigid distance joints holds its link
lengths within `linearSlop` up to 5 links and exceeds it from 6 onward. This is the expected
behaviour of a sequential-impulse solver with a fixed iteration count (ADR-002), not a coding
error — error grows with chain length because Gauss-Seidel propagates one link per iteration.
**Why it is filed anyway**: §4 MAY lists "rope as a joint chain", and `joints.md`'s invariant is
stated unconditionally. Either the invariant needs a stated link-count bound or the iteration
count does. Belongs to `solver-surgeon` alongside the real tuning pass, since iteration counts are
its file.
**Status**: open — assigned to the stability pass

### D015 — pendulum period tolerance is 10x looser than the measured error — severity: minor
**Found by**: `gatekeeper` on T005, finding 6.
The period test asserts 1% against the analytic `2π√(L/g)`; the measured error is +0.0043%. A
tolerance 200x the actual error cannot detect a real regression. Tighten to 0.1%.
**Status**: assigned T011

### D016 — three joint mutants survive for want of three tests — severity: minor
**Found by**: `gatekeeper` on T005, finding 4. Missing: a body with non-zero `localC` (an
off-centre polygon) anchoring a joint — which is the one configuration where the
centroid-relative-vs-origin-relative anchor distinction is observable; a revolute limit under a
load heavy enough to test the clamp hard; and one more named in the gate verdict.
**Status**: assigned T011

### D017 — rules: within-rule action order is unpinned and physically observable — severity: major
**Found by**: `gatekeeper` on T008, mutant N7 (survivor).
Reversing the within-rule action loop passes all 41 tests, yet "actions in `then` array order" is
named in both `ADR-004` and `rules.md`'s fixed-evaluation-order invariant — and it is
*observable in the physics*: a `[setMaterial, applyImpulse]` rule gives `vx = 1` in `then` order
and `vx = 4` reversed, because `setMaterial` changes `invMass` before the impulse reads it.
`ADR-004` names three ordering levels; two are pinned, this one is not.
**Fix**: two tests — `then: [emit 'one', emit 'two']` asserting `['one','two']`, and the
`[setMaterial, applyImpulse]` pair asserting `vx = 1`. The gate wrote both in a scratch copy and
confirmed they kill the mutant and pass unmutated.
**Status**: assigned T011

### D018 — rules: `if (step <= 0)` guard unpinned — severity: minor
**Found by**: `gatekeeper` on T008, mutant M25/N9 (survivor). Changing `<= 0` to `< 0` kills no
test. **Status**: assigned T011

### D019 — fields: angular-only drag is unprotected — severity: major
**Found by**: `gatekeeper` on T007, finding 1 (survivor).
`apply.ts:104`'s `if (lf === 1 && af === 1) return` can be weakened to `if (lf === 1) return` with
no test failing. No test exercises an angular-only drag. `{kind:'drag', linear: 0, angular: 2}`
works in the shipped code (probed: `w` goes `1 → 0.9666666666666667`, `vx` unchanged) but nothing
pins it — the existing test is the mirror case. A scene that damps spin only is entirely
plausible, and the line making it work is unprotected.
**Fix**: one test — `{linear: 0, angular: 2}` must change `w` and not `vx`. **Status**: assigned T011

### D020 — fields: the non-finite `h` guard is unpinned, and it is the drag path's only protection — severity: major
**Found by**: `gatekeeper` on T007, finding 2 (survivor).
Deleting `if (!Number.isFinite(h)) return` at `apply.ts:34` kills no test, because the test named
"is a no-op for a non-finite `h`" only contains a `uniform` field, whose *own* finiteness guard
catches `1 * NaN` downstream. The `h` guard is the sole protection for drag: without it,
`{kind:'drag', linear: 1}` at `h = NaN` gives `lf = 1 − min(NaN,1) = NaN` and writes NaN
velocities. Same weak-assertion class as D003 — a test that passes for a reason unrelated to what
it claims to check.
**Fix**: add a `drag` and a `radial` desc to that test's loop. **Status**: assigned T011

### D021 — fields: `regionContains` fallback for an unrecognised kind is undocumented by test — severity: minor
**Found by**: `gatekeeper` on T007, finding 3 (survivor).
Returning `false` instead of `true` for an unrecognised region `kind` kills no test. The `true` is
a deliberate, documented choice (a typo'd region keeps its field — the louder failure) and
`store.ts` cannot produce such a region, but `regionContains` is exported and a scene-loaded
region can reach it. An undocumented-by-test decision is one a later refactor flips for free.
**Status**: assigned T011

### D022 — T007's handoff over-claims its finiteness invariant — severity: minor, documentation
**Found by**: `gatekeeper` on T007, finding 4. The handoff states the per-field guards make
"`applyFields` never produces a non-finite velocity" true for an arbitrary desc; the gate found the
claim holds only for the descs the store can produce. Recorded so `spec-auditor` does not inherit
the stronger claim. **Status**: open — documentation only
