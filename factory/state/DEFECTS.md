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
**Status**: **fixed (T012)** — verified by `spec-auditor` (T023). `test/core/world/validate.test.ts`
`describe('addBody pose validation (D002)')` rejects a non-finite position and creates nothing,
sanitises a non-finite angle/velocity/angularVelocity to the §2 defaults, asserts a sanitised
world never serialises a JSON `null`, and keeps a duplicate id addressable instead of leaving
`count` and `byId` disagreeing. A further `describe('loadScene of hostile input')` covers the
scene path: it loads what it can, reports the rest, throws nothing and logs nothing.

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
**Status**: **closed (T014)** — verified by `spec-auditor` (T023). The oracle exists and is green:
`test/oracle/sleep-integrity.test.ts` `describe('ORACLE D007: no body is ever asleep with
non-zero velocity')` holds over 900 sub-steps of a 20-body mixed pile, across wake transitions,
for sleepers inside a field (ADR-006), and across a serialise/load round-trip of a sleeping pile.
No in-module guard was added, as decided.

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
**Fixed by (T011)**: `polygon-polygon.test.ts`, "builds the incident half from the vertex index,
at a pose where that is not slot 0" — a 1x1 box under a 2x0.5 box turned a quarter turn and
placed at `(0, 1.49)`. The incident face is the rotated box's **edge 3** (its local `n3 = (-1,0)`
is the normal that rotates onto the world `(0,-1)` the contact needs), so the two incident halves
are `3` then `0` where the output-slot counter gives `0` then `1`. Separations are an exact -0.01
tie, so the bias fixes A as the reference, and the incident edge sits wholly inside A's top face
span so nothing is clipped — the pose is fully hand-derivable. Mutation-verified: M09
(`packFid(refIsB, refEdge, c)` at both call sites) fails this test and nothing else.
**Status**: fixed (T011)

### D009 — narrowphase: `collidePair`'s speculative band is untested at the pair level — severity: major
**Found by**: `gatekeeper` on T003, mutant M19 (survivor).
**Repro**: drop `+ MARGIN` from the bounding-circle reject at `narrowphase.ts:366`.
**Measured**: all tests pass. Verified behaviourally different, not an equivalent mutant: two
r=0.5 circles at `(0,0)` and `(1.02,0)` give `collidePair = true, sep = 0.02` today and `false`
with the margin dropped, because `reach` falls from 1.04 to 1.00.
**Why**: every `collidePair` test is either deeply overlapping or 40 m apart, so the speculative
band is never exercised at this level — and ADR-010's entire anti-tunnelling approach rests on
that band existing.
**Fix**: one assertion in the band.
**Fixed by (T011)**: `collide-pair.test.ts`, "admits a pair separated by less than the margin but
more than the radii" — the defect's own repro, two r=0.5 circles at `(0,0)` and `(1.02,0)`,
asserting `collidePair === true` and `sep === 0.02`. Mutation-verified: dropping `+ MARGIN` from
`reach` fails this test and nothing else.
**Status**: fixed (T011)

### D010 — narrowphase: two reject-path claims are true of the code but untested — severity: minor
**Found by**: `gatekeeper` on T003, mutants M24 and M27 (survivors).
- M24: removing `m.count = 0` from `collidePair`'s reject path (`narrowphase.ts:368`) survives.
  The handoff claims "every `false` path sets `m.count = 0`, so a caller that ignores the return
  value cannot read a stale manifold as live" — true of the code, but the only test asserting it
  checks a *fresh* manifold, where the assertion is vacuous.
- M27: removing the "both endpoints outside the side plane" clip rejection survives.
**Severity**: low — the contract's callers check the return value — but both are claims currently
resting on inspection.
**Fixed by (T011)**: two tests.
- M24 — `collide-pair.test.ts` "clears a live manifold on the bounding-circle reject": the same
  manifold is filled by an overlapping pair (count 2) *first*, then reused for a 40 m pair, so the
  `count === 0` assertion is no longer vacuous. Removing `m.count = 0` from the reject path fails
  it and nothing else.
- M27 — `polygon-polygon.test.ts` "rejects a pair whose incident face lies wholly outside the
  reference face span". Both side-plane branches are covered, and which one fires was confirmed by
  instrumenting them in a scratch copy: a unit box at 45 degrees centred at `(0.51, 1.23)` puts
  its bottom corner 0.0229 above A's top face (inside the margin) and 0.01 past the `x = 0.5` end
  of it, giving `d0 = -0.01, d1 = -0.717` against the **first** side plane; 0.01 m lower, at
  `(0.51, 1.22)`, the two separations differ by 0.0033 — past the bias — so B's edge 3 becomes the
  reference and the **second** side plane rejects instead. Removing either branch alone fails this
  one test.
**Status**: fixed (T011)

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
**Fixed by (T011)**: exactly that — the six descs are appended to the existing 40-box `descs`
array in "bounds the rotated polygon bit-identically to shapeAabb, plus margin", at angles
`0.3, 1.1, 2.0, 2.9, 4.2, 5.6` so all four quadrants are covered. Mutation-verified: `wy = c*vy -
sn*vx` fails this test and nothing else.
**Status**: fixed (T011)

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
**Fixed by (T011), PARTIAL**: `AabbArrays` gained a `rows` field — the `s.count` the last
`computeAabbs` saw — and `findPairs` throws `RangeError` when `aabbs.rows !== n`. That closes the
whole add/remove class, including the defect's own repro, from inside `src/core/broadphase/` with
no change to `src/core/bodies/`: the add case gives `rows < n` and the remove case `rows > n`,
both now loud. Test: `sap.test.ts` "throws when the AABB arrays were computed for a different
body count", which pushes two bodies at `(50,50)` into a capacity-32 array after a successful
`findPairs` and asserts the capacity check *cannot* be the one firing. Mutation-verified:
disabling the new check fails that test and nothing else.
**What is still open**: a body that **moves** between `computeAabbs` and `findPairs` — no add, no
remove — is still undetectable here, because nothing in `AabbArrays` records the transforms. That
genuinely needs a generation counter bumped by every write to `cx/cy/angle/vx/vy` in
`src/core/bodies/store.ts`, which is outside the T011 boundary; see the T011 handoff `## Requests`.
**Status**: fixed (T011) for the add/remove class; the move class needs a body-store generation
counter — open, assigned to whoever owns `src/core/bodies/`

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
**Status**: **still open** — re-checked by `spec-auditor` (T023). The stability pass (T016) has
since run and did not address it; `SOLVER.velocityIterations`/`positionIterations` are unchanged
in that respect and no test pins a chain beyond two links
(`test/core/joints/distance.test.ts:33` is the longest). `test/oracle/joints.test.ts:14-15`
records the bound *around* the defect rather than closing it. Neither resolution the entry asked
for was taken: `joints.md`'s invariant still has no stated link-count bound. Consequence is
limited to §4 MAY "rope as a joint chain", which is `not done` anyway.

### D015 — pendulum period tolerance is 10x looser than the measured error — severity: minor
**Found by**: `gatekeeper` on T005, finding 6.
The period test asserts 1% against the analytic `2π√(L/g)`; the measured error is +0.0043%. A
tolerance 200x the actual error cannot detect a real regression. Tighten to 0.1%.
**Fixed by (T011)**: tightened to **0.02%**, not 0.1%, with the derivation in the comment. 0.1%
was measured to be still too loose to do the job: four plausible regressions against this exact
configuration land between 0.032% and 0.054% and all four pass at 0.1% — deleting the rigid
position pass (0.032%), a rest length 0.1% short (-0.046%), integrating positions at `0.999h`
(0.054%), and gravity scaled by 0.999 (0.050%). 0.02% is 4.6x the measured 0.0043% error, which
leaves room for an iteration-count retune, and below all four. **Honest limit**: all four are also
caught by at least one other test (the two length tests, `integrate.test.ts`, the warm-start
test), so the tightened bound makes the period test itself discriminating but no mutant found so
far is killed *only* by it.
**Status**: fixed (T011)

### D016 — three joint mutants survive for want of three tests — severity: minor
**Found by**: `gatekeeper` on T005, finding 4. Missing: a body with non-zero `localC` (an
off-centre polygon) anchoring a joint — which is the one configuration where the
centroid-relative-vs-origin-relative anchor distinction is observable; a revolute limit under a
load heavy enough to test the clamp hard; and one more named in the gate verdict.
**Fixed by (T011)**: the two named cases.
- `joints/store.test.ts` "stores an off-centre polygon s anchor relative to its centroid, not its
  origin" — a triangle `(1,1) (3,1) (1,2)` with its origin at `(0,0)`, so `localC = (5/3, 4/3)`
  and an anchor on the `(1,1)` vertex is `(-2/3, -1/3)` from the centre of mass but `(1,1)` from
  the origin. Asserts the stored local anchor, the world anchor back, and the world anchor after
  a 0.7 rad rotation about the centre of mass. Mutation-verified: dropping the `- localC` terms
  from `localAnchor` fails this test and nothing else — every other anchor test passes under
  either convention, which is the whole defect.
- `joints/revolute.test.ts` "holds the lower limit under ten times gravity". One g does not
  separate the position pass from the velocity limit: with the position pass's angular correction
  deleted the arm still rests within 2.2e-4 rad of the limit, which passes the existing 1 g
  assertions. At 10 g the same mutant leaves 2.2e-3 rad and a 7.6e-3 rad transient against the
  shipped 2.2e-3; bounds are `worst < 3e-3` and `rel` exact to 1e-3. Mutation-verified: deleting
  the position-pass angular limit block fails this test and nothing else.
**Not done**: the third mutant is not named in this entry and could not be recovered from it. The
nearest candidate — the `next === 0 ? 0 : next` guards that keep `-0` out of `jMotor`/`jUpper` —
was probed and found **unreachable** in the configuration the T005 gate used (`motorSpeed: 0,
maxMotorTorque: 5, w = 3` clamps to a true `+0`, not `-0`, so removing the guard changes nothing),
so no test was added for it rather than adding one that does not bite. See the T011 handoff.
**Status**: fixed (T011) for the two named cases; the third is unidentified — see above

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
**Fixed by (T011)**: both, lifted from the gate's scratch probe into the `ordering` block of
`rules/evaluate.test.ts` beside the other two ADR-004 levels — "applies the actions of one rule in
`then` array order" and "lets an earlier action change what a later one computes: setMaterial then
applyImpulse", the latter asserting `mass === 4` as well as `vx === 1` so the mechanism is visible
and not just the result. Mutation-verified: reversing the `applyActions` loop
(`for (let n = then.length - 1; n >= 0; n--)`) fails both and nothing else.
**Status**: fixed (T011)

### D018 — rules: `if (step <= 0)` guard unpinned — severity: minor
**Found by**: `gatekeeper` on T008, mutant M25/N9 (survivor). Changing `<= 0` to `< 0` kills no
test.
**Fixed by (T011)**: `rules/evaluate.test.ts` "does not fire an every-sub-step rule when h is zero
or non-finite". The existing non-positive-h test cannot see the guard: its `everySeconds` is 0.5,
so `t = 0 < 0.5` keeps it inert either way. With `everySeconds: 0`, `every` becomes `step`, so
`t >= every` is `0 >= 0` and the rule fires on a sub-step that did not advance time — the guard is
the only thing stopping it. Covers `h = 0`, `NaN` and `-h`. Mutation-verified: `step < 0` fails
this test and nothing else.
**Status**: fixed (T011)

### D019 — fields: angular-only drag is unprotected — severity: major
**Found by**: `gatekeeper` on T007, finding 1 (survivor).
`apply.ts:104`'s `if (lf === 1 && af === 1) return` can be weakened to `if (lf === 1) return` with
no test failing. No test exercises an angular-only drag. `{kind:'drag', linear: 0, angular: 2}`
works in the shipped code (probed: `w` goes `1 → 0.9666666666666667`, `vx` unchanged) but nothing
pins it — the existing test is the mirror case. A scene that damps spin only is entirely
plausible, and the line making it work is unprotected.
**Fix**: one test — `{linear: 0, angular: 2}` must change `w` and not `vx`.
**Fixed by (T011)**: `fields/apply.test.ts` "damps angular velocity alone when `linear` is zero",
asserting `w === 3 * (1 - 2h)` and `vx`/`vy` bit-unchanged. Mutation-verified: weakening the
early-out to `if (lf === 1) return` fails this test and nothing else.
**Status**: fixed (T011)

### D020 — fields: the non-finite `h` guard is unpinned, and it is the drag path's only protection — severity: major
**Found by**: `gatekeeper` on T007, finding 2 (survivor).
Deleting `if (!Number.isFinite(h)) return` at `apply.ts:34` kills no test, because the test named
"is a no-op for a non-finite `h`" only contains a `uniform` field, whose *own* finiteness guard
catches `1 * NaN` downstream. The `h` guard is the sole protection for drag: without it,
`{kind:'drag', linear: 1}` at `h = NaN` gives `lf = 1 − min(NaN,1) = NaN` and writes NaN
velocities. Same weak-assertion class as D003 — a test that passes for a reason unrelated to what
it claims to check.
**Fix**: add a `drag` and a `radial` desc to that test's loop.
**Fixed by (T011)**: the test is split in two — "is a no-op for an empty store" keeps that half,
and "is a no-op for a non-finite h, for every field kind" loops one desc of each kind against
`h` of `NaN`, `Infinity` and `-Infinity`. `radial` needs the infinities as well as the NaN: its
`a = mag * h / r` is non-finite for either, with nothing non-finite in the desc.
Mutation-verified: deleting `if (!Number.isFinite(h)) return` fails this test and nothing else.
**Status**: fixed (T011)

### D021 — fields: `regionContains` fallback for an unrecognised kind is undocumented by test — severity: minor
**Found by**: `gatekeeper` on T007, finding 3 (survivor).
Returning `false` instead of `true` for an unrecognised region `kind` kills no test. The `true` is
a deliberate, documented choice (a typo'd region keeps its field — the louder failure) and
`store.ts` cannot produce such a region, but `regionContains` is exported and a scene-loaded
region can reach it. An undocumented-by-test decision is one a later refactor flips for free.
**Fixed by (T011)**: `fields/region.test.ts` "treats an unrecognised region kind as no
restriction, not as empty", with the reasoning for the `true` in the comment so the next reader
does not flip it on the grounds that it looks like a slip. Mutation-verified: `return false` in
the `default` arm fails this test and nothing else.
**Status**: fixed (T011)

### D022 — T007's handoff over-claims its finiteness invariant — severity: minor, documentation
**Found by**: `gatekeeper` on T007, finding 4. The handoff states the per-field guards make
"`applyFields` never produces a non-finite velocity" true for an arbitrary desc; the gate found the
claim holds only for the descs the store can produce. Recorded so `spec-auditor` does not inherit
the stronger claim. **Status**: **closed (T023)** — documentation only, and the thing it existed to prevent did not
happen: `STATUS.md` claims no finiteness property beyond what a test asserts.

### D023 — a defect entry lost information by referring to another document — severity: process
**Found by**: `invariant-engineer` on T011.
D016 read "...and one more named in the gate verdict" instead of transcribing the third mutant.
The task could not recover it, so one of three sub-items is unfixed and will stay unfixed.
`PROTOCOL.md` §1 says a fact not written into the shared-state file is a fact the factory does not
know — and this entry, written by me, broke that rule inside the file designed to enforce it.
**Fix applied**: none possible retroactively. Going forward, every DEFECTS.md entry must be
self-contained: transcribe the mutant, the measurement and the repro, never cite another artifact
as the carrier.
**Status**: process note — D016's third item remains open and is reported as such

### D024 — warm starting: only the WRITE side of the uid-keying is pinned — severity: major
**Found by**: `gatekeeper` on T009, mutant M4 (survivor). This is on T009's own acceptance
criterion 5 ("matches on `(uid, uid, fid)`, never body index"), of which only half was checked.
**Repro**: switch only the **read** in `prepareContacts` to `warmStartKey(a, b, cp.fid)` using body
indices. `warmstart.test.ts:86` asserts the exported entry *contents*, which is `storeImpulses`'
write side, so the write-side mutant dies and the read-side mutant passes all 426 tests.
**Measured**: physically observable. A five-box stack with a lower-indexed body removed beneath it
goes from **0.00136 m to 0.02791 m** deepest overlap over the next 120 sub-steps — 20x worse and
5.6x `linearSlop` — because every lookup misses after the removal and the solve is silently cold
from then on.
**Why it is live**: body indices shift on `removeBodyAt` (TRAPS), and bodies are removed by the
`destroy` rule action, by the UI delete, and in `07-domino-rules`.
**Fix**: after the removal in that test, assert a *loaded accumulator*, not only its key.
**Status**: **fixed (T014)** — verified by `spec-auditor` (T023). `test/oracle/warm-start-removal.test.ts`
(4 tests) keeps a still-settling ten-box stack under 0.4 slop after an unrelated removal, survives
three successive removals, survives a removal by the `destroy` rule action, and survives one
across a serialise round-trip; `test/core/solver/warmstart.test.ts:189` asserts the loaded
accumulator directly.

### D025 — `warmStartKey` injectivity is sample-tested and the packing is exactly saturated — severity: major
**Found by**: `gatekeeper` on T009, mutants M31 and N16 (both survivors).
The "injective and exact as a double across the whole declared range" test probes a 7x6x6 grid of
hand-picked values, which **cannot detect a wrong field scale**: both `UID_A_SCALE = 2**19` and
`UID_B_SCALE = 2**14` alias real key triples and both survive the whole suite, because the
colliding partners (`ub = 64`, `ub = 2**18`) are not in the sampled set.
Worse, the packing is **exactly saturated**: `MAX_UID * UID_B_SCALE = 2**19 * 2**13 = 2**32 =
UID_A_SCALE`. Raising `MAX_UID` by one bit silently aliases two contacts onto one warm-start
accumulator — precisely the failure the `RangeError` exists to prevent, arriving without it.
**Fix**: a structural assertion on the scale relationship, two lines, not dependent on sampling.
**Status**: **fixed (T014)** — verified by `spec-auditor` (T023). `test/core/solver/warmstart.test.ts:31`
"D025: the field scales are wide enough for the declared ranges, structurally" derives the
per-field limits rather than sampling them, and asserts both uid fields share a bound.

### D026 — `importWarmStart` may alias the caller's entries, untested — severity: major, latent
**Found by**: `gatekeeper` on T009, mutant M32 (survivor).
The round-trip test pins the **export** copy (`out[0].jn = 99`) but not the import side, so
`cache.map.set(key, e)` — storing the caller's object rather than a copy — survives.
**Why it matters at `loadScene`**: a world importing straight from parsed scene JSON would have the
solver mutating the scene's own objects every sub-step. The implementation is currently right.
**Fix**: the mirror assertion, once `serialize()`/`loadScene` exist.
**Status**: **fixed (T014)** — verified by `spec-auditor` (T023). `test/core/solver/warmstart.test.ts:131`
"D026: import copies too, so the caller keeps no handle into the cache", and
`test/oracle/roundtrip.test.ts:227` "D026: loadScene does not alias the scene object it was
given" closes the `loadScene` half the entry was actually worried about.

### D027 — a TRAPS claim whose mechanism measured an order of magnitude smaller than stated — severity: process
**Found by**: `gatekeeper` on T009, finding 2 — the third time a gate has corrected a trap's stated
mechanism, and the trust rule in `TRAPS.md` is what makes this reportable rather than silent.
T009's trap said the position pass must re-derive separation or it "will over-correct by `v*h`
every step". The **lever-arm rotation** carry-forward is genuinely load-bearing (four mutants
killed). The **separation re-derivation is not measurable**: using `cp.sep` directly passes all 426
tests and moves the ten-box steady-state deepest overlap from 0.004792 to 0.004806 (0.3%) and the
first-second peak from 0.005150 to 0.005260 (2%).
**Resolution**: the design is still right (correct by construction, costs nothing), but the trap is
promoted in two halves with the measurement attached, not as one claim.
**Status**: fixed in TRAPS.md

### D028 — a simultaneous elastic contact chain transfers only half its momentum; `05-newtons-cradle` does not work — severity: major
**Found by**: `scene-author` on T013, by experiment rather than inference, citing the TRAPS trust
rule explicitly.
**Repro**: `npx vitest run test/scenes/05-newtons-cradle.test.ts`. The two `it.fails` blocks in
that file *are* the repro — they encode §6's requirement (`far/incident > 0.7`,
`middlePeak < 0.2 * incident`) and currently throw. **Promote them to plain `it` when fixed.**
**Measured**: `far/incident = 0.494`, middle-ball peak `1.703 m/s` at §6's specified touching
configuration.
**Mechanism (experimentally established)**: `prepareContacts` fixes each contact point's
restitution target (`cp.bias`) from the approach velocity **at the start of the sub-step**, and
`applyRestitution` is a **single** Gauss-Seidel pass (`src/core/solver/contacts.ts:347`). In a
chain of touching bodies the whole collision happens inside one sub-step, so only the ball-0/ball-1
contact has a non-zero target; the other three pairs were not approaching when the sub-step began,
are therefore perfectly inelastic for it, and one restitution pass cannot propagate a bounce
through them.
**The experiment that pins it** — widening the initial gap so each pair collides in a *different*
sub-step restores transfer monotonically and completely:

| initial gap (m) | far / incident | middle-ball peak |
|---|---|---|
| 0.000 (as shipped, §6's "touching") | 0.494 | 1.703 m/s |
| 0.005 | 0.519 | 1.615 m/s |
| 0.010 | 0.655 | 0.863 m/s |
| 0.019 | **0.994** | **0.111 m/s** |

0.019 m is the widest gap that still reaches the narrowphase for a stationary pair (`2 *
BROAD.margin = 0.02 m`). So the deficiency is **temporal, not a sweep count**: at 0.019 m the same
solver with the same 24+4+3 iterations produces a textbook cradle.
**Candidate fixes**: iterate `applyRestitution`, or re-derive `cp.bias` per sweep from the current
relative velocity rather than caching it at prepare time. Both change restitution behaviour
globally, which is why this is a `solver-surgeon` task and not a scene patch.
**Scope**: breaks one of the eight §6 scenes' named phenomenon. `01`–`04` and `06`–`08` unaffected.
**Status**: assigned T018

### D029 — a fast rolling circle rests at 3.4x `linearSlop` of overlap — severity: minor, unexplained
**Found by**: `scene-author` on T013, in passing.
A *rolling* circle at 4.58 m/s rests at **0.016982 m** of overlap — 3.4x `COLLIDE.linearSlop` —
where the resting boxes of `02-stack` sag at most 4.24 mm. Not investigated: may be the position
pass's `maxLinearCorrection` or something else.
**Consequence for T014**: a penetration-bound oracle written against `linearSlop` alone will fail
on `01-projectile`. It needs a separate, justified bound for a fast rolling body — or the
underlying cause found first.
**Status**: **fixed (T017, commit `0aa86bc`), with the cause found** — verified by `spec-auditor`
(T023); the entry said "unexplained" and it no longer is. **Cause**: the position pass carried a
contact point forward as a material point of its body, which is correct for a polygon and wrong
for a circle — a disc's contact point stays at `centre + r*n` however fast it spins, so the pass
read `r * (1 - cos(w*h))` per sub-step as separation already recovered and recovery stalled
exactly there. **Fix**: `src/core/solver/contacts.ts:179` (and the derivation at `:450`).
**Oracle**: `test/core/solver/chain.test.ts:223` `describe("a rolling circle's resting overlap
(D029)")` — "settles within one slop however fast it is rolling", asserting
`overlap <= SOLVER.linearSlop + 1e-9` across a scan of launch speeds and drop heights, and
"holds whichever side of the constraint the circle is on". The predicted consequence for T014 —
that a penetration oracle would need a special bound for a rolling body — therefore did **not**
materialise. **Stale text to be aware of**: the comment at `test/scenes/01-projectile.test.ts:92-93`
still quotes the pre-fix 0.01698 m measurement.

### D030 — `loadScene` leaves `bodyAdded` queued for every loaded body — severity: low
**Found by**: `gatekeeper` on T012. No effect on state, score or serialized bytes.
**Consequence for `ui-dev`**: build the render list from `bodies()` and treat events as deltas
thereafter, rather than constructing it from `bodyAdded`. Otherwise a scene load emits one event
per body and anything counting them double-counts.
**Status**: **fixed in the UI** (T015 addendum), open in the core. It was a live defect, not just
a note: the queued backlog put **303 lines into a 60-line Events panel on every `08-stress-300`
load**, flushing out everything useful. `Sim` now records the id set present after a load and lets
the first `bodyAdded` naming each one consume it silently — initial population is not a delta, a
rule `spawn` still is, and tests assert a `loadScene` and a `reset()` each re-arm the suppression
rather than leaking it. The core still queues them; whoever next opens
`src/core/world/scene.ts` can decide whether to suppress at source.

### D031 — seven world-pipeline coverage gaps — severity: mixed; one load-bearing
**Found by**: `gatekeeper` on T012. In **every** one the implementation is correct and the mutant
produces a genuinely different observable outcome, each separated from an equivalent mutant by a
probe the gate wrote. These are missing tests, not missing code.

| Mutant | Measured consequence |
|---|---|
| **`queueDestroy` loses its dedupe** | **two rules destroying one body remove TWO bodies** — verified: `b1` *and* innocent bystander `b2`. One unguarded line from silently destroying the wrong body. **Do this one first.** |
| `serialize` drops `ruleTimers` | a mid-interval rule reloads with a fresh timer: fires at +31 instead of +6 and +36 → **score divergence**, exactly ADR-011's named failure |
| `serialize` drops the five joint impulses | a jointed world diverges on the **first** step after load |
| `contactEnd` in insertion order | end order becomes a function of history rather than state: `b0/b5 … b0/b1` instead of ascending `b0/b1 … b0/b5` |
| `diagnostics()` returns the live array (no `.slice()`) | a caller clearing the returned array wipes the world's own record |
| unsubscribe compacts mid-dispatch | a **self**-unsubscribing listener makes the loop skip its peer: `A,C,B,C` instead of `A,B,C,B,C` |
| `flush()` before the rules | a `contactBegin` callback observes score 0 instead of 1 — it runs before pipeline step 15, which the contract forbids |

**Status**: **closed** — T019 passed its gate, so the gatekeeper's call was made. Eight tests
across `test/core/world/{bus,events,pipeline,serialize,step}.test.ts`, all seven mutants
re-applied in a scratch copy and confirmed to die (tabulated in T019's handoff). Re-run green by
`spec-auditor` (T023): `npm test` 910/910.
All five joint impulse fields are pinned individually, `jUpper` included: one revolute loads only
its lower limit, so the test carries **two** arms with opposite `motorSpeed`, and a `jUpper: 0`
mutant on its own was confirmed to die.

### D032 — anti-tunnelling does not work at the speeds §4 and ADR-010 are about — severity: major
**Found by**: `invariant-engineer` on T014, by writing the §4 SHOULD as an oracle and watching it
go red. Not a mutation survivor: the shipped tree fails the requirement as written.
**Oracle**: `test/oracle/tunnelling.test.ts`. The two failing properties are present as executing
`it.fails` tests, so they turn **red** the day this is fixed — that is the signal to delete the
`.fails` and this entry. The verified envelope is pinned by three passing tests next to them.
**Repro**: `npx vitest run test/oracle/tunnelling` — the `.fails` pair is what this is about.
Minimal form: a 0.1 m-radius circle with `restitution: 0, friction: 0` fired along +X at 30 m/s
into a static `{ kind: 'box', width: 0.1, height: 10 }` at the origin, gravity off, 400 sub-steps.
Vary the start offset: phase decides the outcome, so a single offset proves nothing.
**Measured**, 60 start offsets per speed (24 where noted):

| wall | radius | crossing width | one-step speed | first speed that tunnels | at 18 m/s | at 30 m/s |
|---|---|---|---|---|---|---|
| 0.1 m | 0.05 m | 0.20 m | 12.0 m/s | **9 m/s** (4/60) | 36/60 | 26/60 |
| 0.1 m | 0.10 m | 0.30 m | 18.0 m/s | **12 m/s** (3/60) | 29/60 | 11/24 |
| 0.2 m | 0.10 m | 0.40 m | 24.0 m/s | **16 m/s** (7/60) | 16/60 | 13/60 |
| 0.5 m | 0.25 m | 1.00 m | 60.0 m/s | none up to 30 | 0/60 | 0/24 |

Tunnelling begins at roughly `v*h = 0.65 * crossingWidth`, i.e. **below** the speed at which the
body could cross in one step. The envelope that holds at every phase is `v*h` under about
`0.45 * crossingWidth`; the mechanism ADR-010 describes only reaches **2.4 m/s** (see below).
**Expected**: ADR-010, verbatim — "a body arriving at 30 m/s therefore stops at the surface
instead of passing through it, with no restitution artefact and no position correction, because it
never penetrated." §4 SHOULD: "anti-tunnelling for small fast bodies".
**Hypothesis**: confirmed by measurement, not a guess, and the two halves of ADR-010 behave
differently. The **swept AABB works**: the pair is emitted (dropping `BROAD.sweepFactor` to 0
makes the 2 m/s envelope test fail, so the sweep is load-bearing). The **speculative contact is
the half that cannot scale**: `collidePair` produces a manifold only up to
`COLLIDE.speculativeMargin = 0.04 m` of separation, and that margin is a constant rather than a
function of the closing speed. For the solver's `-sep/h` limit to stop a body, the manifold has to
exist on the sub-step *before* the body arrives, which requires `speculativeMargin >= v*h` —
`v <= 0.04 * 60 = 2.4 m/s`. Above that, the body is stopped only when a position sample happens to
land inside the wall, which is plain discrete detection and is precisely what ADR-010 set out to
replace. That is why the failure is non-monotonic in speed and phase-dependent.
**Fix**: `solver-surgeon` / `physics-dev`, inside `src/core/collide/**` + `src/core/solver/**`.
The structural fix is to make the speculative band speed-dependent — produce a manifold while
`sep <= max(speculativeMargin, closingSpeed * h)` — which keeps the existing solver limit
unchanged and is the smallest change that makes the ADR's claim true. Raising the constant alone
is not a fix: a 0.5 m margin would give resting bodies phantom contacts half a metre away.
Alternatives ADR-010 already rejected (TOI, global sub-stepping) remain rejected.
**Scope note**: `08-stress-300` and `01-projectile` are inside the safe envelope (their bodies are
well under 8 m/s), so no benchmark scene is currently broken by this. What is wrong is the claim:
**`STATUS.md` must report the anti-tunnelling SHOULD as *partial*, with the measured envelope**,
not as done. ADR-010's Consequences section also needs the correction appended.
**Status**: **fixed (T021)** for the linear case, **open for the angular case** — verified by
`spec-auditor` (T023), which reports the §4 SHOULD as `partial` for exactly that reason. The two
`it.fails` in `test/oracle/tunnelling.test.ts` are now plain `it` with byte-identical assertions
(read, not taken on trust): 0/60 phases through at 12 and 18 m/s, 0/24 at 30 and 180 m/s. The
mechanism is adaptive sub-stepping (`src/core/world/substep.ts`), not the speculative contacts
ADR-010 chose; see that ADR's amendment. **Angular sweeping does not exist** and the file's last
test asserts the limitation rather than the requirement.

### D033 — the documented restitution settle crossover is 0.78; measured it is 0.760-0.765 — severity: minor, documentation
**Found by**: `invariant-engineer` on T014, while deriving the bound for the "`e <= X` settles to
exactly zero" half of ADR-013 §4. My brief, `src/core/solver/tuning.ts`'s `relaxIterations`
comment ("2 relax sweeps reach 0.75, **4 reach 0.78**") and
`test/core/solver/restitution.test.ts:118` ("against an exact stop at `e = 0.78` and below") all
state 0.78. It is wrong, and it was about to become an oracle bound that fails on the shipped tree.
**Oracle**: `test/oracle/restitution-energy.test.ts`, last describe block. The false claim is an
executing `it.fails` so that making 0.78 settle turns it red; the measurement it is filed on is a
passing test beside it.
**Repro**: `npx vitest run test/oracle/restitution-energy`. Minimal form: a 1x1 box at
`{ x: 0, y: 0.6 }` with `restitution: e, friction: 0.3` on 40x1 static ground, 7200 sub-steps
(120 s), asking whether `getBody(id).asleep` ever becomes true.
**Measured** — three independent configurations, all agreeing:

| configuration | last `e` that settles | first `e` that never does |
|---|---|---|
| box, ground friction 0.3, §2 world | 0.760 (sub-step 365) | 0.765 |
| box, ground friction 0.5, §2 world | 0.765 (sub-step 3020) | 0.770 |
| box, T016's sleep-free solver harness, `vy === 0` as the criterion | 0.76 (sub-step 345) | 0.765 |
| disc, either drop height, §2 world | 0.71 (sub-step 299/536) | 0.72 |

The third row is the one that settles it: judged **exactly as T016 judged it**, in the harness
T016 tuned against, `e = 0.78` never reaches `vy === 0` in 120 s, and neither do 0.765, 0.77,
0.775, 0.80, 0.85 or 0.90. So this is not a measurement-method difference — 0.78 is simply one or
two scan steps too high. The settle time in the 0.73-0.76 band is also wildly non-monotonic
(238, 321, 147, 508, 770, 830, 365 sub-steps at 0.730 … 0.760), which is probably how a scan
produced the wrong boundary.
**Expected**: the stated figure to match the tree. T016's *decision* (4 relax sweeps) is
unaffected — the 0.70 → 0.76 improvement from the relax pass is real and is the reason the pass
exists; only the endpoint is misquoted.
**Fix**: `solver-surgeon` to correct the figure in `src/core/solver/tuning.ts` and
`test/core/solver/restitution.test.ts`'s comment to "0.76", and to say which body it is about: the
crossover is **shape-dependent** (0.76 for a 1x1 box, 0.71 for a 0.5 m disc) and friction-dependent
(0.760 at ground friction 0.3, 0.765 at 0.5), so a bare number with no configuration attached will
be re-measured as wrong again. The oracle uses 0.70 on a disc, one step inside a monotone boundary.
**Status**: **fixed (T021)** — verified by `spec-auditor` (T023). `src/core/solver/tuning.ts:39-56`
now reads 0.76, names the shape and friction it is measured on, and records that 0.78 is a
non-monotone island at friction 0.5 rather than a boundary;
`test/core/solver/restitution.test.ts:19,116-122` likewise. The `it.fails` at
`test/oracle/restitution-energy.test.ts:203` is retained deliberately — it executes the false
claim so that anyone who makes 0.78 settle sees it turn red — and is the only `it.fails` left in
the suite.

### D034 — the pseudo-position pass is bit-identically inert for every resting and stacked configuration — severity: minor, tuning information
**Found by**: `invariant-engineer` on T014, as two mutation *survivors* against the first version
of `test/oracle/resting.test.ts`. Filed because it is a fact about the solver that the next tuning
pass needs, and because it is the reason that oracle is shaped the way it is.
**Oracle**: `test/oracle/resting.test.ts`, first describe block ("penetration correction actually
corrects penetration"), which kills both mutants. The rest of the file cannot.
**Repro**: set `SOLVER.positionIterations` to `0`, or `COLLIDE.linearSlop` to `0.05`, and run
`npx vitest run test/oracle test/core/solver`.
**Measured**: with `positionIterations: 0`, a single resting box, a four-box pile landing from a
0.05 m gap and a ten-box stack all report overlap, settle sub-step and final heights **identical
to the last bit** — peak 1.0651646231707446e-11 / 0.000210800441013681 / 0.0009903162330170412 and
first-all-asleep at sub-step 134, before and after. With `linearSlop` at 10x, likewise identical.
The pass only becomes observable when bodies start *deeply* overlapped:

| configuration | shipped | `positionIterations: 0` | `linearSlop` x10 |
|---|---|---|---|
| two boxes spawned 0.3 m overlapped, after 20 sub-steps | 0.00501 m | **0.30000 m** (no recovery at all) | 0.05001 m |
| same, after 240 sub-steps | 0.00500 m | 0.30000 m | 0.05000 m |
| ten boxes spawned 0.1 m overlapped per interface, steady state | 0.05565 m | 0.10070 m | 0.07241 m |

**Expected**: nothing — the implementation is correct. The point is the scope of the pass: the
biased velocity solve plus the speculative limit already hold `sep >= -slop` in any configuration
that reaches rest, so `solveContactPositions` has nothing to correct there and the whole of §4's
"no visible sinking" is earned by the velocity solve. The position pass earns its keep **only** on
badly initialised scenes — which the §5 UI and a hand-authored scene both produce routinely, so it
is not dead code.
**Consequences, both of which cost me time and will cost the next person more**:
1. `factory/state/TRAPS.md` says `positionIterations` "does nothing for stack *settling*" and
   carries a T016 correction that it "is not inert in general — `positionIterations: 1` kills two
   friction tests". Both are right. The missing third fact is that for stacks and resting bodies
   it is inert **bit-identically**, not approximately — so no overlap-based oracle on those
   configurations can ever constrain it, and a tuning pass must not read "the stack is unchanged"
   as "the pass is safe to remove".
2. **A tolerance written as a multiple of a constant cannot detect a change to that constant.**
   Every bound in the first draft of `resting.test.ts` was `k * SOLVER.linearSlop`, which made a
   10x slop invisible by construction. The fix is absolute metre bounds wherever the property is
   physical ("a box sunk 6 mm is visibly sunk"), keeping relative bounds only where the engine's
   own tolerance genuinely is the specification.
**Fix**: none in `src/`. `solver-surgeon` should fold fact 1 into the `positionIterations` comment
in `src/core/solver/tuning.ts`; the orchestrator should append fact 2 to `TRAPS.md`.
**Status**: **fixed (T021)** — verified by `spec-auditor` (T023). Fact 1 is folded into
`src/core/solver/tuning.ts:80-81` ("**For resting and stacked bodies the pass is inert
*bit-identically*, not approximately**"); fact 2 is in `TRAPS.md`. No `src/` behaviour change, as
the entry required.

### D035 — the §7.2 `play`, `pause`, `step` and `delete` controls go `disabled`, so a driving script that clicks them hangs — severity: major
**Found by**: `browser-qa` on T020, in a real browser. Invisible to the static `testids` gate and
to every test that drives the app through `window.__sim` instead of through the DOM.
**Oracle**: none committed — deliberately. It is a judgement call about §7, not a broken
invariant, and committing a test would assert my reading of the spec over `ui-dev`'s. The repro
below is one command.
**Repro**, one command — save this as `test/browser/zz.spec.ts` and run `npx playwright test zz`:
```ts
import { gotoApp, loadStem, test } from './helpers'
test('disabled', async ({ page }) => {
  await gotoApp(page)
  await loadStem(page, '02-stack')
  await page.getByTestId('play').click()                        // the app is now running
  await page.getByTestId('step').click({ timeout: 1500 })       // throws: Timeout 1500ms exceeded
})
```
Swap the last line for `play` (clicking it twice) or for `delete` with nothing selected and it
fails the same way.
**Measured**, by reading `.disabled` on each control through `page.evaluate`:

| state | `play` | `pause` | `step` | `reset` | `delete` | `inspector-mass` |
|---|---|---|---|---|---|---|
| at boot (paused, nothing selected) | enabled | enabled | enabled | enabled | **disabled** | **disabled** |
| while running | **disabled** | enabled | **disabled** | enabled | **disabled** | **disabled** |

`locator.click()` on each disabled control gives `locator.click: Timeout 1500ms exceeded` — it
never acts and never errors usefully; Playwright waits for the element to become enabled.
**Expected**: §7 says "The script knows nothing about your UI design, so the following hooks are
required", and §7.2 pins twenty ids on "the controls implementing the §5 MUST features". A control
that is present, correctly named, and refuses to be clicked satisfies the letter and defeats the
purpose. The two plausible grader scripts — `click(play); …; click(step)` and
`click(pause); click(step)` — are a 50/50 on hitting this.
**This is a contract *risk*, not a contract *violation*.** Every id exists, resolves to one live
element, and works in the state the UI intends. The orchestrator may legitimately decide the
grader will pause first. I am reporting it because it is the single most likely way the §7
evaluation fails on an application that is otherwise complete.
**Hypothesis**: confirmed by reading `src/app/app.ts:530-537`. `setPaused` sets
`play.disabled = !paused`, `pause.disabled = paused`, `step.disabled = !paused`; `select()` sets
`delete.disabled = selectedId === null`. Note `setPaused` is **not** called during construction,
which is why nothing is disabled at boot and the first `setPaused` makes the toolbar consistent —
so the boot state and the running state disagree about whether `step` is clickable.
**Fix**, in `src/app/app.ts` (owner: `ui-dev`), and the cheap half is almost free:
1. **`step` needs no `disabled` at all.** Its handler is `App.stepOnce()`, which already calls
   `setPaused(true)` before stepping — exactly what §7.1's `stepOnce` does. Deleting
   `step.disabled = !paused` makes clicking `step` while running pause and step, which is both
   what a user means and what a script means. Zero new behaviour; one line removed.
2. For `play`/`pause`, express the state with `aria-pressed` or a class rather than `disabled`,
   and let the handler be a no-op in the state it is already in. `delete` with nothing selected
   already reports "nothing selected" in the status line, so it does not need `disabled` either.
If the decision is instead to keep them disabled, say so in `STATUS.md` — it is a statement about
§7 that a reader of the grading script needs.
**Status**: **fixed** — T022 (`ui-dev`), on the orchestrator's ruling that **no §7.2 control may
ever set the `disabled` property**. All eight that did — `play`, `pause`, `step`, `delete` and the
four `inspector-*` inputs — now use `dom.ts`'s `dim()`, which toggles a bare `.dim` class and
nothing else. `step` carries no greying at all: a click while running pauses and advances exactly
one fixed step, which is the only reading under which the button and §7.1 `stepOnce()` agree.
`delete` with no selection is a no-op with the status line it already had. `play`/`pause` are
idempotent, so clicking either twice is safe. The constructor now calls `setPaused` and `select`
once at boot, so the boot state and the running state no longer tell two stories about `step`.
**Correction to the suggested fix above, measured rather than assumed: `aria-disabled` is not an
acceptable substitute.** Playwright's actionability check treats `[aria-disabled="true"]` as "not
enabled" and waits on it *exactly* as it waits on the property — `locator.click` on `play` and
`locator.fill` on `inspector-mass` both timed out with `element is not enabled` on the first
attempt at this fix. `readonly` and `pointer-events: none` are off the table for the same reason.
Verified in a browser in five states (boot, scene loaded, running, running with a selection,
mid-drag): all twenty controls report `disabled === false` and carry no `disabled` attribute and
no `aria-disabled`. `delete` with nothing selected produces zero console output of any type, and a
commit into `inspector-mass` / `inspector-static` with nothing selected changes no body and leaves
the panel blank.

### D036 — two fast `scene-menu` changes land on the first scene, not the one last asked for — severity: minor
**Found by**: `browser-qa` on T020.
**Oracle**: none committed; it is latency-dependent and a committed test would need the route
interception below, which pins an implementation detail (the per-scene lazy chunk).
**Repro**, one command — save as `test/browser/zz.spec.ts` and run `npx playwright test zz`:
```ts
import { gotoApp, test } from './helpers'
test('race', async ({ page }) => {
  await page.route('**/08-stress-300*', async r => { await new Promise(x => setTimeout(x, 2000)); await r.continue() })
  await gotoApp(page)
  const menu = page.getByTestId('scene-menu')
  await menu.selectOption('08-stress-300')
  await menu.selectOption('01-projectile')
  await page.waitForTimeout(4000)
  console.log(await page.evaluate(() => window.__sim!.world.serialize().name))
})
```
**Measured**: prints `08-stress-300`. `document.title`, `stats().bodyCount` (303) and the menu's
own `value` all agree on `08-stress-300`, so the UI is self-consistent and the user's last request
is silently gone. Without the artificial delay the same gesture lands on `01-projectile` — the
outcome is whichever lazy chunk resolves *last*, which on localhost is the small one and on a
slow link is not.
**Expected**: last request wins. A scene menu is a request queue of depth one.
**Hypothesis**: confirmed by reading `src/app/app.ts`. `loadStem(stem)` is
`this.applyLoad(await loadBundledScene(stem))` and `applyLoad` has no sequence token, so two
in-flight loads both apply, in completion order. The lazy per-scene chunks
(`import.meta.glob`, `scene-files.ts`) are what make the completion order differ from the request
order — a deliberate and correct decision for the production build, which is also what creates
the window.
**Fix**, in `src/app/app.ts` (owner: `ui-dev`): a monotonically increasing request id captured
before the `await` and compared after it — `const token = ++this.loadToken;` … `if (token !==
this.loadToken) return`. Four lines. The same guard covers `openScene()` and `loadFromUrl()`,
which have the identical shape.
**Status**: **fixed** — T022 (`ui-dev`). `App.loadToken` is the request counter; `claimLoad()`
takes one before every `await` in a load path and `isCurrentLoad(token)` gates the `applyLoad`
after it. Four async paths were affected, not one: `loadStem`, `openScene` (two awaits — the token
is claimed *after* the picker resolves, because opening a dialog is not a load request and
claiming early would make a cancelled dialog discard an earlier legitimate one), `loadFromUrl`
(which `main.ts` deliberately does not await) and the drop handler's `.then`. Synchronous scene
replacement claims a token too — `applyScene`, `resetScene`, undo and redo — so an in-flight chunk
cannot clobber a §7.1 `loadScene()` or a reset issued after it, which is the same bug from the
other side. Verified with the route-delay repro above (prints `01-projectile` now), with the
reverse order, with a no-wait loop over all eight stems (lands on `08-stress-300`), and with
`__sim.loadScene()` fired while a 2 s-delayed `08-stress-300` chunk was open (the hook's scene
stands, 1 body).

### D037 — `stats().stepTimeMs` is reset to 0 by a `step(dt)` call that ran no sub-steps, so the §5 step-time readout is 0 on ~20% of frames — severity: minor
**Found by**: `browser-qa` on T020. Found as a *flaky test of my own*: a single
`expect(stats().stepTimeMs).toBeGreaterThan(0)` after 600 ms of running failed roughly one run in
four, which is the symptom.
**Oracle**: `test/browser/01-hook.spec.ts` ("`stats()` is `WorldStats & { fps }` with live
numbers") now samples the value over 90 frames and asserts only that the **maximum** is non-zero,
printing the zero-frame percentage. It is deliberately written not to fail on this defect, because
the defect is in the reporting and not in the simulation — but it makes the number visible on every
run.
**Repro**: load `02-stack`, play, and sample `__sim.stats()` once per animation frame for 3 s:
```ts
const s = window.__sim!.stats() as unknown as { subSteps: number; stepTimeMs: number }
```
**Measured**, 181 frames, `02-stack`, production build, Chromium:

| frames | `stepTimeMs === 0` |
|---|---|
| 36 frames that ran **0** sub-steps | **36 of 36** |
| 145 frames that ran **≥1** sub-step | 10 of 145 |

So 46 of 181 frames (25%) render `step ms 0.00` in the §5 MUST overlay. The two causes are
different and only the first is a defect:
1. **`World.step(dt)` writes `st.stepTimeMs` unconditionally**, including when `wanted === 0` and
   no sub-step ran. `src/core/world/world.ts:119,143`: `t0 = st.clock()` is taken before the
   `try`, and `st.stepTimeMs = st.clock() - t0` runs in all paths. A frame whose `dt` did not
   complete a sub-step therefore *overwrites* a real measurement with the cost of doing nothing.
   At a 60 Hz rAF against `h = 1/60` this is ~20% of frames by construction.
2. The remaining 10 are `performance.now()` granularity: every non-zero sample lands on a multiple
   of 0.1 ms (5.3, 1.2, 1.1, 0.7, 0.6, 0.4, 0.2), so Chromium is coarsening to 100 µs and a step
   under 50 µs — which a sleeping 11-body stack is — reads exactly 0. Not fixable and not a
   defect; worth one line in `STATUS.md` next to the step-time overlay.
**Expected**: §2 calls `stepTimeMs` "duration of the most recent step". A call that ran no step
has no duration to report and should leave the last one standing.
**Fix**, in `src/core/world/world.ts` (owner: `physics-dev`): count the sub-steps that ran and
assign only if that count is non-zero. One `if`. It changes no simulation behaviour, is inside
§2's wording either way, and removes the 20% half of the noise. Note for whoever takes it: the
app's own `stats()` already reports `subSteps`, so the UI could instead hold the last non-zero
value — but the core is the better place, because every reader of `stats()` has the same problem.
**Status**: **cause 1 fixed, cause 2 confirmed unfixable** — T022 (`ui-dev`, with
`src/core/world/world.ts` opened for this one change). `step` counts the sub-steps it attempted
and the assignment is now `if (ran > 0) st.stepTimeMs = st.clock() - t0`. Pinned by two tests in
`test/core/world/step.test.ts` ("is not zeroed by a step(dt) too small to complete a sub-step",
"is left alone by a non-finite, non-positive or ignored step(dt)"); both were run against a
pristine `git archive HEAD` copy and both fail there, so they discriminate.
**Note for anyone writing a similar test**: a clock of the form `() => { now += 1; return now }`
proves nothing, because consecutive deltas are equal and the unfixed code reports the same number
the fixed one carries forward. The tests use a clock whose *per-read increment* is settable, so a
call can be made to measure exactly 0 regardless of how many times `step` reads the clock — which
itself differs between the two versions.
**Measured in Chromium, `02-stack`, 180-frame samples, three runs each.** Of the frames that ran
**0** sub-steps, 66 of 69 read `stepTimeMs === 0` before the fix and 4 of 67 after (and those four
are a *carried-forward* 0 from a previous coarsened reading, not a fresh one). Cause 2 is
reproduced exactly as described: every non-zero sample in a 180-frame run is a multiple of 0.1 ms
(0.1 0.2 0.3 0.4 0.5 0.6 0.7 0.8 0.9 4.4), so Chromium coarsens to 100 µs and a step under 50 µs
— which a settled 11-body stack is — reads 0 whatever the core does. ~13% of frames still read 0
for that reason alone. `STATUS.md` should say so next to the step-time overlay (`spec-auditor`,
T023).

### D038 — two untagged bodies observed in a running `02-stack`; NOT REPRODUCIBLE — severity: unconfirmed
**Observed by**: the orchestrator, driving the app in Chrome for the first time.
**What was seen**: after loading `?scene=02-stack` and clicking Run once, `world.bodies()` returned
**13** bodies — the 11 from the scene plus `b0` at x=2.317 and `b1` at x=8.293, both untagged — and
the stack had leaned 2.74 m off-centre (`box9` at x=-2.740) before settling.

**Reproduction attempts — three, all clean:**

| attempt | method | bodies | extra ids | asleep | max lateral |
|---|---|---|---|---|---|
| 1 | fresh load, no interaction at all | 11 | none | — | — (paused at step 0) |
| 2 | `__sim.play()` via the hook, 4 s | 11 | none | 10/10 | **0.0218 m** |
| 3 | mouse click on `reset`, then mouse click on `play`, 4 s | 11 | none | 10/10 | **0.0218 m** |

The scene file has 11 bodies and the world had 11 on load, so nothing spawns at load time. Attempt
3 replicated the original interaction exactly (a real synthesised mouse click on the Run control,
not a hook call) and produced a straight stack.

**0.0218 m of lateral drift is consistent with — and slightly better than — the 0.0299 m
`solver-surgeon` measured and the T016 gatekeeper confirmed.** So the engine behaves as documented.

**Status**: **unconfirmed, cannot reproduce.** Recorded rather than closed, because something did
produce those bodies and I do not know what. The most likely explanations I cannot rule out: a
stray pointer event in the first tab (which was a different window size, and whose session began
with a `navigate` that created the tab under the cursor), or an interaction between the dev server
I had started moments earlier and the page's first paint. **It is not filed as a product defect**,
because three attempts to reproduce it failed and filing an unreproducible observation as a real
defect would be exactly the kind of unverified claim this factory's trust rule exists to prevent.
Worth one targeted `browser-qa` test if anyone sees it again: assert `bodies().length` equals the
scene's body count after a pointer-driven play.

**Narrowing, added by `spec-auditor` (T023)** — the disposition is right, the hypothesis as
written is not sufficient, and the entry should not be left implying that a stray click alone
explains it:

- Exactly **three** code paths create a body with a world-assigned id (and `runtime-probe`
  `assigned-ids-and-order` confirms those ids are `b0`, `b1`, which is what was observed): a drag
  with the circle / box / polygon tool, the `duplicate` action, and a rule `spawn`. `02-stack` has
  **no rules**, so that path is excluded outright.
- The default tool is `select` (`src/app/app.ts:69`, re-asserted at `:140`), and a pointer gesture
  with `select` creates nothing — it picks, drags or pans. So a stray pointer event **cannot on its
  own** have produced those bodies.
- What makes it reachable anyway: `c`, `b`, `p` and `d` are **unmodified single-key** shortcuts for
  the circle tool, the box tool, the polygon tool and `duplicate` (`src/app/shortcuts.ts:42-49`),
  bound on `window`. A stray keystroke followed by a stray drag is a complete explanation; a stray
  click is not.
- The create-by-drag path is known to work in a real browser from `test/browser/07-session.spec.ts:105-125`,
  which drags each of the three tools and asserts fresh auto-id bodies appear — i.e. the mechanism
  the narrowed hypothesis needs is demonstrated, just not the trigger.

So: **unconfirmed stands**, and the suggested test should drive a scene through a pointer-driven
play *and* assert `bodies().length` is unchanged after stray keystrokes, since that is the half
the three clean reproductions did not cover.
