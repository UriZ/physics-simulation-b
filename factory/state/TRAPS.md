# Traps — cross-cutting, carried forward from handoffs

Every implementer reads this before starting. It is the accumulated `## Traps` from completed
handoffs, filtered to the ones that will bite *someone else*. A trap that only affected its own
author stays in its task file.

Added mid-build because four parallel implementers were about to be briefed with the same eight
copy-pasted warnings, which is a sign the information belongs in shared state rather than in a
prompt. The orchestrator appends here when a handoff reveals something another role must know;
nothing is ever deleted, because a trap that stopped applying is still useful history.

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
  is `(minX[i], i)` and it is specified on purpose: V8's sort is not stable for all inputs and an
  unspecified tie-break makes contact solve order position-dependent. Do not "simplify" it.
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
- **A rigid distance joint gets no velocity bias on purpose.** A Baumgarte term there makes
  `04-pendulum`'s amplitude *grow*. If you see joint drift, the fix is more position iterations,
  never a velocity bias.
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
