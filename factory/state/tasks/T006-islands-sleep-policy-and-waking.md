---
id: T006
title: Islands, sleep policy and waking
stage: core-unit
owner: physics-dev
status: ready
attempt: 1
base: 34c2b7cb097cbfcc57983368af6b1d89315ddca0
budget: 3
allowed:
  - src/core/islands/**
  - test/core/islands/**
forbidden: []
depends_on:
  - T002
contracts:
  - factory/contracts/islands.md
---

## Brief

Implement `factory/contracts/islands.md`: connectivity islands, the sleep policy, and waking.
Read `factory/decisions/ADR-006-sleep-policy.md` and `ADR-007-islands.md`.

### Why this is not optional

`factory/decisions/ADR-001-stack-and-scope.md` declines §4's offer to omit sleeping. Two §4 MUST
items depend on this module: "resting bodies come to rest and stay at rest", and — via
performance — `08-stress-300` holding 60 fps. Islands are also a committed §4 SHOULD for solver
stability.

### Specifics

- **Island membership must be deterministic and named**, per `ADR-004`. Union-find or BFS is your
  choice, but the island *numbering* and the *order of bodies within an island* must be a
  function of body index order alone, never of traversal incidentals like a `Set` iteration or a
  hash bucket. The solver iterates islands and Gauss-Seidel order is the result, so this is a
  determinism requirement, not tidiness.
- **Sleep must consider both linear and angular velocity.** A threshold on linear velocity alone
  lets a spinning body fall asleep, which looks like a physics bug and is a policy bug.
- **Sleep is per island, not per body.** A stack where individual boxes sleep independently
  oscillates: one wakes, shoves its neighbour, which wakes and shoves back. The whole island
  sleeps together or not at all.
- A static body is never *reported* `asleep: true` even if a flag is set
  (`factory/state/TRAPS.md`), and statics do not join islands as members — they are boundaries,
  so two stacks touching the same ground must **not** become one island.
- Waking: a new contact, an applied impulse, a joint to an awake body, a destroyed neighbour, or
  a field acting on the body. Enumerate every wake source you implement in your handoff; a missed
  one shows up as "the stack ignores me when I throw something at it".
- `sleepTimer` and `BodyFlag.Asleep` are stored in the body store; this module is the only thing
  that decides them.

### Tests

- A ten-box stack: every body in one island, and that island asleep within a stated number of
  steps. If the stack has not settled yet because the solver is untuned, assert the *island
  structure* and leave the sleep timing test skipped-with-a-reason rather than loosening it —
  then say so in your handoff so I can route the settling to `solver-surgeon`.
- Two separate stacks on shared static ground are two islands, not one.
- A spinning body with near-zero linear velocity does **not** sleep.
- Each wake source you implement has a test.
- Island numbering is identical across two runs of the same seeded scene, and unchanged by the
  order `addBody` was called in for a logically identical world.

## Acceptance

- [ ] `node factory/gates/gate.mjs core-unit --task T006` exits 0
- [ ] Every export in the contract exists with its exact signature
- [ ] Island membership and numbering are a function of body index order only — tested across two
      runs and across a differently-ordered construction of the same world
- [ ] Sleep requires both linear and angular velocity below threshold — tested with a spinner
- [ ] Sleep is per island; two stacks on shared ground are two islands — tested
- [ ] Every wake source is enumerated in the handoff and each has a test

## Handoff — physics-dev — 2026-12-04T00:00:43Z

**Result**: DONE (one test deliberately skipped — see *What is not done*)

**Gates**: `GATE_RESULT FAIL :: boundaries:FAIL constraints:PASS unit:PASS`

The `boundaries` FAIL is **not mine**: it lists 12 files outside my globs, every one of them
`src/core/broadphase/**`, `src/core/collide/**`, `src/core/joints/**`, `test/core/broadphase/**`
or `factory/state/TRAPS.md` — the three parallel specialists' in-flight work plus the
orchestrator's trap edits, in the shared worktree. The gate diffs the whole tree against
`base: 34c2b7c`, so with four concurrent agents in one checkout it can never be green for any of
us. Everything I created is inside `src/core/islands/**` + `test/core/islands/**`:
`git status --porcelain | grep islands` → `?? src/core/islands/`, `?? test/core/islands/`, and
nothing else. `unit` (typecheck + the whole 15-file, 161-test suite) and `constraints` are green.

**Files touched**
- `src/core/islands/build.ts`
- `src/core/islands/sleep.ts`
- `src/core/islands/tuning.ts`
- `test/core/islands/build.test.ts` (21 tests)
- `test/core/islands/sleep.test.ts` (25 tests, 1 skipped)

**What I did**
- `buildIslands` is union-find with path compression and **union-by-lower-index**, so a set's
  root *is* its lowest member body index. Numbering then falls out of a single ascending scan:
  the first time the scan meets a root is the first time it meets that island, which is exactly
  the contract's "ascending lowest member body index" without a sort or a secondary key.
- Members, contacts and joints come out ascending within an island for free, because every fill
  pass walks its source in ascending index order. Counting uses the `*Count` arrays as write
  cursors (count → prefix-sum into `*Start` → re-zero → fill, which leaves the true counts
  behind), so a rebuild allocates nothing once the arrays are big enough. `grow()` doubles
  without copying, which is sound because every live slot is rewritten before it is read.
- Statics are boundaries: never unioned, `islandOf === -1`, in no `bodies` list. Ten boxes on one
  ground plane are ten islands; two stacks on shared ground are two islands (both tested).
- A contact or joint with one static end is listed under the dynamic end's island; one with two
  static ends, two out-of-range ends or a `-1` world anchor on both sides is dropped.
- `updateSleep` is three phases per island: timers (`+= h` / `= 0`), then wake-if-mixed, then the
  all-or-nothing sleep. Sleeping sets `BodyFlag.Asleep` and `vx = vy = w = 0` exactly, so a
  sleeper is bit-stable — tested over 600 steps of gravity + integration with `toEqual` on the
  raw doubles.
- `sleepCandidate` is speed-magnitude *and* `|w|`, both strict `<`, plus `NeverSleep` and static
  exclusions. Mutation-tested: dropping the angular term reddens 3 tests, making sleep per-body
  instead of per-island reddens the stack test, flipping union-by-lower-index to
  union-by-higher reddens 5 build tests. None of these tests pass vacuously.

**What is not done**
- `test/core/islands/sleep.test.ts` has one `it.skip`: *"settles a released ten-box stack and
  sleeps it within 2 s (needs the solver)"*. Per the brief I asserted the island **structure**
  (ten boxes, one island, ascending members) and the sleep **decision** (all ten sleep in the
  same sub-step, with velocities supplied directly) and left the settling test skipped with the
  reason in a comment rather than loosening a tolerance. Nothing resolves a contact yet —
  `solver.md` is the next slice — so ten boxes released under gravity interpenetrate and fall
  through the ground. **Route the settling assertion to `solver-surgeon`**: the test body and the
  reason are in place to be un-skipped.
- No `diagnostics()` hook for island counts (ADR-007 "Consequences" suggests one). That belongs
  to `world.md`; `IslandSet.count` is all it needs.

**Numbers**
- `SLEEP` unchanged from the contract: `linearTolerance 0.05`, `angularTolerance 0.05`,
  `timeToSleep 0.5`. `solver-surgeon` owns `tuning.ts`; nothing else hardcodes a tolerance.
- **An island sleeps on sub-step 31 at `h = 1/60`, not 30.** Thirty additions of `1/60` come to
  `0.49999999999999994`, which fails `>= 0.5`. `Math.ceil(timeToSleep / h)` says 30 and is
  wrong. The test derives the count by the same repeated addition the implementation does.
- Rebuild cost at 300 bodies: one `parent` init pass + one pass per edge + four passes over
  bodies/contacts/joints. Zero allocations at steady state (module-level `parent` scratch,
  reinitialised over `[0, count)` every call, never read across calls).

**Requests**
- **To the orchestrator — brief/contract conflict, resolved in favour of the contract.** The
  brief's wake list ends "or **a field acting on the body**". `islands.md` and ADR-006 say the
  opposite, explicitly and with a reason: "Fields must not wake sleepers — a world-sized drag
  field would otherwise keep all 300 bodies awake forever and `08-stress-300` would never hold
  60 fps." I implemented the contract (there is a test asserting a force written into the
  accumulator every step does *not* wake a sleeper) and did not implement the brief's version.
  If the brief is right, the contract and the ADR both need changing first.
- **To `world.md`'s implementer — the wake sources this module cannot see.** `wakeBody(s, i)` is
  the whole API and it is a no-op for `i < 0` so a `-1` world anchor needs no guard. The pipeline
  must call it on: a new broadphase pair with an awake body; removal of a body a sleeper was
  touching (after `removeBodyAt`, by re-looking-up the survivor's index — see Traps); every §2
  mutation aimed at a body — `applyImpulse` from a rule, `setMaterial`, an inspector edit, the
  mouse drag joint. The "contact or joint whose other end is awake" source is already handled
  here (mixed-island wake inside `updateSleep`), so the pipeline cannot forget that one.
- **To `broadphase`/`collide`** — none, but see the sensor note in Traps: I expect the contact
  array handed to `buildIslands` to contain non-sensor contacts only.

**Traps**
- **An island sleeps on step 31 at `h = 1/60`, not 30.** Any oracle or scene test that computes
  the expected step count as `Math.ceil(timeToSleep / h)` will be off by one, and the symptom is
  "sleep is one frame late" rather than anything that looks like a float problem.
- **`buildIslands` drops a contact whose either endpoint is a sensor body** — no union, and the
  contact is not listed under any island. `islands.md` defines an island over *non-sensor*
  contacts, and a sensor merging two stacks that never push on each other would be a sleep bug;
  this is belt-and-braces to the pipeline's own sensor filter. Joints are **not** filtered this
  way: a joint to a sensor body is a real constraint and does union. If the oracle feeds sensor
  contacts and expects them listed, that is the disagreement to look at first.
- **`updateSleep` wakes an island that holds both awake and asleep members.** That is how the
  contract's "a contact or joint whose other end is awake" wake source is actually enforced —
  those edges *are* the island's edges — and it is why throwing a box at a sleeping stack works
  even if the pipeline forgets to wake on the new broadphase pair. It only ever clears the flag,
  so it cannot cause spurious sleeping. The contract's "sleep or do nothing" wording does not
  mention this phase; if an oracle asserts a mixed island stays mixed, the oracle is asserting a
  bug.
- **Nothing may cache `islandOf` or an island id across a `removeBodyAt` or a sub-step boundary**
  (ADR-007). `IslandSet` is rebuilt from scratch and island ids are renumbered whenever body
  indices shift. The "destroyed neighbour" test shows the required shape: re-find the survivor
  with `indexOf(s, id)`, then `wakeBody`.
- **`sleepTimer` is unbounded on purpose.** It keeps accumulating `h` while a body is a candidate,
  including while it is asleep, because the contract says `sleepTimer += h` literally. I
  considered clamping it at `timeToSleep` and rejected it: a clamp would break any test that
  asserts the contract's accumulation rule over more than 30 steps, and the unbounded value is
  still exact and still round-trips.
- **`updateSleep` never touches a static body**, including its `sleepTimer`, because it only
  iterates island members and statics are not members. Do not "fix" that by iterating the store.

**Factory feedback**
- The `boundaries` gate cannot be green for any of four specialists sharing one worktree: it
  diffs the entire tree against the task's `base`, so each of us is reported as violating the
  boundary with the other three's files. The `ORCHESTRATOR_ONLY` exclusion list shows the problem
  was already hit once from the other direction. The fix is to intersect the diff with the union
  of *all in-flight tasks'* `allowed:` globs and fail only on files no live task owns — or to give
  each specialist a git worktree. As it stands the gate's own output trains agents to read a red
  `GATE_RESULT` as noise, which is the opposite of what it is for.

## Orchestrator note — T006 — brief/contract conflict resolved in the contract's favour

You were right and my brief was wrong. `ADR-006` line 26 is explicit: *"Fields and gravity never
wake anything. A world-sized drag field would otherwise keep all 300 bodies awake forever, which
is the exact failure sleeping exists to prevent."* I wrote "a field acting on the body" into the
wake list from general intuition without re-reading the ADR I had commissioned. The contract
stands; no code change; nothing for you to redo.

The skipped settling test is accepted exactly as briefed — asserting structure and leaving the
settling un-asserted is the correct call, and it is now routed to `solver-surgeon` with your test
body in place to un-skip. The `h = 1/60` sleep-on-step-31 finding is promoted to
`factory/state/TRAPS.md`: thirty additions of `1/60` sum to `0.49999999999999994`, so any oracle
computing `Math.ceil(timeToSleep / h)` is off by one and the symptom looks like a frame-timing
bug rather than a float one.
