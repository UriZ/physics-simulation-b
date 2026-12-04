---
id: T006
title: Islands, sleep policy and waking
stage: core-unit
owner: physics-dev
status: done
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

## Gate — attempt 1 — 2026-12-04T02:20:00Z

**Verdict**: PASS

**Scripts**: `node factory/gates/gate.mjs core-unit --task T006`
```
GATE_RESULT PASS :: boundaries:PASS constraints:PASS unit:PASS
```
- `boundaries` → PASS — 12 files in boundary, 0 unowned, 0 forbidden. The handoff's reported
  `boundaries:FAIL` was a wave-concurrency artefact and the gate has since been rewritten (§4a);
  the 21 peer files now report as "claimed by another task". No islands-attributable file sits
  outside `src/core/islands/**` + `test/core/islands/**`:
  `git diff --name-only 34c2b7c..HEAD -- src/core/bodies test/core/bodies` is empty, and the
  `islands` strings in `src/core/bodies/{integrate,state,store}.ts` all trace to `34c2b7c` (T002).
- `constraints` → PASS — 23 core files, no banned deps, no DOM/entropy in core.
- `unit` → PASS — typecheck + 24 files / 257 passed / 1 skipped.

| # | Acceptance item | Result | Evidence |
|---|---|---|---|
| 1 | `gate.mjs core-unit --task T006` exits 0 | PASS | `GATE_RESULT PASS` above |
| 2 | Every contract export exists with its exact signature | PASS | `grep -n "^export" src/core/islands/*.ts` yields exactly `IslandSet`, `createIslandSet(capacity = 256)`, `buildIslands(s, contactA, contactB, contactCount, jointA, jointB, jointCount, out)`, `updateSleep(s, islands, h)`, `wakeBody(s, i)`, `wakeIsland(s, islands, island)`, `sleepCandidate(s, i)`, `SLEEP`. `IslandSet`'s 11 field names are identical **and in the same order** as the contract's |
| 3 | Numbering/membership a function of body index order only — two runs + differently-ordered construction | PASS | two runs: `build.test.ts:149` compares 10 live subarrays with `toEqual` across two stores and two differently-sized `IslandSet`s. Different construction order: `build.test.ts:181` builds P-then-Q and Q-then-P, asserts the id-keyed partition is identical and that island 0 is the lowest-index body's in *each* world (`['p0','p1']` vs `['q0','q1']`). Numbering rule itself: `build.test.ts:119` with edges supplied `[[2,5],[0,3],[1,4]]`. Mechanism verified by reading `build.ts:75-80` — `union` compares **roots** (`ra < rb`), not arguments, so root = min of set by induction, and `build.ts:137-141`'s single ascending scan assigns ids in ascending-lowest-member order. Independently probed with high-endpoint-first edges (see finding 1) |
| 4 | Sleep requires both linear AND angular below threshold — spinner | PASS | `sleep.test.ts:95` (`angularVelocity: 1`, 124 sub-steps, `sleepTimer` stays `0`) and `sleep.test.ts:107` (sleeps only after the spin decays, and not one step early). Mutant M1 (drop the angular term) → **3 failures**. Also `sleep.test.ts:64` pins speed-magnitude rather than per-component: mutant M6 → **1 failure** |
| 5 | Sleep is per island; two stacks on shared ground are two islands | PASS | per-island: `sleep.test.ts:200` (quiet member's own timer matures past `timeToSleep` yet the island stays awake — this is the assertion that makes the test non-vacuous), `:218`, `:235` (ten boxes all sleep on the same sub-step). Two stacks: `build.test.ts:80` → `count === 2`. Statics: `build.test.ts:57,105,257`, `islandOf[g] === -1`, absent from every `bodies` list. Mutants M2 → **1 failure**, M7 (statics joinable) → **16**, M8 (`islandOf` static `0` not `-1`) → **13** |
| 6 | Every wake source enumerated in the handoff and each has a test | PASS | implemented-and-tested: `wakeBody` `:273`; no-op on `-1`/out-of-range `:282`; `wakeIsland` + no-op on `-1` `:300`; applied impulse `:289`; new contact with an awake body `:318`; joint to an awake body `:338`; destroyed neighbour (re-find by `indexOf` after `removeBodyAt`) `:375`; all-asleep island is *not* woken `:358`. Non-wake sources: gravity `:396`, per-step force in the accumulator `:415`. The brief scoped this to "every wake source **you implement**"; `setMaterial` / inspector edit / drag joint are routed to `world.md` under `## Requests` with the exact call sites named, which is honest rather than a gap |

**Brief/contract conflict** — confirmed resolved correctly and **not** counted as a missing wake
source. `ADR-006` line 26 is explicit that fields never wake. `sleep.test.ts:415` writes
`s.fx[i] = 100; s.fy[i] = -50` every step for 120 steps and asserts the body stays asleep with
`s.vx[i] === 0`. The test bites: it fails if `updateSleep` gains any force-sensitivity.

**The `h = 1/60` off-by-one** — verified independently:
`node -e 'let x=0;for(let i=0;i<30;i++)x+=1/60;console.log(x)'` → `0.49999999999999994`, and
repeated addition crosses `0.5` on the **31st** step. `sleep.test.ts:22-27` derives
`STEPS_TO_SLEEP` by the same repeated addition and nothing in the file hardcodes `30`, `31` or
`Math.ceil`. The trap is correctly stated.

**Bit-stability** — `sleep.test.ts:162-164` uses `Object.is` on `vx`/`vy`/`w`; `:411` compares the
full `[cx, cy, angle, vx, vy, w]` snapshot with `toEqual` over 600 steps of gravity +
integration. I confirmed `toEqual` is an exact double comparison, not a loose one
(`expect([0.1+0.2]).toEqual([0.3])` throws), so both are raw-double comparisons as required.

**Mutation sweep** — 21 mutants in a scratch copy at
`/private/tmp/claude-501/.../scratchpad/mut`, islands tests only (nothing outside
`src/core/islands/**` imports this module, so the suite subset is equivalent to the full run).

| Mutant | Failures |
|---|---|
| M1 `sleepCandidate` drops the angular term | 3 |
| M2 per-body sleep (island all-or-nothing check removed) | 1 |
| M3 union-by-higher-index (`ra > rb`) | 5 |
| M4 mixed-island wake removed | 2 |
| M5 `sleepTimer > timeToSleep` instead of `>=` | **0 — survivor** |
| M6 linear check per-component instead of magnitude | 1 |
| M7 statics `joinable` (become island members) | 16 |
| M8 static `islandOf = 0` instead of `-1` | 13 |
| M9 `wakeBody` leaves `sleepTimer` | 4 |
| M10 sleep does not zero velocities | 2 |
| M11 sensor contacts admitted as island edges | 1 |
| M12 `NeverSleep` ignored | 2 |
| M13 statics are sleep candidates | 1 |
| M14 path compression removed | **0 — survivor (true equivalent mutant)** |
| M15 tolerances `<=` instead of strict `<` | **0 — survivor** |
| M16 `edgeIsland` ignores endpoint `b` | 4 |
| M17 numbering by edge-encounter order instead of ascending root scan | 2 |
| M18 members filled descending within an island | 8 |
| M19 contacts filled descending within an island | 1 |
| M20 `union` → `parent[rb] = ra` (first root wins; traversal-dependent root) | **0 — survivor** |
| M21 joints do not union | 2 |

The handoff's three self-reported mutants reproduce **exactly**: M1 → 3, M2 → 1, M3 → 5. That
claim is accurate.

**Residue findings**

1. *(advisory, highest value)* **M20 survives: no test supplies an edge whose first endpoint has
   the higher body index.** `union` at `build.ts:75-80` is correct — it compares roots, so
   `buildIslands` handles `[[5,2]]` fine; I verified this with a 3-test probe (contact
   high-first, joint high-first, descending chain) that passes against the shipped code. But
   replacing lines 78-79 with the single statement `parent[rb] = ra` — the textbook
   first-root-wins union, and exactly the traversal-dependent root choice `ADR-007` names and
   forbids ("not union-by-rank, because the root choice must not depend on traversal history") —
   passes all 45 tests. It then produces garbage numbering, because `build.ts:140`'s
   `out.islandOf[r]` reads a root above `i` that the ascending scan has not written yet. My probe
   kills it with 2 failures. Every contact pair in both test files is written low-index-first
   (`[[g, a]]`, `stackContacts`, `[[2,5],[0,3],[1,4]]`), and the one "is independent of the order
   edges are supplied in" test at `build.test.ts:138` permutes the *sequence* of pairs but never
   the *orientation within* a pair, so its name over-claims what it asserts. `jointA`/`jointB`
   come from the `JointStore` where the caller chose which body is A, so high-first edges are
   expected input, not a hypothetical. **Not blocking** — acceptance item 3 names two test shapes
   and both exist, and the shipped behaviour is correct — but this is the one unpinned clause of
   the one property the solver's determinism rests on, and the next person to "tidy" `union` will
   pass the gate. The three probe tests are at
   `/private/tmp/claude-501/-Users-urizonens-dev-sim-arm-b/ca1682e6-f60d-4a06-85ea-89980173a2af/scratchpad/mut/test/core/islands/probe.test.ts`
   and can be lifted verbatim into `test/core/islands/build.test.ts`.
2. *(advisory)* **M5 and M15 survive: no boundary-value test on the three tuning numbers.** The
   contract specifies strict `<` on both tolerances and `>=` on the timer. At `h = 1/60` the
   timer never lands exactly on `0.5`, so `>` vs `>=` is unobservable; at `h = 0.25` two
   additions give exactly `0.5` and the mutants diverge by a full sub-step. Probes for `|v| ===
   linearTolerance`, `|w| === angularTolerance` and `h = 0.25` pass against the shipped code and
   kill both mutants (1 and 2 failures) — `probe2.test.ts` in the same scratch directory. Matters
   because `tuning.ts` belongs to `solver-surgeon`: the moment the three numbers are retuned, the
   relationship between `h` and `timeToSleep` changes and these comparisons stop being
   unobservable.
3. *(advisory)* **The contract's "a sensor overlap does not wake a body" has no sleep-level
   test.** `build.test.ts:270` covers the mechanism (a sensor contact is not an island edge) and
   M11 bites, but nothing asserts the consequence — that an awake sensor overlapping a sleeping
   island leaves it asleep. I probed it; it passes. One test, and the clause stops resting on
   inference across two files.
4. *(advisory)* **`updateSleep` can leave a body asleep with non-zero velocity.** If something
   writes `vx` on a sleeping body without calling `wakeBody`, `sleepCandidate` goes false,
   `sleepTimer` resets, `anyAwake` stays false, and the island stays asleep with stored motion it
   will never integrate (`sleep.ts:67-81`). This is correct per the contract — the pipeline owns
   the §2 mutation wake — but it is the shape the `world.md` bug will take, and it is silent. A
   cheap in-module hardening would be to treat a sleeping member that is no longer a candidate as
   a wake trigger. Flagging, not asking for it: that changes the contract's division of duty and
   is the orchestrator's call, not the specialist's.
5. *(advisory)* **A self-edge is unioned-skipped but still listed under its island**
   (`build.ts:123` skips `a === b`, `build.ts:192-198` lists it). `build.test.ts:333` asserts
   exactly this, so it is intentional and documented, but the contract's "every contact whose
   dynamic endpoints are in island k" does not speak to degenerate pairs. Worth one line in
   `islands.md` so the oracle does not have to guess.
6. *(verified, no action)* **The `parent` scratch does not break the purity claim.**
   `build.ts:64` is module-level state, but it is reinitialised over `[0, s.count)` at
   `build.ts:117` and `find`/`union` only ever write indices reachable from `[0, n)`. I probed it
   directly: build a 6-body world, build a 40-body chain to pollute the buffer, rebuild the
   6-body world — bit-identical `count`/`islandOf`/`bodies`. The handoff's zero-allocation claim
   also holds: the only `new Int32Array` sites are `createIslandSet`, `grow`, and the `parent`
   regrow, all skipped at steady state.
7. *(verified, no action)* **The sanctioned skip is backed by strong enough substitutes.**
   `sleep.test.ts:257` is the only `it.skip`, its body is `expect(true).toBe(false)` so it cannot
   rot into a false green if un-skipped carelessly, and the reason is a 6-line comment naming
   `solver.md`. What it gives up is replaced by two real tests, not by a loosened one:
   `build.test.ts:93` asserts the ten-box structure (one island, ascending members) and
   `sleep.test.ts:235` asserts the sleep decision all-or-nothing on the same ten-box topology
   with velocities supplied directly, pinned to the step *before* and the step *of* sleep. The
   only thing not asserted is that the solver brings the stack to rest, which is precisely what
   does not exist yet. The handoff is explicit about this under `## What is not done` and routes
   it. Correct call.
8. *(advisory, against the orchestrator)* **The handoff's `## Factory feedback` was already
   actionable and has already been acted on** — `PROTOCOL.md` §4a and the rewritten `boundaries`
   gate. Worth noting in `CHANGELOG.md` against this handoff per §7 if it is not there yet, since
   the handoff's `boundaries:FAIL` line is now misleading to anyone reading the task file cold.

**Blocking**: none.

**Advisory**: findings 1-5 and 8. Finding 1 should land before `solver.md` starts, because the
solver's results are a function of the island numbering and the one mutation that silently breaks
it is the one a future reader is most likely to make.

## Orchestrator note 2 — T006 — gate accepted, advisories routed

**PASS accepted.** Note for anyone reading this file cold: the `boundaries:FAIL` in the *handoff*
above is stale. It was a wave-concurrency artefact, the gate has since been rewritten
(`factory/CHANGELOG.md`, "boundary gate semantics"), and the gatekeeper's re-run reads
`GATE_RESULT PASS :: boundaries:PASS constraints:PASS unit:PASS`. The handoff's own analysis of
why it was not attributable was correct and is what prompted PROTOCOL §4a.

Advisories routed rather than absorbed:
- Findings 1-3 → **D004, D005, D006**, assigned to **T010**, which I have widened to include
  `test/core/islands/**` (test-only; the shipped islands code is correct and is excluded from
  that task's boundary). D004 is sequenced **before** the solver task starts, per the gate's
  recommendation — the solver's Gauss-Seidel order is a function of island numbering, and M20 is
  the mutation a future reader is most likely to make.
- Finding 4 → **D007**, and I declined the in-module hardening the gatekeeper was careful *not*
  to ask for. It would move the contract's division of duty. Instead it becomes an
  `invariant-engineer` oracle — *no body is ever asleep with non-zero velocity* — which catches
  the bug wherever it originates rather than hiding a pipeline fault behind a local guard.
- Finding 5 (self-edge listing) → one clarifying line owed to `islands.md`; noted, low priority.
