# Traps — cross-cutting, carried forward from handoffs

Every implementer reads this before starting. It is the accumulated `## Traps` from completed
handoffs, filtered to the ones that will bite *someone else*. A trap that only affected its own
author stays in its task file.

Added mid-build because four parallel implementers were about to be briefed with the same eight
copy-pasted warnings, which is a sign the information belongs in shared state rather than in a
prompt. The orchestrator appends here when a handoff reveals something another role must know;
nothing is ever deleted, because a trap that stopped applying is still useful history.

**Trust rule, added after two of these turned out to be wrong.** A trap here is authoritative
about *what to do* and only as good as its source about *why*. Gates have now disproved two
stated mechanisms — the V8 sort-stability claim (false since Node 11) and the rigid-joint
Baumgarte claim (experimentally shown to do nothing at all) — both of which I promoted verbatim
from a handoff without reproducing them. Promoting an unverified claim into shared state launders
it into authority, which is worse than leaving it in a task file.

So: **corrections are appended inline, in bold, naming who disproved what.** Nothing is quietly
edited, because a reader who learned the wrong version needs to see it withdrawn. If a trap's
mechanism matters to your work and carries no correction note, it has not necessarily been
verified — reproduce it before you build on it.

---

## From the contracts (T001, `core-architect`)

- **`Infinity * 0 = NaN` is the most likely way to kill this engine.** One `mass * x` in the step
  path with a static body poisons every body it touches within one step, and the symptom
  (everything vanishes) looks nothing like the cause. Use `invMass`/`invInertia` only. There is
  no legitimate exception.
- **Never swap-with-last when removing a body.** It is the obvious optimisation, it passes every
  unit test, and it breaks the §3 round-trip only after a body has been destroyed *and* the scene
  saved and reloaded. ADR-009 forbids it.
- **The reference-face flip.** In polygon–polygon SAT, when the two candidate separations are
  nearly equal the reference face alternates between frames, feature ids change, warm starting
  resets every step, and a stack jitters for no visible reason. `collide.md` requires a
  `0.1 * linearSlop` bias towards keeping A's face. Not a micro-optimisation — do not drop it.
- **Speculative contacts are not touches.** A manifold exists up to `0.04 m` of separation
  (ADR-010). Firing `contactBegin` on manifold *existence* makes `07-domino-rules` score early
  and `05-newtons-cradle` fire five events before anything collides. `world.md` step 14 defines
  the touching criterion; use it.
- **Sort the broadphase pairs.** The sweep emits pairs in `minX` order, which is *not* ascending
  `(a, b)`. Without the re-sort, contact solve order depends on body positions and two logically
  identical worlds diverge.
- **`serialize()` that forgets the warm-start cache or the touching sets** passes a naive
  round-trip test (positions match at t0) and fails 120 steps later. `factory/gates/fixtures/
  runtime-probe.ts` tests exactly this; read it before implementing `serialize`.
- **`BodyState.position` is the body origin, not the centre of mass.** They differ only for a
  polygon whose point list is not centred on its own centroid.

## From foundation + bodies (T002, `physics-dev`)

- **`makeShape` returns `kind: 'polygon'` for a §2 `box`.** Anything switching on `Shape.kind`
  sees **two** kinds, never three. The `'box'` survives only in `BodyDesc`, which is what makes
  `serialize()` re-emit a box rather than a 4-point polygon.
- **`BodyFlag` lives in `src/core/bodies/flags.ts`** and is re-exported from `store.ts`. That is
  structural, not decorative: it is what keeps `store → {state, material, integrate}` acyclic.
  Importing `BodyFlag` from `store.ts` is fine; adding a *runtime* import of `store.ts` into
  `state.ts`, `material.ts` or `integrate.ts` creates a cycle. They import its types only.
- **Normals and perpendiculars produce `-0` on axis-aligned components** (`-ex/len` with
  `ex === 0`). Arithmetically identical to `0` and stable across runs, but `Object.is` and
  `toEqual` distinguish them — so an oracle comparing a normal against a literal `0` fails for a
  reason that has nothing to do with physics. Use `toBeCloseTo`, or `+0` normalisation, or expect
  `-0` deliberately.
- **`removeBodyAt` invalidates every index at or above `i`.** It rebuilds `byId`, but it cannot
  know about your contact list, joint indices, island membership or warm-start indices. Rebuild
  or remap them in the same sub-step. Caches keyed by `uid` need nothing.
- **`pushBody` sets `s.count` before writing the row** (so `recomputeMass` and `setOrigin` see a
  valid body) and calls `makeShape` before that (so a `RangeError` from a bad desc leaves the
  store uncorrupted). Preserve that order if you touch it.
- **No local alias of a typed array survives a `pushBody`.** The store deliberately contains no
  such alias anywhere: growth replaces every column. Write `s.cx[i]`, never
  `const cx = s.cx` across a possible growth.
- **`readBodyState` copies `tags`**, so a caller cannot mutate store state through the §2
  projection. A rule that needs to change tags must write `store.tags[i]` directly.
- **A static body is never reported `asleep: true`** even with the flag set, but `isAsleep(s, i)`
  reads the raw bit. `readBodyState` for anything user-visible, `isAsleep` for the step path.
- **`originOf`/`setOrigin` cannot round-trip bit-exactly for an arbitrary angle** — measured 2.3%
  of random triples off by one ULP, and the information is genuinely lost, not recoverable by a
  compensated subtraction. Mitigated by special-casing `localC === (0,0)`, so every circle and
  every box round-trips bit-identically. **Consequence for `serialize()`: write `cx, cy` directly
  and never re-derive the centre of mass from `BodyState.position`**, or reloading shifts
  off-centre polygons by an ULP and the §3 round-trip stops being exact.
- **`resolveMaterial` is per field, first *valid* match wins.** An out-of-range or non-finite
  candidate (`density: 0`, `friction: -1`, `NaN`) falls through to the next source rather than
  being stored. Every density written into the store must come from it, including after a
  `setMaterial` rule action — `recomputeMass` throws `RangeError` on a non-finite or non-positive
  density *deliberately*, so reaching that throw means a code path bypassed sanitisation.
  Untrusted scene values never throw; they fall back and are reported via `missing`.

## From broadphase (T004, `physics-dev`)

- **`findPairs` throws `RangeError` if `aabbs.capacity < s.count`, deliberately.** Reading past a
  typed array yields `undefined -> NaN`, every comparison goes false, and pairs silently vanish —
  a tunnelling bug with no symptom at the broadphase layer. It fails loudly instead. If you see
  that throw, a caller forgot to grow the AABB arrays after `pushBody`.
- **The polygon AABB inlines `shapeAabb`'s arithmetic** rather than calling it, because
  `shapeAabb` allocates a fresh object and the loop runs per body per sub-step. `aabbs.test.ts`
  asserts bit-identity (`toBe`) against `shapeAabb` over 40 seeded rotated boxes, so the
  duplication cannot drift silently — but if you change `shapeAabb`, that test is what tells you.
- **`findPairs` uses an explicit bottom-up merge sort, not `Array.prototype.sort`.** The tie-break
  is `(minX[i], i)` and it is specified on purpose: an unspecified tie-break makes contact solve
  order position-dependent, the contract bans `Array.prototype.sort` here, and a comparator on an
  index array allocates. **Correction (T004 gate):** an earlier version of this trap justified it
  with "V8's sort is not stable for all inputs". That has not been true since V8 7.0 / Node 11.
  The decision stands; the reason was wrong, and a future agent who checked the fact might
  reasonably have dismissed the whole trap.
- **Angular sweeping does not exist.** A fast-*spinning* thin plank can still tunnel. ADR-010
  accepts this and requires it be reported rather than claimed; `BROAD.margin` is the only
  angular cover. This must appear in `STATUS.md` as a stated limitation of the anti-tunnelling
  SHOULD, not as a silent gap.
- **Sleeping exclusion is `both asleep`, never `either`.** Widening it to `either` fails 11 tests
  and breaks waking: a moving body must still pair with a sleeper or it can never wake it.

## From islands and sleep (T006, `physics-dev`)

- **An island sleeps on sub-step 31 at `h = 1/60`, not 30.** Thirty additions of `1/60` come to
  `0.49999999999999994`, which fails `>= 0.5`. Any oracle or scene test computing the expected
  step count as `Math.ceil(timeToSleep / h)` is off by one, and the symptom reads as "sleep is one
  frame late" rather than as anything resembling a float problem. Derive the count by the same
  repeated addition the implementation uses.
- **Fields and gravity never wake a sleeper** (ADR-006). A world-sized drag field would otherwise
  keep all 300 bodies awake forever, which is the exact failure sleeping exists to prevent. There
  is a test asserting a force written into the accumulator every step does *not* wake a sleeper.
  The orchestrator's T006 brief got this backwards; the contract is right.
- **`buildIslands` expects non-sensor contacts only** and drops any contact with a sensor
  endpoint. Hand it a filtered list.
- **Statics are island boundaries, not members**: `islandOf === -1`, never unioned, absent from
  every `bodies` list. Ten boxes on one ground plane are ten islands until they touch each other;
  two stacks on shared ground are two islands.
- **Sleeping zeroes `vx`, `vy`, `w` exactly**, so a sleeper is bit-stable over long runs. If you
  add a code path that writes velocity to a sleeping body without waking it first, long-run
  determinism oracles will fail in a way that looks like solver drift.
- **The pipeline owns the wake sources this module cannot see**: a new broadphase pair involving
  an awake body, removal of a body a sleeper was touching (re-look-up the survivor's index after
  `removeBodyAt`), and every §2 mutation aimed at a body — rule `applyImpulse`, `setMaterial`, an
  inspector edit, the mouse drag joint. "Contact or joint whose other end is awake" is already
  handled inside `updateSleep`, so that one cannot be forgotten.

## From joints (T005, `physics-dev`)

- **A revolute's `motorSpeed` without a `maxMotorTorque` is a motor that does nothing.**
  `joints.md` says `maxMotorTorque: 0` means off and §2 gives no default, so `{ motorSpeed: 5 }`
  alone produces a bit-identical run to no motor at all. `scene-author` and `ui-dev` must always
  emit **both** fields; a scene author will otherwise hit this and conclude motors are broken.
- **`length` defaults to the *current* anchor distance.** Creating a joint mid-fall captures
  whatever separation existed at that instant. `04-pendulum` depends on this (it is what puts the
  bob at rest length on step 0) and a UI drag tool will be surprised by it.
- **Joint anchors are centroid-relative, not origin-relative.** Identical for a circle or box,
  different for an off-centre polygon — the kind of bug that shows up in exactly one scene.
- **`jUpper` is stored negative and `-0` is a real hazard.** `Math.max(x, 0)` gives `+0` but
  negating it gives `-0`, which `Object.is`/`toEqual` distinguish and which does not survive a
  JSON round-trip. Both `jUpper` and `jMotor` are normalised with `next === 0 ? 0 : …`. Anything
  writing a clamped-at-zero impulse needs the same guard.
- **A rigid distance joint gets no velocity bias on purpose** (ADR-002). If you see joint drift,
  the fix is more position iterations, never a velocity bias.
  **Correction (T005 gate, experimentally disproved):** an earlier version of this trap claimed a
  Baumgarte term there "makes `04-pendulum`'s amplitude grow". It does not — it does *nothing*.
  The gate instrumented `js.bias[k]` as the rigid velocity solve reads it and found it is exactly
  `0` for the pendulum, because the position pass has already driven the length error to ~2e-16,
  so there is nothing for a velocity bias to multiply. Adding `+ β * js.bias[k] * invH` passes all
  44 tests at β = 0.05, 0.1, 0.2, 0.5 and 1.0, with period *and* amplitude bit-identical at every
  β. The genuine Baumgarte-only alternative (position pass deleted, β = 0.2) in fact **decays
  less** — −0.031% over 30 s against the shipped path's −0.21% — and is killed by the two length
  tests, not by anything about amplitude. The decision is right; the mechanism given for it was
  invented.
- **The soft constraint damps even at `damping: 0`** — decay per step is
  `(1 + 2ζhω + (hω)²)^(-1/2)`, which is `< 1` at `ζ = 0`. For a visibly ringing spring the lever
  is low Hz, not low damping. Do not remove the `impulseScale` relax term to "fix" it; that term
  is what makes the implicit solve stable.
- **A revolute's anchor velocities must be re-read after the motor and limits run.** Computing
  them once at the top of the joint's iteration is the obvious factoring and makes the motor and
  the point constraint disagree by one iteration — it still looks plausible, it just converges
  worse.
- **Joints do not respect sleep.** A joint whose bodies are asleep is still solved if the caller
  passes it, and it *will* move a sleeping body. Filtering is the pipeline's job.

## From narrowphase (T003, `physics-dev` + gate)

- **Contact points are MID-WAY between the two surfaces, not on A's surface.** A solver that
  assumes A's surface is off by `sep/2` on every contact. `collide.md`'s wording ("on the surface
  of A, mid-way along the normal between the two surfaces") reads either way; the implementation
  and its tests are unambiguous, and mid-way is the behaviour. Mutating it to A's surface fails 4
  tests, so this is pinned.
- **A `false` return from `collidePair` means the pair is not solved at all for that sub-step** —
  not "solved with zero impulse". Treat the two differently if you are counting contacts.
- **`fid`'s two halves mean different things depending on the region.** For a polygon the
  reference half is an edge index in a *face* region and a **vertex** index in a *vertex* region;
  for a circle its half is a region tag, not an index. Do not decode `fid` assuming one scheme.
- **`findMaxSeparation` is non-reentrant** — it communicates through module-level scalars. Do not
  call it from inside a callback that could re-enter it, and do not parallelise around it.
- **`makeShape` makes a zero-length edge normal unconstructible**, so the narrowphase never needs
  to guard it: `makeShape` throws `RangeError` first. If you build a `Shape` by hand in a test,
  you lose that guarantee.

## From broadphase, second pass (T004 gate)

- **The stale-AABB `RangeError` guard is much weaker than it looks.** It throws only when
  `aabbs.capacity < s.count`. Since `createAabbArrays` defaults to 256 and grows by doubling, the
  normal case has spare capacity and there is **no throw**: with bodies pushed and
  `computeAabbs` not re-run, `findPairs` returns silently using rows still `[0,0,0,0]` — a
  degenerate point box at the origin — emitting false-positive pairs with body 0 and capable of
  missing every real pair those bodies have. That is the symptomless tunnelling the guard was
  meant to prevent, one branch over. **The pipeline must call `computeAabbs` every sub-step after
  any add or remove; do not rely on being told.** See D012.

## From the contact solver (T009, `physics-dev` + gate)

- **Warm starting keys on `(uidA, uidB, fid)`, never body index.** Indices shift on
  `removeBodyAt`; uids never do. Measured consequence of getting the *read* side wrong: a five-box
  stack with a body removed beneath it goes from 0.00136 m to 0.02791 m deepest overlap over 120
  sub-steps — 20x worse and 5.6x `linearSlop`, because every lookup misses from the removal
  onwards and the solve is silently cold. See D024.
- **The warm-start key packing is exactly saturated.** `MAX_UID * UID_B_SCALE = 2**19 * 2**13 =
  2**32 = UID_A_SCALE`. Raising `MAX_UID` by one bit silently aliases two contacts onto one
  accumulator. There is a `RangeError` guard; do not raise the bound without re-deriving the
  scales. See D025.
- **The position pass carries the lever arms forward, and that half is load-bearing** — four
  mutants die on it. **Correction (T009 gate):** the same trap originally claimed the *separation*
  re-derivation prevents over-correcting "by `v*h` every step". Measured, that half is worth 0.3%
  of steady-state overlap and 2% of the first-second peak, and using `cp.sep` directly passes all
  426 tests. The design is right — correct by construction, free — but the stated consequence was
  an order of magnitude too large. Third time a gate has corrected a trap's mechanism; see the
  trust rule at the top of this file.
- **`positionIterations` does nothing for stack *settling*** — first sleep lands at sub-step 584
  for 1, 2, 3, 4 and 8, overlap varying 0.00477–0.00482. The only lever on the stack is the total
  sweep count. **Correction (T016):** it is not inert in general — `positionIterations: 1` kills
  two friction tests. Do not spend time on it for stacks; do not conclude it can be lowered.
- **`e = 1` gains energy, and it is the integrator, not the solver.** `integrateVelocities` runs
  before the restitution reference is captured, so a bounce returns `v + g*h`, gaining
  `v*g*h + (g*h)²/2` of specific energy per bounce. Measured 0.34% *below* that closed form over
  20 bounces. Consequence: `e <= 0.7` settles to exactly zero; `e >= 0.75` limit-cycles at a
  2.8–7.8 cm apex. Do **not** write an oracle demanding zero growth — bound it by the closed form
  from both sides. ADR-013 has the reasoning.
- **`solveContactVelocities` takes no island range, deliberately.** Islands share no dynamic body,
  and a static body shared between islands cannot carry coupling because every write to it is
  multiplied by a zero inverse mass — so all-joints-then-all-contacts in ascending index order is
  bit-identical to a per-island loop. Do not "fix" the missing parameter.
- **`out` indices are not manifold indices.** A zero-point manifold produces no constraint, so
  island endpoint arrays must be built from the `ContactArray`, not from the manifold list.

## From the stability pass (T016, `solver-surgeon`)

- **A relax pass has nothing to relax in this engine unless restitution moves out of the velocity
  sweeps — and adding one anyway *deletes the bounce*.** ADR-002 chose a pseudo-position pass over
  soft constraints, so there is no positional velocity bias; the thing Box2D 3.x's relax pass
  exists to remove does not exist here. Add relax sweeps while restitution still lives inside
  `solveContactVelocities` and the relax sweeps drive `vn` back to 0 by lowering `jn`, so you
  measure a solver that has stopped bouncing. The three-stage order (biased → relax → restitution)
  is not stylistic; it is the only order in which a relax pass is not destructive.
- **`useBias: false` must drop the restitution target only — never the speculative limit.**
  Dropping speculation in the relax sweeps lets a fast body pass through the surface it was meant
  to stop at.
- **`velocityIterations` and `relaxIterations` are interchangeable for a stack and not for
  restitution.** A stack has `e = 0` and `sep <= 0`, so a relax sweep is bit-identical to a biased
  one there — 8+4 reproduces 12+0 digit for digit. Tuning one by watching only the stack will
  silently change restitution behaviour.
- **Exact-float-zero assertions in `test/core/solver/friction.test.ts` pass by luck.** Two
  "stays put below the friction angle" tests assert `expect(m.speed).toBe(0)`. They hold on the
  shipped configuration but die under five of sixteen solver reorderings/retunes — none of them a
  physics error. Measured 1.42e-17 and 3.25e-18 m/s at 24+1 sweeps. The next tuning pass will
  almost certainly trip them. A bound many orders under `SLEEP.linearTolerance` is still far
  stronger than anything physical.
- **This machine IS the §5 target hardware. Do not derate performance numbers.**
  `sysctl -n machdep.cpu.brand_string` → `Intel(R) Core(TM) i9-9880H CPU @ 2.30GHz`,
  `hw.model` → `MacBookPro16,1`: a 2019 16-inch MacBook Pro, which is exactly what §5 means by
  "a 2019-era laptop". T016 assumed Apple silicon and derated its step times by 3.5x; the T016
  gate caught it and re-measured. **Correction:** the raw figures need no adjustment, so the §5
  MUST is supported more strongly than T016 claimed — the gate's un-derated figure is **14.5% of
  a 16.67 ms frame at 200 bodies on a dense pile**. `spec-auditor` should quote that and drop the
  3.5x factor entirely.
  The lesson is worth more than the number: T016 did the right thing by flagging the derate as an
  assumption rather than burying it, but the assumption was one shell command from being a fact.
  **Before flagging something as unknowable, check whether it is cheaply knowable.** Partly my
  omission too — my brief named the §5 budget without saying the host was the target machine.

## From the world pipeline (T012, `physics-dev`) — read these before writing scenes or oracles

- **A gap between 0.02 m and 0.04 m never reaches the narrowphase at all** for bodies with no
  relative velocity. `BROAD.margin` fattens AABBs by 0.01 m each side, so beyond `2 * margin` no
  pair is emitted and no manifold exists — even though `COLLIDE.speculativeMargin` is 0.04 m.
  Measured exactly on the boundary: a circle resting 0.02 m above a box gives
  `minY 0.010000000000000018 > maxY 0.01`, dropped by 1.8e-17.
  **For scene and oracle authors:** a test expecting a speculative manifold must use a gap under
  **0.02 m**, or give the bodies closing velocity — the sweep term `v*h` is what covers the band in
  the case anti-tunnelling actually cares about. A test written at exactly 0.02 m is a coin flip
  on float rounding.
- **`restitution` combines as `max(ea, eb)`, so a "dead" floor needs `restitution: 0` on the floor
  too.** A ball dropped 0.1 m onto a default-0.2 floor bounces clear and fires a second
  `contactBegin` four sub-steps later. Two of T012's own event tests were wrong this way before it
  set restitution on both bodies. **Anyone authoring a no-bounce scene must set it on the ground**,
  not just on the falling body.
- **Falling asleep must not end a contact.** A sleeping pile produces no constraints at all, so a
  naive contact diff fires `contactEnd` for every contact in the pile the moment it settles and
  `contactBegin` again when it wakes — `07-domino-rules` would re-score every time a pile is
  nudged. T012 fixed it in two halves (carry forward a pair whose bodies are both frozen; make
  every wake transitive over the recorded touching set). If you see spurious contact events around
  sleep transitions, this is the machinery involved.
- **A rejected `addBody`/`addJoint` still consumes its counter value**, deliberately: `b3` can be
  missing from a world whose next generated id is `b4`. The counters are a pure function of the
  *call sequence*, not of which calls succeeded, so two identical sequences produce identical ids
  whatever the input validity. Do not assert that generated ids are contiguous.
- **Handle ids are unique across fields, joints and rules** even though the counters are separate —
  `remove(handleId)` resolves by string against the three tables in order, and a supplied id that
  collides with any of them gets `#2` appended.
- **`loadScene` applies body runtime state *after* the joints**, because `addJoint` wakes both ends
  by design (D007) and restoring a sleeping jointed body first would wake it as a side effect of
  loading. Consequence: the `localA`/`localB` scene extensions are load-bearing, not decorative —
  `pushJoint` derives local anchors from the descs' pose and those fields overwrite them.
- **`wake()` is O(touching) per call.** Waking one body of a 300-body pile is a few hundred
  thousand comparisons, once. Fine at the rate wakes happen; never call it in a loop over all
  bodies.

## From the application (T015, `ui-dev`)

- **Field handles are addressable only by `allocId` ordering, and that is undocumented coupling.**
  `FieldDesc` has no `id` in §2, so serialized fields carry none. The UI addresses field *k* in
  `scene.fields` as `f{k}`, which holds because `populate` adds fields in scene order against a
  fresh `nextField`. Correct today; a future change to `populate`'s order breaks the field tool
  **silently**. T017 fixes it by emitting an optional `id` the way joints already do — if you are
  reading this before T017 landed, do not rely on the ordering without checking.
- **`stats().stepTimeMs` is `0` unless the caller injects `clock: () => performance.now()`**
  (ADR-012 — the core may not read a clock). It is easy to render a confident `0.00 ms` in an
  overlay and not notice it is a missing injection rather than a fast frame.

## From the benchmark scenes (T013, `scene-author`)

- **`06-attractor` sets `world.gravity` to `{0, 0}`, and an explicit `WorldOptions` beats the
  scene's own `world` block** (`mergeOptions`). A UI scene menu that re-applies a global gravity
  setting on load will silently kill that scene. Pass the scene's world block through untouched.
- **All eight scenes carry a `name` field equal to their filename stem**, so the §7.2 scene menu
  can key on either.
- **A simultaneous elastic contact chain only transfers half its momentum** (D028). Restitution
  targets are fixed at sub-step start and applied in one pass, so in a chain of *touching* bodies
  only the first pair has a non-zero target. Consequence for anyone writing an elastic-chain test:
  at a 0.019 m initial gap the same solver produces a textbook result, so a test that passes with
  gaps proves nothing about the touching case §6 actually specifies.
- **A fast rolling circle rests much deeper than a resting box** — 0.016982 m at 4.58 m/s versus
  4.24 mm for `02-stack`'s boxes (D029). A penetration oracle written against `linearSlop` alone
  will fail on `01-projectile`.

## From the contacts accessor (T017, `physics-dev`) — one of these affects every agent

- **A `tar`/`cp -r`/`rsync`/`git archive` of the working tree is a *measurement* of it, exactly as
  a commit is.** T017 tarred the tree for a scratch mutation sweep while a peer had
  `src/core/world/serialize.ts` flipped to `touching: []`; the poisoned copy reported two mutants
  as **surviving** when both in fact die, and truncated two more runs. Had it trusted that, it
  would have reported coverage gaps that do not exist.
  **Before taking a scratch copy, run `git status --porcelain` and confirm every modified path is
  one you own — then re-check after.** "Mutate only outside the repo" protects the repo; it does
  not protect your copy from a peer's open mutation window.
- **`contacts()` is prepare-time geometry, not post-integration geometry.** `prepareContacts`
  (step 8) writes the point and separation; nothing after it updates them, because
  `solveContactPositions` moves bodies, not points. So the point describes the pose *before*
  `integratePositions` and trails the body by up to one sub-step of travel — measured 6.7 cm at
  4 m/s, and 7.6 cm for `01-projectile`'s rolling circle. It is live per-sub-step data and it
  fixes the first-touch staleness it was added for, but **it is not pixel-aligned with the
  rendered body**, and anyone assuming it is will chase a phantom offset.
- **A sleeping island has no contacts, and that is not the same as not touching.** A settled pile
  produces zero constraints while `st.touching` still holds every pair. Anything answering "what
  is touching" must read the touching set; `contacts()` reads the contact array because points and
  impulses only exist there.
- **`contactA/contactB` (indices, step 7, valid within the sub-step) and `contactUidA/contactUidB`
  (uids, step 12, valid until the next sub-step) answer different questions.** Do not merge them:
  the island builder needs indices and the debug reader must survive a body removal.

## From the application, addendum (T015, `ui-dev`) — the first entry will catch an oracle author

- **A settled pile legitimately reports ZERO contacts, and `stats().contactCount` goes to 0 with
  it.** Any assertion of the form "a resting stack has contacts" — against `contacts()` **or**
  against `stats().contactCount` — fails against a *correct* engine, because a sleeping island
  produces no constraints at all. The **touching set** is what persists across sleep, and it is not
  reachable from §2 at any point: the event bus is the only way to observe it. Verified on
  `08-stress-300`: 725 live constraints while active, 0 once all 300 bodies are asleep.
- **The contact-marker lag is an identity, not a bound: `lag = speed x fixedTimeStep`, exactly.**
  T015 reproduced this rather than quoting my figure (TRAPS trust rule) and pinned it to three
  decimals over 200 sub-steps: a circle rolling at 6.00 m/s puts its marker 10.00 cm behind the
  point beneath its centre, against `6/60 = 10.00`. My earlier "6.7 cm at 4 m/s" is the same law
  (`4/60`). **Correction to the T017 entry above**, which stated it as an upper bound of "one
  sub-step of travel" — true but weaker than the fact. Anything reasoning about this should use
  the identity and read the scene's own `fixedTimeStep` rather than assuming 1/60.

## From the application, traps (T015) — the favicon one affects the `browser` gate directly

- **Chrome requests `/favicon.ico` unprompted and a 404 on it IS a `console.error`.** It was the
  only console error in an otherwise clean session, it has nothing to do with the app, and the
  `browser` gate counts it against §7.3. An inline `data:` URI favicon in `index.html` answers the
  request with no network round trip. Anyone shipping a page under that gate needs this.
- **`position: absolute; inset: 0` does not resize a canvas.** A canvas is a *replaced* element, so
  with `left`/`right` both 0 and `width: auto`, CSS resolves the width to the **intrinsic 300x150**
  rather than to the containing block. T015's canvas drew into the top-left sixth of the viewport
  for its entire first implementation — and it is nearly undetectable, because `worldToScreen`,
  `screenToWorld`, the render transform and the pointer mapping were all perfectly consistent
  *with each other* at 300x150, every round-trip test passed, and the performance numbers looked
  excellent because the canvas was tiny. **`width: 100%; height: 100%` is mandatory.** The symptom
  to watch for is `canvas().getBoundingClientRect()` returning exactly 300x150.
- **A screen-space pick slop must not be applied in one pass.** `PICK_SLOP_PX = 4` is 0.31 m at
  13 px/m, larger than half of `02-stack`'s 0.5 m boxes — so clicking the exact centre of a box
  selected the box *above* it (matched on slop, topmost wins) while the hook reported the correct
  pixel. Fix: an exact-containment pass over all bodies first, slop only as a fallback. **Any hit
  test with a zoom-dependent tolerance has this bug.**
- **An unclamped soft joint to the cursor is a catapult, not a drag.** §2's `distance` joint has no
  `maxForce` (Box2D's mouse joint caps it at a multiple of mass), and a soft spring's impulse is
  proportional to its error — so a cursor 20 m away produced **4.85 m of travel in one sub-step
  (~290 m/s)** and passed through a static wall. Clamp the **target** to a fixed distance from the
  grab point: it bounds the error and therefore the speed while leaving the whole constraint in the
  solver. At `DRAG_MAX_PULL = 0.35 m` the drag still stops dead against walls 1 m, 0.3 m, 0.1 m and
  even 0.05 m thick.
- **`diagnostics()` is a cursorless read** — it returns the world's entire accumulated list on
  every call, by design, so no reader can consume another's messages. Draining it naively per frame
  turns one bad scene entry into a status line that never stops scrolling. The cursor belongs to
  the caller and must reset when the world is replaced.
- **`BodyEdit` cannot *clear* a per-body material override.** `editBody` tests
  `edit.density !== undefined`, so `undefined` means "leave it alone". Since `resolveMaterial` is
  per field with the body override first, **a body carrying an explicit `friction` is immune to a
  `setMaterial` rule and to a name-only material change from the inspector.** Accepting `null` as
  "remove this override" would fix both. T015's workaround: create tools write a material *name*
  only (so rules can still address the body) and the inspector writes name *and* numbers (so the
  edit visibly takes effect).
- **A `-0` turns up immediately in UI arithmetic** too — `0 * strength` for an axis-aligned
  normalised drag direction. `toEqual({ x: -0 })` and `toEqual({ x: 0 })` are different
  assertions.

- **`reset()` re-baselines on a user edit made while the step count still matches the baseline.**
  So "delete a body, press reset, expect it back" **fails by design**: the baseline moved with the
  edit, because otherwise the first press of reset would silently discard everything a user placed
  while paused. To exercise reset as intended: load a scene, *run* it, then edit — reset discards
  the edit. `Sim.baseline()` is readable if you want to assert the mechanism. A judgement call, not
  a spec requirement.

- **Playwright treats `[aria-disabled="true"]` as "not enabled" and waits on it exactly as it waits
  on the `disabled` property.** So does `readonly`, and so does `pointer-events: none`. All three
  reproduce the §7 hazard that D035 was filed for: a driving harness does not fail, it *waits*, and
  a waiting harness looks like a hung evaluation rather than a failed assertion. Measured: three of
  five new checks failed with `element is not enabled` at `locator.click` on `play` and
  `locator.fill` on `inspector-mass`.
  **The orchestrator's D035 ruling explicitly permitted `aria-disabled` as a safe affordance. That
  was wrong.** The only safe affordance for a §7.2 control is a **bare CSS class** that writes no
  property and no ARIA state. Anyone shipping a page graded by a browser harness needs this, and
  `aria-disabled` is the natural first thing to reach for.
