---
id: T009
title: Contact solver: sequential impulses, friction, warm starting, position pass
stage: core-unit
owner: physics-dev
status: ready
attempt: 1
base: 7f667e72255c51b47c90f7eaf172cb306e1f33b2
budget: 3
allowed:
  - src/core/solver/**
  - test/core/solver/**
forbidden: []
depends_on:
  - T003
  - T005
  - T006
contracts:
  - factory/contracts/solver.md
---

## Brief

Implement `factory/contracts/solver.md`: the contact solver. Sequential impulses with restitution,
Coulomb friction, warm starting and a position-correction pass. Read
`factory/decisions/ADR-002-solver-family.md` and `ADR-003-timestep-semantics.md` first, then
`factory/contracts/collide.md` (implemented — read the real `Manifold` in
`src/core/collide/manifold.ts`), `islands.md` and `joints.md` (both implemented).

This is where §4's hardest MUSTs are decided: *impulse-based contact resolution with restitution
and Coulomb friction (static and dynamic), and penetration correction that produces neither
visible sinking nor jitter*, plus *rolling driven by friction* and *resting bodies come to rest*.

### Your job is correct structure, not tuned numbers

`src/core/solver/tuning.ts` is yours to create with the contract's starting values. It is then
owned by `solver-surgeon`, which will tune it empirically against the ten-box stack. So:

- **Every constant goes in `tuning.ts`**, named and commented. No bare numbers in the solve loop.
  Two other modules are already waiting on this file: T005 left `MAX_LINEAR_CORRECTION = 0.2` and
  `MAX_ANGULAR_CORRECTION = 8°` local to `src/core/joints/solve.ts`, and `LINEAR_SLOP = 0.005`
  local to `test/core/joints/harness.ts`, because this file did not exist. Export
  `maxLinearCorrection`, `maxAngularCorrection` and `linearSlop` so those can be swapped to point
  here. `src/core/collide/tuning.ts` also has a `linearSlop` that **must stay equal** to yours —
  say in your handoff how you kept them from drifting.
- **Do not tune to make a test pass.** If a test needs a magic number, that is a finding for your
  handoff, not a constant to nudge. `PREAMBLE.md` and your role definition both say this; it is
  the boundary between your job and `solver-surgeon`'s.

### The failure modes this module is responsible for

`solver-surgeon`'s role definition lists the usual real causes of stack instability, in the order
they turn out to be true. Read them as a specification of what *not* to do:

- restitution applied to the bias/penetration-correction velocity (injects energy — the classic)
- no relative-velocity caching, so restitution is recomputed from the already-resolved velocity
- friction solved against the post-restitution normal impulse instead of the accumulated one
- penetration corrected positionally without removing the corresponding velocity (jitter)
- contact points not persisted across steps, so impulse accumulators reset every step

Warm starting is a committed §4 SHOULD and the fix for the third and fifth: match contacts across
steps on `(bodyA.uid, bodyB.uid, fid)`. `collide.md` guarantees `fid` is stable for a persisting
feature pair and packs into 13 bits; `ADR-009` gives the exact key arithmetic
(`ua * 2**32 + ub * 2**13 + fid < 2**52`, exact as a double). Note it keys on **uid**, not body
index — indices are invalidated by `removeBodyAt` (`TRAPS.md`).

### Specifics

- **Friction is one cone**: `|jt| <= mu * jn` against the *accumulated* normal impulse. Combination
  rules are fixed: `friction = sqrt(fa*fb)`, `restitution = max(ea, eb)`.
- **Restitution below `restitutionThreshold` relative velocity is dropped to zero**, or a resting
  box micro-bounces forever.
- **Rolling, not sliding** (§4 MUST): a disc on a slope above `atan(mu)` must roll. That requires
  the tangent impulse to apply torque through the correct arm `r` from the **centre of mass**
  (`TRAPS.md`: `BodyState.position` is the origin, not the COM). Test it here: compare `omega * r`
  against contact-point velocity, and confirm a disc on a slope *below* the friction angle stays
  put.
- **Speculative contacts**: `collide.md` produces manifolds up to `0.04 m` separation with
  positive `sep`. Those must not push bodies apart — `ADR-010` specifies the `sep/h` velocity
  bias that makes them stop a fast body exactly at the surface instead.
- Solve per island, in island order, iterating contacts then joints per `solver.md`'s sequence.
  Gauss-Seidel order **is** the result, so follow the contract's order exactly.
- Sensors never receive or exert contact impulses (§2) — they are filtered out before you, in the
  pipeline, but assert it rather than assuming.

### Tests

Unit-level, in `test/core/solver/`: a single box resting on static ground reaches and keeps a
penetration under `linearSlop` with per-step position delta below a stated bound; a restitution-1
ball bouncing does not gain energy over 20 bounces; momentum conserved in a two-body collision
with no gravity and no friction; the roll-vs-slide pair above; warm starting demonstrably reduces
the penetration after N steps versus a cold start (assert the actual improvement, so the feature
cannot be a no-op); a 2-point manifold's two impulses both non-zero on a flat resting box.

If the ten-box stack does not stand yet, **say so with the measured numbers and do not tune** —
that is `solver-surgeon`'s task and the handoff is how it gets routed. `test/core/islands/
sleep.test.ts` has an `it.skip` waiting to be un-skipped once a stack settles; leave it skipped.

## Acceptance

- [ ] `node factory/gates/gate.mjs core-unit --task T009` exits 0
- [ ] Every export in the contract exists with its exact signature; `tuning.ts` exports
      `maxLinearCorrection`, `maxAngularCorrection` and `linearSlop`
- [ ] No bare numeric constant in the solve loop — every one named in `tuning.ts` with a comment
- [ ] `linearSlop` agreement with `src/core/collide/tuning.ts` is structurally enforced, not
      coincidental; say how
- [ ] Warm starting matches on `(uid, uid, fid)`, never body index, and a test shows it measurably
      improves convergence rather than merely existing
- [ ] Restitution is not applied to the penetration-correction velocity — tested by an energy
      bound over 20 bounces at restitution 1.0
- [ ] Friction is a single cone against the accumulated normal impulse
- [ ] Roll-vs-slide: a disc rolls above `atan(mu)` and stays put below it — both tested
- [ ] Resting box: penetration under `linearSlop`, per-step delta under a stated bound
- [ ] Any stack instability is reported with numbers in the handoff and **not** tuned away

## Handoff — physics-dev — 2026-12-04T03:12:00Z

**Result**: DONE (with four reported findings; nothing tuned)

**Gates**: `GATE_RESULT PASS :: boundaries:PASS seals:PASS constraints:PASS unit:PASS`

`unit`: 426 passed, 1 skipped — the skipped one is the `it.skip` in
`test/core/islands/sleep.test.ts`, left skipped as instructed. An earlier run of the same command
reported `seals:FAIL` on nine files, none of which I touched (eight were reported by the gate
itself as authorised to the then-open T011, three were joints tests modified by a peer); the
whole set re-sealed when that task closed, and the re-run above is clean.

**Note for the orchestrator — my files were swept into another task's commit.** `git log` shows
`src/core/solver/**` and `test/core/solver/**` landing in `e7e9942 "T011 closes 11 coverage
defects, all mutation-verified (387 tests)"`, which is PROTOCOL §4a's hazard happening again
while this task was still mid-flight. No damage this time, and specifically because every mutant
in this task was applied to an out-of-tree copy and never to the working tree — the one
discipline that makes such a sweep survivable. The commit message is now wrong about what it
contains, and the test count in it (387) is not the count of the tree it snapshotted (426).

**Files touched**:
- `src/core/solver/tuning.ts`, `src/core/solver/warmstart.ts`, `src/core/solver/contacts.ts`
- `test/core/solver/harness.ts`, `tuning.test.ts`, `warmstart.test.ts`, `contacts.test.ts`,
  `restitution.test.ts`, `friction.test.ts`, `stack.test.ts` (38 tests)

**What I did**:
- `tuning.ts` holds all seven constants; **`linearSlop: COLLIDE.linearSlop`**, imported from
  `src/core/collide/tuning.ts`. The agreement is structural rather than remembered: there is one
  literal in the tree. `tuning.test.ts` asserts the import exists, asserts the field is not a
  literal (`/linearSlop:\s*0?\.\d/` must not match the file), and *also* reads
  `src/core/joints/solve.ts` and `test/core/joints/harness.ts` and compares their three local
  copies against `SOLVER`, so the duplicates T005 had to leave behind cannot drift silently
  while the fold-in is pending.
- `warmstart.ts`: `key = ua * 2**32 + ub * 2**13 + fid`, bounds *asserted* at every insert
  (throws `RangeError` rather than wrapping, because a truncated key aliases two contacts onto
  one accumulator and reads as a solver bug). Keyed on `s.uid`, never on body index. Export is
  sorted by `(ua, ub, fid)`; the map is iterated only by `prune` and `export`, never in the solve.
- `contacts.ts`: prepare → warm start → friction-then-normal velocity sweeps → position pass →
  store. No allocation on the hot path: constraints and their two points are created once by
  `createContactArray` and refilled, impulses go through scalar locals, cache entries are mutated
  in place.
- **The position pass re-derives the current separation** instead of trusting the manifold's
  `sep`, which is already stale (`integratePositions` and the joint position pass both run in
  between). `prepareContacts` snapshots `cx/cy/angle` into module scratch, and each contact point
  is carried forward as a material point of its body through the exact rotation since prepare
  time. This is why no local frame had to be added to `ContactPoint` and the contract's
  interfaces are byte-for-byte as specified.
- **The velocity bias is split by what it depends on.** Restitution depends on the approach
  speed, which is readable only at prepare time, so it is captured once into `cp.bias`.
  Speculation depends on geometry alone (`-sep/h`), so it is re-derived inside each iteration.
  The consequence is that `solveContactVelocities` is a pure function of its arguments — my first
  version cached both behind a module flag reset by `storeImpulses`, which made the solve
  order-of-call dependent; that is gone.
- Mutation-verified **in an out-of-tree copy** (`$SCRATCH/sandbox`, repo files never mutated).
  Eight mutants, all killed: restitution multiplied into the penetration bias (7 tests), the
  restitution target recomputed from the resolved velocity each iteration (3), the friction cone
  unclamped (5), the position pass also writing velocity (2), the accumulators zeroed every step
  (7), the contact torque term deleted (9), `linearSlop` restated as a literal (1), the key built
  from body index instead of uid (1).

**What is not done**:
- The ten-box stack **stands but is not still** at the contract's `velocityIterations = 8`.
  Numbers below. Not tuned, as instructed; `test/core/islands/sleep.test.ts` left skipped.
- The §4-SHOULD relax pass is not written. `useBias: false` is wired and does what the contract
  says (drops both targets); nothing calls it.
- `tangentSpeed` / one-way filters (the contract's stretch hooks) are absent.
- No change to `src/core/joints/solve.ts` or `test/core/joints/harness.ts` — outside my boundary;
  see `## Requests`.

**Numbers**:
- *Resting box, 1x1 on static ground, 300 sub-steps*: `cy = 0.5` to the bit, overlap `0`,
  per-sub-step `|dy|` max **0** at 9 dp (`vy` and `w` sit at 1.2e-17 and do not grow — eleven
  orders of magnitude under `SLEEP.linearTolerance`). Two-point manifold, `jn` equal at both
  points to 8 dp (0.08175 each = one sub-step of weight, split).
- *Deep-penetration recovery*: a box placed 0.1 m inside the ground with `restitution = 1` and
  zero velocity rises monotonically, peak `vy < 0.05 m/s`, and stops at exactly one
  `linearSlop` of residual overlap. This is the direct test that restitution never multiplies the
  correction.
- *Restitution 1, 20 bounces from 2.5 m*: apex grows 3.1145 → 5.8613 m, peak energy ratio
  **2.04x**. This is **not** a solver defect: `integrateVelocities` runs before `prepareContacts`
  (`world.md` steps 2 and 8), so the restitution reference already contains this sub-step's
  gravity increment and an `e = 1` bounce returns `v + g*h`. Closed form: specific energy gains
  `v*g*h + (g*h)^2/2` per bounce. The test runs that recurrence and bounds the measurement by it
  from **both** sides — measured apex 20 is 5.8613 against a prediction of 5.8795 (−0.31%), so
  the solver is *below* the integrator's own gain at every one of the 20 bounces.
- *Settling vs restitution* (1x1 box dropped 0.1 m, 60 s): `e <= 0.7` comes to rest with `vy`
  **exactly** 0 (5–64 bounces). `e = 0.75` onwards never stops — a limit cycle at an apex of
  0.028–0.078 m (650 bounces), `e = 0.9` at 0.169 m, because near the threshold height the
  per-bounce integrator gain exceeds the restitution loss for any `e`. Crossover is between 0.70
  and 0.75.
- *Coulomb cone*: `|jt| <= mu * jn` holds when friction is applied, but the normal pass that
  follows **in the same sweep** can lower `jn` afterwards, so the *stored* pair can sit marginally
  outside the final cone. Worst case over sliding, bouncing, spinning and stacked scenarios:
  **7.9e-5 relative, 4.5e-5 N·s absolute**. No case of `jn === 0` with `jt != 0` was produced.
- *Roll vs slide* (disc r = 0.4, 2 s): 45° slope at `mu = 0.5` (friction angle 26.6°) →
  `|v| = 9.197`, `w = +23.15`, `|w|r = 9.258`, **contact-point speed 0.0612 = 0.67% of |v|**:
  rolling. 30°/`mu = 0.4` → 0.65%. 45°/`mu = 0.1` (`tan θ = 3.3 x 3mu`, outside the disc's
  rolling condition) → contact-point speed **78% of |v|**, `|w|r = 2.75` vs `|v| = 12.49`:
  slipping, which is what proves the cone is a real limit.
- *Block on a slope* (0.5 m x 1 m box, 5 s): 20°/`mu = 0.9` and 35°/`mu = 0.9` (below the 42°
  friction angle) → final speed **exactly 0**, total movement 0.025 m and 0.085 m of settling.
  45°/`mu = 0.9` → slides 8.70 m at 3.47 m/s. 20°/`mu = 0.3` → slides 7.40 m at 2.95 m/s.
- *Warm starting*: five-box stack after 120 sub-steps — deepest overlap **0.00132 m warm against
  0.06861 m cold**, a factor of **52**, and cold is 13x over `linearSlop` while warm is a quarter
  of it. The test asserts a factor of 10 so retuning has room, which still cannot pass if warm
  starting is a no-op.
- *Ten-box stack, `velocityIterations = 8`*: stands indefinitely. Top box 9.4818 m against a
  placed 9.5 (18 mm of sink over ten interfaces, < 2 mm each). Steady-state deepest overlap
  **0.0042–0.0046 m**, under the 0.005 slop at every interface at every step; 0.00515 m peak
  during the first second while ten boxes land at once. **Not still**: a long-period lateral
  oscillation with excursions up to **0.128 m** (oscillating, not growing: 0.041 → 0.110 → 0.072
  → 0.119 → 0.027 → 0.081 at sub-steps 30/60/120/240/480/600) and tilt up to 0.018 rad. Per-body
  max speed cycles between 0.014 and 0.163 m/s.
- *Settle time vs iteration count* — the first window where all ten boxes hold under both `SLEEP`
  tolerances for the 31 consecutive sub-steps sleeping needs:

  | `velocityIterations` | first sleep | deepest overlap | top box |
  |---|---|---|---|
  | 8 (shipped) | sub-step **584 (9.73 s)** | 0.00435 | 9.4818 |
  | 12 | 396 (6.60 s) | 0.00236 | 9.4880 |
  | 16 | 284 (4.73 s) | 0.00196 | 9.4916 |
  | 24 | 146 (**2.43 s**) | 0.00118 | 9.4948 |
  | 32 | 91 (**1.52 s**) | 0.00076 | 9.4964 |

  **`positionIterations` makes no difference at all**: 2, 3, 4 and 8 all give first sleep at
  sub-step 584 and overlap 0.00435±0.00001. The only lever on the stack is the velocity iteration
  count. The skipped sleep test wants 2 s, which needs 24.

**Requests**:
- **To `core-architect`** — three contract corrections, all in `factory/contracts/solver.md`:
  1. *The bias sign is self-contradictory.* The Conventions block gives `bias = -e * vRelNormal`
     for restitution (a target the post-solve `vn` must *exceed*, positive) and `bias = sep / h`
     for speculation (a limit the post-solve `vn` must stay *under*, which under one expression
     has to be negative). One stored field solved by one expression cannot carry both literal
     signs. I implemented `bias` as *the minimum admissible normal velocity*: restitution exactly
     as written, speculation as **`-sep / h`** — the contract's magnitude, negated. ADR-010's
     wording is unaffected (it fixes the magnitude, not the sign).
  2. *The cone invariant needs the qualification measured above.* "`|jt| <= friction * jn` after
     every iteration" cannot hold literally given the contract's own friction-first order, since
     the normal impulse is lowered after friction has been clamped. Either state the bound as
     holding at application time (and the 7.9e-5 stored excursion as expected), or switch the
     order to normal-then-friction, which is what both Box2D 2.4 and 3.x do and which makes the
     invariant exact. I did **not** switch it — the brief says follow the contract's order exactly
     because the order is the result.
  3. *`solver.md` and `world.md` disagree on the order of contacts and joints.* The T009 brief and
     `solver.md` say "contacts then joints"; `world.md` step 9 says "joint velocities, then
     contact velocities, **per island**". Pick one; `world.md` is the pipeline authority and my
     harness follows it.
- **To `core-architect` / `ui-dev`+`physics-dev` on T012 (world)** — `solveContactVelocities`
  deliberately takes **no island range**, unlike `solveJointVelocities(list, from, count)`, and it
  does not need one: islands share no dynamic body, and a static body shared between two islands
  cannot carry coupling because every write to it is multiplied by a zero inverse mass. So
  `(all joints, all contacts)` per iteration in ascending index order is **bit-identical** to
  `world.md`'s per-island loop, and no signature change is required. Four other things the
  pipeline must get right, all of which the harness demonstrates:
  `out` indices are **not** manifold indices (a zero-point manifold produces no constraint), so
  the island endpoint arrays must be built from the `ContactArray`; `prepareContacts` must run
  before `solveContactPositions` in the same sub-step (it is what snapshots the reference
  transforms); `pruneWarmStartCache`'s live set is built with the exported `warmStartKey`; and
  `computeAabbs` must run every sub-step (D012).
- **To the orchestrator / T005 owner** — fold the three remaining duplicates into `SOLVER`:
  `MAX_LINEAR_CORRECTION` and `MAX_ANGULAR_CORRECTION` in `src/core/joints/solve.ts`, and
  `LINEAR_SLOP` in `test/core/joints/harness.ts`. All three now exist as
  `SOLVER.maxLinearCorrection`, `SOLVER.maxAngularCorrection`, `SOLVER.linearSlop` with identical
  values; `test/core/solver/tuning.test.ts` compares them by reading those two files, so the
  fold-in is safe to do and the test goes red if anyone retunes one side only.
- **To `solver-surgeon`** — the table above is your starting point. The stack's problem is
  velocity-iteration count, not the position pass, not the slop, and not the restitution
  threshold. Two further measurements you should not have to re-derive: a restitution of 0.75 or
  more never comes to rest at all (mechanism in the Numbers section — it is the integrator, so
  raising `restitutionThreshold` is the only lever that can touch it), and the `e = 1` energy gain
  is `v*g*h` per bounce and cannot be solved inside this module.
- **To the orchestrator** — `seals` FAIL is not attributable to this task (see Gates).

**Traps**:
- **A missing contact torque can be masked by warm starting.** Deleting the `w` term from the
  *velocity iteration* only still leaves `warmStartContacts` re-applying last sub-step's tangent
  impulse through the correct lever arm, and a disc on a slope goes on rolling, so the roll test
  passes. Deleting it from the shared `applyPointImpulse` kills nine tests. If you are mutating
  to check a rotational test, mutate the application, not one caller of it.
- **`sep` from the manifold is stale by the time the position pass runs.** `integratePositions`
  and `solveJointPositions` both run between `prepareContacts` and `solveContactPositions`. A
  position pass that corrects `cp.sep` directly is correcting last sub-step's overlap and will
  over-correct by `v*h` every step. The current separation has to be re-derived; `contacts.ts`
  does it from a prepare-time transform snapshot held in module scratch, which means
  **`prepareContacts` must be called before `solveContactPositions` in the same sub-step** or the
  pass silently uses the previous sub-step's reference frame.
- **Speculative contacts and restitution interact, and the obvious fix is wrong.** Gating
  restitution on `sep <= 0` (so restitution only ever fires on a real touch) looks like the clean
  way to stop the early bounce. It destroys bouncing completely: the speculative solve on the
  *previous* sub-step has already removed the whole approach speed to stop the body at the
  surface, so by the time `sep <= 0` the relative velocity is `g*h = 0.16 m/s`, under
  `restitutionThreshold`, and restitution never fires. Measured: a restitution-1 ball drops from
  3 m, reaches 0.844 m on its first bounce and is at rest thereafter. The contract's branch order
  is right; I only tried the alternative because it was the obvious cure for the energy gain.
- **A restitution-1 bouncing ball gains energy in this engine and no contact solver can fix it.**
  `v*g*h` per bounce, 2.04x over 20 bounces, because gravity is integrated before the restitution
  reference velocity is captured. Any oracle asserting "energy does not grow" over bounces will
  fail; assert against the closed-form recurrence in
  `test/core/solver/restitution.test.ts` instead, which is a *two-sided* bound and therefore
  stronger than an upper bound alone — it fails for a solver that stops bouncing as well as for
  one that gains.
- **A symmetric stack hides index-vs-uid keying.** A uid-keyed and an index-keyed warm-start
  cache behave identically on a symmetric stack even after a body is removed, because the shifted
  index pairs collide with other real pairs that carry near-identical impulses. The test that
  actually distinguishes them asserts the *exported entry contents* against `s.uid[...]` in a
  world where index and uid have been made to disagree (create a throwaway body, remove it). My
  first version of that test — "the cache is unchanged and the box does not drop" — passed under
  the index-keyed mutant.
- **The two points of a flat manifold do not get bit-equal impulses**, and should not be expected
  to: point 0 is solved before point 1 in every sweep. Measured difference on a perfectly
  symmetric resting box: 1.3e-9 relative. Assert `toBeCloseTo`, never `toBe`.
- **The brief's roll-vs-slide pair is two different shapes.** "A disc on a slope below the
  friction angle stays put" is false physics: a rigid disc rolls on a slope at *any* angle — the
  stays-put-below-`atan(mu)` result is a *block* result, and the disc's condition is
  `tan θ <= 3 mu` for rolling *without slipping*. `test/core/solver/friction.test.ts` tests the
  block for stick/slide at `atan(mu)` and the disc for roll/slip at `3 mu`, which is what SPEC §4
  ("a circle on a slope above the friction angle must roll, not slide") actually asks for.

**Factory feedback**:
- **An acceptance criterion with a number in it should name the pipeline fact that bounds the
  number.** "A restitution-1 ball bouncing does not gain energy over 20 bounces" is unachievable
  under ADR-003 (semi-implicit Euler at a fixed `h`) combined with `world.md`'s step order
  (gravity at 2, contact prepare at 8) — the gain is `v*g*h` per bounce and is entirely outside
  this module. Most of my investigation time went on establishing that, including implementing
  and measuring the wrong fix, because the brief presents the number as a solver property. Two
  cheap factory changes would have removed the whole detour: have the *contract* state the known
  integrator-level energy gain for restitution next to the restitution convention it specifies,
  and have briefs phrase energy criteria as "bounded by the integrator's own prediction, which
  the test must compute" rather than as "does not gain". The same applies to the stack criterion,
  which my brief *did* handle correctly by telling me to report and not tune — that instruction
  was the single most useful sentence in the brief, and it is missing from the restitution line
  two paragraphs below it.
