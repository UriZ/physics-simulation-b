---
id: T005
title: Joints: distance (rigid and soft) and revolute with motor and limits
stage: core-unit
owner: physics-dev
status: gated
attempt: 1
base: 34c2b7cb097cbfcc57983368af6b1d89315ddca0
budget: 3
allowed:
  - src/core/joints/**
  - test/core/joints/**
forbidden: []
depends_on:
  - T002
contracts:
  - factory/contracts/joints.md
---

## Brief

Implement `factory/contracts/joints.md`: the distance joint (rigid **and** soft) and the revolute
joint (motor **and** limits). §4 MUST requires the distance joint in both modes; the revolute is
a committed §4 SHOULD per `factory/decisions/ADR-001-stack-and-scope.md`, so it is in scope with
its motor and its angle limits both working — not a type with a TODO behind it.

### Anchors are the part that goes wrong

§2 says joint anchors are given **in world coordinates as of the moment the joint is created**.
So: convert to body-local at creation, store local, and reconstruct world anchors each step from
the current transform. State in your handoff exactly what you store, because `serialize()` has to
round-trip it and the world implementer will need to know (`b: null` means the world anchor is a
fixed world point, not a body-local one).

### Specifics

- `stiffness` is in **Hz** (oscillation frequency) and `damping` is a ratio where 1 is critical.
  Omitting `stiffness` means a **rigid** joint — a genuinely different code path, not a soft
  joint with a large constant. `joints.md` gives the exact soft-constraint formula; use it rather
  than inventing a spring, so the `04-pendulum` period comes out right.
- Revolute `motorSpeed` and `limits` describe `a` relative to `b`, positive counter-clockwise.
  Limits need their own accumulated impulses with the correct sign clamping, and a motor needs
  `maxMotorTorque` respected — an unclamped motor is the usual way this feature "works" while
  being wrong.
- `b: null` means the world. The world has infinite mass: use zero inverse mass, never
  `Infinity` arithmetic (`factory/state/TRAPS.md`).
- Warm starting: joints accumulate impulses across steps like contacts do. Expose whatever the
  world needs to serialise them.
- Joint rows hold **body indices**, which `removeBodyAt` invalidates. Say in your handoff how a
  joint whose body is destroyed behaves — §2 gives no semantics, so pick one, make it not crash,
  and document it for the world implementer.

### Tests

- A rigid distance joint holds its length to a tight bound over 600 steps.
- A soft joint at a stated stiffness/damping oscillates at approximately the stated Hz and decays
  — assert the measured period against the analytic one with a stated tolerance.
- A 1 m pendulum from a world anchor released at a small angle has period within a few percent of
  `2π√(L/g)`. This is `04-pendulum`'s whole point, so get it right here where it is cheap.
- Revolute: motor reaches target speed within a stated time; `maxMotorTorque` caps it; both limits
  hold under load applied in each direction.

## Acceptance

- [ ] `node factory/gates/gate.mjs core-unit --task T005` exits 0
- [ ] Every export in the contract exists with its exact signature
- [ ] Rigid and soft distance joints are separate code paths, both tested as above
- [ ] Pendulum period test passes against the analytic `2π√(L/g)` with a stated tolerance
- [ ] Revolute motor speed, torque cap, and both angle limits each have a passing test
- [ ] `b: null` world anchors work and use zero inverse mass, not Infinity arithmetic
- [ ] Your handoff states: what is stored for anchors, and what happens to a joint whose body is
      removed

## Handoff — physics-dev — 2026-12-04T00:07:14Z

**Result**: DONE

**Gates**: `GATE_RESULT FAIL :: boundaries:FAIL constraints:PASS unit:PASS`

The boundaries FAIL is **not attributable to T005** and is not fixable from inside my boundary.
Its single cause is `UNOWNED — OUTSIDE EVERY BOUNDARY: .claude/agents/gatekeeper.md`, added by
the orchestrator in commit `22392e2` (before this task started —
`git log 34c2b7c..HEAD -- .claude/agents/gatekeeper.md`). All 13 files the gate attributes to
T005 are listed by it as *in boundary*; 0 forbidden. `unit` is green: typecheck PASS, 23 test
files / 255 tests PASS (44 of those tests are mine).

**Files touched**:
- `src/core/joints/store.ts` (new)
- `src/core/joints/solve.ts` (new)
- `test/core/joints/harness.ts`, `test/core/joints/store.test.ts`,
  `test/core/joints/distance.test.ts`, `test/core/joints/revolute.test.ts` (new)

**What I did**:
- `store.ts`: the contract's `JointStore` verbatim, plus `capacity` and a documented block of
  prepare-time scratch columns (`rax..rby`, `ux/uy`, `axialMass`, `bias`, `k11/k12/k22`,
  `softMass/softImpulse/softBias`). The scratch has to live somewhere because `joints.md`
  requires the Hz→coefficient conversion be computed *once per joint in `prepareJoints`*; none
  of it is serialised state.
- `pushJoint` converts the §2 world anchors once against the bodies' current transforms and
  stores **centroid-relative local anchors** (see **Anchors** below). Non-finite scene numbers
  fall back instead of throwing (§7.3); an unknown body id is a `RangeError` and leaves
  `count` unchanged.
- Rigid and soft distance joints are genuinely separate paths: rigid solves velocity with
  **no bias at all** and has its residual removed by `solveJointPositions`; soft uses the
  contract's `biasRate/massScale/impulseScale` formula at the velocity level and is **skipped
  entirely** by the position pass (a soft joint that gets projected is a rigid joint). The
  `JointFlag.Soft` bit is the switch, set by `pushJoint` only when `stiffness > 0`.
- Revolute: motor → lower limit → upper limit → 2×2 point block, in that order, each with its
  own accumulated impulse. The motor is clamped to `±maxMotorTorque * h` per sub-step; the
  limits are one-sided and speculative (`max(C,0)/h`), so they do not bounce. The point
  constraint re-reads `w` *after* the axial impulses — reusing the prepare-time anchor
  velocities there was a bug I had and fixed.
- `solveJointPositions` moves `cx/cy/angle` directly (no pseudo-velocity needed for joints, so
  no momentum is injected) and returns the largest **linear** error in metres, pre-correction.
- Warm starting applies `jAxial` (+`jPointY`) as a point impulse at the prepare-time lever arms
  and `jMotor + jLower + jUpper` as an axial impulse — `jUpper` is stored **negative** per the
  contract, so the three sum directly.

**Anchors — exactly what is stored** (the world implementer needs this):
- `lax/lay` = the A-end anchor in A's local frame, **relative to A's centre of mass**, i.e.
  `worldAnchorA = (cx[a], cy[a]) + R(angle[a]) * (lax, lay)`. It is *not* relative to the §2
  `position` (the body origin); they differ for an off-centre polygon. Helpers
  `worldAnchorA(js, s, k)` / `worldAnchorB(js, s, k)` are exported — use them, don't re-derive.
- `lbx/lby` = the same thing for B **when `b >= 0`**. When `b === -1` (`desc.b: null`) the pair
  is the **fixed world point** itself, not a local offset, and the world end has zero inverse
  mass (there is no body row at all; every impulse application is guarded by `b >= 0`, so no
  `Infinity` arithmetic appears anywhere in this module).
- `refAngle` = `angleA - angleB` at creation, with the world counted as angle 0, so a revolute
  to the world measures A's rotation *since creation* and its limits are relative to the
  creation pose.
- `jointToDesc` re-emits `anchorA/anchorB/anchor` recomputed from the **current** transforms,
  plus `localA = {lax, lay}`, `localB = {lbx, lby}` and `refAngle`. `loadScene` must prefer
  `localA/localB/refAngle` when present — the world→local→world round-trip is not bit-exact.
  **`localB` is a world point when `b` is `null`.** A rigid joint deliberately emits no
  `stiffness` key, because in §2 an omitted `stiffness` *is* rigidity; re-emitting `0` would be
  harmless today only because `pushJoint` treats `0` as rigid too.
- Serialised runtime state is exactly the five impulse columns (`jAxial, jPointY, jMotor,
  jLower, jUpper`), matching `JointRuntimeState` in `world.md`. Nothing else in the store
  changes after creation, so a reload only needs those five plus the desc.

**A joint whose body is removed** (§2 gives no semantics; this is my pick, and it is tested):
`remapBodyIndices(js, i)` — which the world must call in the same sub-step as
`removeBodyAt(s, i)` — **deletes** every joint referencing body `i` and decrements every stored
index above `i`. Deletion is silent (§2 has no `jointRemoved` event). The rejected alternative
was re-pointing the dangling end at the world, which would weld the survivor to the point in
space where its partner happened to die. The loop runs downwards so its own splices do not
disturb unvisited rows. A `b === -1` world end is never touched by the remap.

**Numbers** (all measured, `h = 1/60`, 8 velocity + 3 position iterations):
- Pendulum, 1 m from a world anchor at 0.05 rad: period **2.0061531 s** vs analytic
  `2π√(L/g)` = **2.0060667 s** → **+0.0043%**. Amplitude over 10 s: 0.049987 → 0.049965
  (−0.04%), i.e. the solver neither pumps nor bleeds the pendulum. Test asserts 1%.
- Rigid length drift: **2.2e-16** over 600 steps (single body, world anchor);
  **8.4e-4 m** for a two-link chain of dynamic bodies — inside `linearSlop` 0.005 but 12
  orders worse, so a long chain is where to look if a scene sags.
- Soft period error is the discrete scheme's, `atan(hω)/h < ω`, so the period is always
  slightly **long**: **+0.36% at 1 Hz, +1.4% at 2 Hz, +5.7% at 4 Hz**. The test uses 1 Hz with
  a 2% bound. Equilibrium sag of a soft joint under gravity is `g/ω²` and matches.
- Soft decay per step is `(1 + 2ζhω + (hω)²)^(-1/2)` — **the scheme damps even at ζ = 0**
  (measured: a 2 Hz spring at ζ = 0 loses ~40% of its amplitude per cycle). ζ = 1 gives exactly
  zero overshoot (measured minimum error 4.4e-16 from a 0.2 m initial stretch); ζ = 0.5 still
  crosses the rest length 15 times in 5 s. So "1 is critical" is true of the discrete system,
  but "0 is undamped" is not.
- Motor: hinged **at the COM** it hits the target speed exactly (`w === 2`) in one sub-step.
  Hinged at the end of a 2 m arm the motor and the point constraint are coupled, so 8
  Gauss-Seidel iterations leave a steady-state residual: **2.0002416 rad/s for a target of 2**
  (+0.012%), reached to within 0.05% by **0.15 s**. Tests bound it at 0.002 rad/s.
- `maxMotorTorque` cap: measured `|jMotor| = 0.0083333 = 0.5 * h` exactly, and a 0.5 N·m motor
  correctly fails to hold a 0.4 kg / 1 m-lever arm (~3.9 N·m of load).
- Limits: worst transient violation **1.08e-3 rad** against the contract's 0.01 rad, from a
  full-gravity load in either direction. Revolute anchor coincidence: **2.8e-17 m**.

**What is not done**:
- `MAX_LINEAR_CORRECTION = 0.2` and `MAX_ANGULAR_CORRECTION = 8°` are declared local to
  `src/core/joints/solve.ts`, and `LINEAR_SLOP = 0.005` local to `test/core/joints/harness.ts`,
  because `src/core/solver/tuning.ts` does not exist and `src/core/solver/**` is outside my
  boundary. They are duplicates of `SOLVER` numbers and ADR-002 says not to scatter those. See
  **Requests**.
- `jointToDesc` returns an exported `JointSceneDesc` declared structurally in `store.ts`, not
  the real `SceneJoint` — `src/core/world/scene-types.ts` is the DAG sink and does not exist.
  The shapes are identical and mutually assignable. See **Requests**.
- Nothing here decides sleep or island membership. A joint whose bodies are asleep is still
  prepared and solved if the caller passes it, and it *will* move a sleeping body (its
  `invMass` is non-zero). Filtering is `islands.md`'s job.
- No `src/core/joints/index.ts` barrel; the contract does not name one.

**Requests**:
- *To `solver-surgeon` (or whoever creates `src/core/solver/tuning.ts`)*: after `SOLVER` exists,
  replace the two constants at the top of `src/core/joints/solve.ts` with
  `SOLVER.maxLinearCorrection` and a new `SOLVER.maxAngularCorrection`, and the `LINEAR_SLOP`
  in `test/core/joints/harness.ts` with `SOLVER.linearSlop`. Values are already identical, so
  this is a mechanical swap, not a behaviour change.
- *To the `world.md` implementer*: in `src/core/world/scene-types.ts`, define `SceneJoint` and
  then either delete `JointSceneDesc` from `src/core/joints/store.ts` in favour of a type-only
  import, or keep it as an alias — but do not let the two drift. Also: call
  `remapBodyIndices(js, i)` in the same sub-step as every `removeBodyAt(s, i)`, and serialise
  the five impulse columns.
- *To `core-architect`*: `joints.md`'s `JointStore` has no home for prepare-time data, which
  the same contract requires `prepareJoints` to compute once. I added scratch columns; if that
  is the wrong shape, say so now rather than after the solver is wired.

**Traps**:
- **`jUpper` is stored negative, and `-0` is a real hazard.** `Math.max(x, 0)` returns `+0`,
  but negating it gives `-0`, which `Object.is`/`toEqual` distinguish and which does not
  survive a JSON round-trip. Both `jUpper` and `jMotor` are explicitly normalised with
  `next === 0 ? 0 : …` in `solve.ts`. Two of my own tests failed on exactly this before the
  fix. Anything that writes a clamped-at-zero impulse needs the same guard.
- **A revolute's `motorSpeed` without a `maxMotorTorque` is a motor that does nothing.**
  `joints.md` says `maxMotorTorque: 0` means off, and §2 gives no default, so
  `{ motorSpeed: 5 }` alone produces a bit-identical run to no motor at all. A scene author
  will hit this. `scene-author` and `ui-dev` must always emit both fields.
- **The anchor velocities in a revolute's point solve must be re-read after the motor and the
  limits run.** Computing them once at the top of the joint's iteration (the obvious
  factoring, and what I wrote first) makes the motor and the point constraint disagree by one
  iteration; it still looks plausible — it just converges worse.
- **The soft constraint damps at `damping: 0`.** Decay per step is
  `(1 + 2ζhω + (hω)²)^(-1/2)`, which is `< 1` even at `ζ = 0`. If a scene wants a visibly
  ringing spring, low Hz is the lever, not low damping. Do not "fix" this by removing the
  `impulseScale` relax term — that is what makes the implicit solve stable.
- **A rigid distance joint gets no velocity bias on purpose.** Adding a Baumgarte term there
  would make `04-pendulum`'s amplitude grow. If someone later sees joint drift and reaches for
  a velocity bias, the fix is more position iterations instead.
- **`length` defaults to the *current* anchor distance**, so creating a joint while a scene is
  mid-fall captures whatever separation existed at that instant. `04-pendulum` depends on this
  (it is what puts the bob at rest length on step 0) and a UI drag tool will be surprised by it.
- Joint anchors are centroid-relative, *not* origin-relative. For a circle or a box these are
  the same point; for an off-centre polygon they are not, and this is the kind of bug that only
  shows up in one scene.

**Factory feedback**:
- `joints.md` specifies behaviour in terms of `SOLVER.linearSlop` from `solver.md`, but
  `src/core/solver/**` is outside this task's `allowed:` globs and does not exist yet, so the
  contract cannot be satisfied as written — I had to choose between a boundary violation and a
  duplicated constant. Either slice-1 tasks that cite `SOLVER` should include
  `src/core/solver/tuning.ts` in their boundary (it is a 6-line file of literals that
  `solver-surgeon` later owns), or `tuning.ts` should be created in the same wave as the
  contracts. The same shape of problem hit `SceneJoint`: a leaf task is required to name a type
  that only the DAG sink defines. One "foundation constants + shared types" task before the
  fan-out would have removed both.
