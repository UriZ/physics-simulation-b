# Factory changelog

Revisions to the factory itself, during the build. Each entry names the handoff or gate run that
prompted it. A factory that ends a project identical to how it started was not tested.

<!-- newest first -->

---
## 2026-12-04 — `contracts` gate: line-count check + phantom-glob fix
**Prompted by**: `core-architect` factory feedback on T001.

Two real holes, both found by the first agent to use the gate:

1. The brief states a sizing rule as a number ("~120 lines") and the gate did not check it, so the
   architect trimmed `world.md` from 163 lines by hand with no mechanical signal. Now: advisory
   over 120, **fail** over 160. A rule stated in a brief but not checked by a gate is a rule the
   next agent will quietly ignore.
2. Ownership globs were extracted from *any* backticked token containing `/` in the Ownership
   section, so a path mentioned in prose there became a phantom glob and could trigger a false
   overlap failure. Now restricted to list items only.

Both are the same underlying mistake on my part: I wrote the gate from what I expected the
document to look like rather than from what the format actually permits.

## 2026-12-04 — `scenes` gate driver injects a real clock
**Prompted by**: the same handoff's `stepTimeMs` request (ADR-012).

The gate printed `stepTimeMs` from a core that is forbidden to read a clock, so it would have
reported `0.000` for every scene and looked like a broken measurement rather than an absent one.
The driver now injects `performance.now` from outside `src/core/`, which is where §1.3 says the
boundary is.

## 2026-12-04 — Sequencing constraint found while planning (no code change)
The `invariant-engineer` was designed to start *before* the implementation, which is the point of
the role. In practice it cannot start before the §2 surface exists, because oracle files importing
a non-existent `src/core/index.ts` make `npm test` fail to collect, which turns the shared `build`
gate red for every concurrently running task. Recorded here rather than silently reordered: the
oracle starts after slice 1 and runs in parallel from there, so the role keeps its "written beside,
not after" property for nine of the ten contracts but not for the first two.

## 2026-12-04 — new `core-unit` stage and `unit` gate
**Prompted by**: creating T002, the first implementation task.

`core-impl` runs `api` and `build`. Neither can pass for slice 1: `api` needs
`src/core/index.ts`, which `world.md` owns and which is the *last* module implemented, and
`build` runs `vite build`, which bundles through `index.html` and so needs `src/app/main.ts`
from `ui-dev`. Sending the first physics-dev at a stage whose gates are structurally red would
have taught it that red gates are normal — the exact habit `PREAMBLE.md` rule 5 is trying to
prevent.

Added `core-unit` = `boundaries + constraints + unit`, where `unit` is typecheck plus vitest
without the vite bundle. Modules graduate to `core-impl` once the public surface exists.

This is a flaw in my original stage design, not a discovery about the work: I wrote the stage
table assuming every task would be a whole vertical feature, when the dependency DAG the
architect produced is necessarily built bottom-up.

## 2026-12-04 — three gate fixes + one contract amendment, all from T002's handoff
**Prompted by**: `physics-dev` handoff on T002, which came back PARTIAL with a red gate it was
*instructed* to cause. That is the most useful kind of failure a factory can produce.

1. **`constraints` demanded `src/core/index.ts` at every stage.** The brief told the implementer
   not to create it (world.md owns it, and world.md is the DAG sink). So the only honest outcome
   available was a red gate on an instruction it had been given. My `core-unit` fix a few hours
   earlier had addressed the same structural problem and simply missed this check. Now
   stage-conditional.
2. **The §1.5 gravity check passed on a comment.** It grepped raw source, so the §2 doc comment
   `default { x: 0, y: -9.81 }` in `types.ts` satisfied a *behavioural* constraint. A check a
   comment can pass is not checking anything. Now scans `strip(src)`, and is deferred until the
   surface exists rather than satisfied by prose.
3. **`boundaries` attributed my own edits to the agent.** It diffed the working tree against
   `HEAD`, so the gate fixes I made *while* T002 ran showed up as T002 violating its boundary —
   a false positive that would have cost a real agent an attempt. Fixed two ways: `newtask.mjs`
   now records a `base:` commit per task (the "base B" idea from the FSM factory, which I had
   skipped as over-engineering and was wrong to), and a narrow `ORCHESTRATOR_ONLY` list excludes
   infrastructure no specialist can ever be granted. Deliberately narrow: `README.md`,
   `index.html` and `STATUS.md` are *not* excluded, because `ui-dev` and `spec-auditor` own them
   and must declare them.

**Contract amendment (not a gate):** `foundation.md` owned `src/core/types.ts` and listed §2's
types there, including `World` — whose `serialize(): Scene` needs `Scene`, owned by `world.md`,
the last contract implemented. The file therefore could not compile until the end, and the
slice-1 implementer correctly refused to invent a duplicate `Scene`. Ownership of `types.ts`
moved to `world.md`, which appends `Scene`/`SceneState`/`World` to the file T002 created. Both
contracts carry the amendment and the reason.

The architect's suggested gate check for this — flag a contract whose `## Exports` references a
type owned by a contract later in the DAG — is right in principle but needs a TypeScript-aware
parse of a prose Exports block to work, and would have produced false positives on every
contract that mentions a neighbour's type in a comment. Not implemented; recorded as a known
gap. The cheaper mitigation already applied: the DAG sink now owns the whole §2 type block, so
the situation cannot recur for this project.

## 2026-12-04 — `factory/state/TRAPS.md` added to shared state
**Prompted by**: about to brief four parallel implementers with the same eight copy-pasted
warnings from T001's and T002's `## Traps` sections.

A handoff's traps were read by me and then died in a task file no other agent opens. The protocol
said shared truth lives in contracts, ADRs and defects — traps fit none of those: they are not
interface decisions, not rationale, and not defects, they are "this specific thing will mislead
you". So they had nowhere to live except my prompts, and a prompt is not a state store: it is
invisible to the next agent, it cannot be updated, and PROTOCOL §1 explicitly says an agent must
not depend on the prompt that invoked it.

`TRAPS.md` is now the fourth shared-truth location, `PREAMBLE.md` gained a hard rule requiring
every specialist to read it, and `## Traps` in a handoff is now the documented mechanism for
growing it. This is the clearest case so far of the factory-feedback loop finding a structural
gap rather than a bug.

## 2026-12-04 — boundary gate semantics rewritten; wave-boundary gating; a third verdict
**Prompted by**: `gatekeeper` verdict on T002, plus my own mistake running it concurrently with
wave 2.

The gatekeeper refused to pass T002 on a red `boundaries` script, correctly proved with
`git log <base>..HEAD --` that all three offending files were *my* commits (a contract amendment
and a TRAPS.md promotion), and then had to invent a verdict — "CONDITIONAL PASS" — because
PROTOCOL offered no legal way to say "this work is sound and the gate is wrong". It was right and
the protocol was wrong. Three changes:

**1. `boundaries` was unsound, not just incomplete.** I designed it as `changed ⊆ allowed`, copied
from the FSM factory's `DIFF_GATE`. But that factory runs each worker in an isolated git worktree,
so its diff *does* have an author. Mine does not — I rejected worktree isolation in `DESIGN.md` as
"most of the collision safety for none of the merge cost" — so with four specialists writing at
once, every task's report contained every other task's files. I took the gate and left behind the
mechanism that made it sound. Now scoped to what a diff can prove without attribution: *nothing
touches a file no task owns*, with peers' files reported separately as "claimed by another task".
Collision safety now rests where it actually belongs — the `contracts` gate guaranteeing disjoint
ownership before anyone starts.

This is the clearest instance in this build of copying a mechanism without its precondition. The
`DESIGN.md` claim that boundary globs get "most of the collision safety" of worktrees was wrong
in a way I could have reasoned out and did not.

**2. Gates are not concurrency-safe against a shared build.** `unit` and `build` have the same
problem one level deeper and no equivalent fix: you cannot typecheck "only T002's files" when the
project is one TypeScript program. After the boundary fix, T002's `unit` went red on wave 2's
half-written code. My error: I started wave 2 and the T002 gate in the same batch to save a
round-trip, and the saving cost me the gate's meaning. PROTOCOL §4a now requires the gatekeeper to
run at **wave boundaries**, not alongside implementers in the same build.

**3. `FAIL (not attributable)`** added as a third verdict — does not burn an attempt, routes to
the orchestrator rather than the specialist. The gatekeeper needed it and manufactured it; now it
is specified, with an explicit warning not to stretch it to failures it merely considers
unimportant.

## 2026-12-04 — `.claude/agents/**` added to `ORCHESTRATOR_ONLY`
**Prompted by**: T005 correctly reporting `.claude/agents/gatekeeper.md` as `UNOWNED — OUTSIDE
EVERY BOUNDARY`, with the proving `git log` command in its handoff.

The gate was right: I had edited a role definition (adding the `FAIL (not attributable)` verdict)
while T005 was running, and role definitions were in no task's boundary and no exclusion list.
Worth noting as the first time the rewritten boundary gate flagged a *genuinely* unowned file
rather than a false positive — the narrower semantics are doing what they should.

## 2026-12-04 — `TRAPS.md` gains a trust rule, after gates disproved two of its claims
**Prompted by**: the T004 gate (V8 sort stability) and the T005 gate (rigid-joint Baumgarte).

Both were claims I promoted verbatim from a handoff's `## Traps` into shared state without
reproducing them, and both were wrong:

- *"V8's sort is not stable for all inputs"* — untrue since V8 7.0 / Node 11. The decision to
  hand-write the sort is still right for other reasons, but a future agent who checked the fact
  could reasonably have dismissed the whole trap.
- *"A Baumgarte term on the rigid distance joint makes `04-pendulum`'s amplitude grow"* — the T005
  gate instrumented the bias term and showed it is exactly `0` for the pendulum (the position pass
  has already driven the error to 2e-16), so the term does nothing at all: five values of β give
  bit-identical period and amplitude. It then built the real Baumgarte-only alternative and found
  it decays *less*, not more.

The failure is mine and it is structural, not clerical: **promoting an unverified claim into
shared state launders it into authority.** A dubious trap in a task file is one agent's opinion;
the same sentence in `TRAPS.md` is something every later specialist is instructed to read first.
I built the mechanism for propagating knowledge and no mechanism for checking it.

`TRAPS.md` now carries a trust rule: it is authoritative about *what to do* and only as good as
its source about *why*; corrections are appended inline in bold naming who disproved what, never
edited away, because a reader who learned the wrong version needs to see it withdrawn; and an
uncorrected mechanism has not necessarily been verified.

I considered requiring reproduction before promotion and rejected it — it would make me the
bottleneck on every trap and most traps are cheap-to-follow advice whose mechanism does not matter.
Marking the epistemic status is the proportionate fix. Both wrong mechanisms were found by gates
reading the code, which is the layer that should be finding them.

## 2026-12-04 — `seals` gate, `commit.mjs`, and a protocol rule about committing
**Prompted by**: `dev-defects` (T010) reporting, unprompted and with proof, that commit `8c36f33`
contained a live mutation of shipped code.

**What happened.** D005 requires the fixer to verify a new boundary test actually kills mutant M5,
so T010 flipped `>=` to `>` in `src/core/islands/sleep.ts`, ran the test, and restored it. My
`git add -A` landed inside that window and committed the mutant. It is silent: at `h = 1/60` the
sleep timer never lands exactly on `0.5` (thirty additions of `1/60` give `0.49999999999999994`),
so `>` and `>=` are indistinguishable and all 257 tests pass. It would have become observable
only when `solver-surgeon` retuned `timeToSleep` — which is precisely what D005 was filed to warn
about. No gate could have caught it, because every gate asks "does the tree pass?" and it did.

**Three things were wrong, in increasing order of interest.**

1. *I used `git add -A` during a wave.* Now `factory/bin/commit.mjs`: explicit paths or `--task`,
   refuses `-A`, runs `seals` first and hard-blocks.
2. *PROTOCOL §4a said gates are not concurrency-safe against a shared tree and did not say the
   same of `git commit`.* I had not noticed that a commit is also a measurement of the tree — and
   the only one that persists. §4a now says so.
3. *The factory required an activity it had no way to make safe.* Mutation verification became a
   required deliverable (my own briefs demand it, and D004/D008/D011 exist because nobody did it),
   and the only place to perform it is the shared working tree. I mandated a practice whose
   failure mode I had not thought through. That is the real defect here, and it is mine.

**The fix for (3) is `factory/gates/seals.mjs`** — the only gate that compares against a recorded
baseline rather than against the spec. It asks the complementary question: *has a file a gatekeeper
already verified changed without being re-verified?* Verified in both directions before committing
it: PASS on a clean tree (with T010's authorised edit to a T002-sealed file correctly noted rather
than failed), FAIL naming the exact file and hash when the mutant is re-applied.

**I was wrong in `DESIGN.md`.** I rejected the FSM factory's evidence records — gate results bound
to a content digest — as cryptographic over-engineering for a team with no adversaries. The threat
model was never adversaries; it was concurrency. This is the second time that document's reasoning
has failed the same way: I evaluated a mechanism against the risk of malice and missed the risk of
accident. (The first was rejecting worktree isolation, which cost the soundness of the boundary
gate.) Both were judged on the wrong axis. I have kept the seals simple — plain sha256, no HMAC,
no chain — because *that* part of the original judgement still holds.

**Credit where it belongs**: no gate found this. A specialist noticed its own work had been
corrupted by mine, diagnosed the mechanism correctly including the exact commit timestamp window,
told me not to resolve it by reverting (which would have re-installed the mutant), declined to
commit the fix itself since the file was outside its boundary, and asked me to audit the rest of
the commit. That is the behaviour `PREAMBLE.md` rule 5 is trying to buy.

## 2026-12-04 — a residual gap in `seals`, named rather than papered over
**Noticed by**: me, while committing T011 with `dev-solver` still running.

`seals` protects files that a gatekeeper has already verified. It therefore cannot protect a
module during its **first** implementation window, because nothing is sealed yet. If `dev-solver`
had mutated `src/core/solver/**` in the working tree rather than in a scratch copy, a commit of
mine would have swept it in exactly as before and `seals` would have passed.

So the swept-mutant hole is *narrowed*, not closed. What actually covers the first-implementation
window is the instruction in every brief to mutate only in a scratch copy outside the repo — a
convention, not a mechanism. T011 followed it properly (an `rsync` copy with `node_modules`
symlinked, one mutation at a time by script, driver left behind for a gatekeeper to re-run) and
said so explicitly in its handoff, which is the behaviour to expect; but a convention is only as
good as the next agent's compliance.

The real fix is per-agent worktree isolation, which `DESIGN.md` rejected and which I have now been
wrong about twice. I am not switching to it mid-build — it would invalidate the eight existing
seals and the remaining tasks are mostly single-owner — but it goes in `STATUS.md` as a known
limitation of the factory rather than being quietly left out. If I were starting again, worktrees
would be in from the first commit.

Narrower practice adopted now: commit with `--task TNNN` scoping rather than broad path lists, so
an in-flight module is not swept even when `seals` would permit it.

## 2026-12-04 — `seal.mjs --all`: accepting a task means re-sealing every task it touched
**Prompted by**: the `seals` gate blocking my own commit, correctly.

T011 closed coverage defects belonging to six earlier tasks, so it legitimately edited files
sealed by T003, T004, T005, T006, T007 and T008. While T011 was open the gate authorised those
edits ("claimed by open task T011"); the moment I marked it `done` the authorisation vanished and
eight sealed files were suddenly "changed without a new attempt". The gate was right — the
*workflow* was incomplete.

This is a design gap in my seals model, not a bug: I thought of a seal as belonging to one task,
when in practice a verified file can be legitimately edited by a *later* task. Accepting work
therefore means re-sealing every task whose files it touched, which by hand is six commands I
would eventually forget — and a forgotten integrity check becomes a permanently red gate, which
becomes an ignored gate.

`seal.mjs --all` re-seals every `done` task in one command. Also fixed a variable shadowing in my
own edit (`const all` inside the function shadowed the `--all` flag), which is twice now that a
factory helper has needed a fix on first use. Worth saying plainly: the gates and tooling are
code, they are written under the same conditions as everything else, and they get the same class
of mistakes. The difference is that a broken gate fails loudly in my face, which is most of why
this approach works at all.

## 2026-12-04 — a reasoned exception to wave-boundary gating, recorded as such
**Context**: T012 finished and its author went idle, but three tasks (scenes, oracle, app) are
mid-flight.

PROTOCOL §4a says the gatekeeper runs at wave boundaries, not alongside implementers in the same
build. I am breaking that here deliberately, and the distinction between a reasoned exception and
a lapse is worth writing down — because last time I "saved a round trip" it cost me the gate's
meaning.

What made §4a necessary was that `unit` and `build` measure the whole tree, so a peer's
half-written file reddens a verdict about someone else's task. That mechanism is *specific to two
scripts*. T012's own paths are finished, committed and sealed; the three in-flight tasks touch
none of them. So I scoped the gate to `--only boundaries,seals,constraints,api` — dropping exactly
the two tree-wide scripts — and ran the full set myself when the tree was quiet, giving the
gatekeeper that result as citable evidence it did not produce.

The rule I would write if I were starting over: **a gate may run concurrently with work in
disjoint boundaries, provided its script set contains nothing tree-wide.** That is the real
invariant; "wave boundaries" was the coarse approximation I reached for after being burned, and it
over-serialises a dependency DAG whose sink unblocks three parallel tasks.

Not amending §4a to say so, because I have one data point and the coarse rule is the safe default
for anyone reading this factory later. Recorded here as the better rule with its evidence.

## 2026-12-04 — a snapshot is a measurement too: PROTOCOL §4a extended
**Prompted by**: T017's `## Traps`, reporting that its own mutation sweep produced three false
results.

I have been telling every specialist to "mutate only in a scratch copy outside the repo". That
protects the repo. It does **not** protect the scratch copy — because taking the copy is itself a
read of the shared working tree, and a peer may have a mutation window open at that instant. T017
tarred the tree while another agent had `serialize.ts` flipped to `touching: []`, and the poisoned
copy reported two mutants as *surviving* when both die.

This is the same error as the `git add -A` incident wearing different clothes, and I did not see
it coming even after fixing the first one. The lesson I should have drawn then was general —
*any* snapshot of a shared mutable tree during concurrent mutation is unsound — and instead I drew
the specific one about commits. §4a now states the general form and gives the check:
`git status --porcelain` before and after a copy, confirming every modified path is one you own.

**This is the strongest argument yet for per-agent worktree isolation, which `DESIGN.md` rejected
and which I have now been wrong about three times** — once on boundary-gate soundness, once on
seals, and now on scratch-copy integrity. All three failures have the same root: I reasoned about
a *shared mutable tree* as if the only hazard were two agents editing the same file, when the real
hazard is that every read of it is a measurement with no author. I am still not switching
mid-build — 14 tasks are sealed against the current layout — but this goes in `STATUS.md` as the
single thing I would change about the factory, with the evidence.

Mitigation shipped instead: the check above in §4a, and the trap in `TRAPS.md` where every
specialist reads it before starting.

## 2026-12-04 — two brief-authoring defects, both found by `ui-dev`
**Prompted by**: T015's `## Factory feedback`, which is the sharpest of the run.

**1. A brief cited a spec section as scope while its boundary excluded a MUST in that section.**
T015's brief said "`SPEC.md` §5 and §7 in full are your specification". §5 MUST includes the
`README.md`; its `allowed:` globs were `src/app/**`, `index.html`, `test/app/**`. So I asked a
specialist to satisfy a requirement it could not touch, and its own Acceptance list did not mention
the file either. The only reason that is not a silent gap in the deliverable is that §1.6 made the
agent go hunting for one and report it.

`PROTOCOL.md` now carries the rule: **a brief citing a spec section owns every MUST in it** —
widen the boundary, or name the exclusions and their owner. Both halves are the orchestrator's
job; a specialist cannot be expected to notice that its scope and its boundary disagree.

**2. "Do not write browser automation yourself" was too broad and nearly cost two shipped
defects.** I wrote that line into the `ui-dev` role definition to keep the committed browser suite
in one place. The effect was to discourage the only activity that could find the two most expensive
bugs in the task: a canvas silently stuck at its intrinsic 300x150 (invisible, because the camera,
the hook, the pointer mapping and every round-trip test were all perfectly consistent *with each
other* at that size — and the performance numbers looked wonderful because the canvas was tiny),
and a zoom-dependent pick slop that selected the body *above* the click while the hook reported the
correct pixel. Neither is reachable by any assertion that only talks to `window.__sim`.

It did the right thing anyway — throwaway Playwright scripts in its scratchpad — and then told me
the rule had nearly stopped it. The role definition now says: the *committed* suite belongs to
`browser-qa`; throwaway verification in a real browser is **expected**, not merely permitted.

Both are the same authoring mistake: I wrote a boundary to keep ownership clean and did not check
what it made impossible. The boundary mechanism is still right — it is why four agents could write
in parallel all day without a collision — but a boundary is a statement about who owns a file, and
I kept letting it become a statement about what work may happen.

## 2026-12-04 — my D035 ruling named a safe affordance that was not safe
**Prompted by**: T022's handoff, under a heading it called "the part the ruling could not
anticipate" — which was generous, since it was checkable and I did not check it.

I ruled that no §7.2 control may set the `disabled` property, and then wrote: *"Keep whatever
visual affordance you like — reduced opacity, `aria-disabled`, a tooltip. The constraint is on the
`disabled` property."* `ui-dev` implemented it with `aria-disabled` — the correct accessible
choice, and the one my ruling named — and **three of its five new checks failed with `element is
not enabled`**, because Playwright's actionability model treats `[aria-disabled="true"]` exactly as
it treats the property. `readonly` and `pointer-events: none` do the same.

So the ruling was right about the goal and wrong about the latitude, in a way that would have
shipped the defect it was written to prevent. The fix is a bare CSS class that writes no property
and no ARIA state.

The pattern in my errors is now clear enough to name: **I keep reasoning about a mechanism from
what it means rather than from how the tool that observes it behaves.** `disabled` and
`aria-disabled` mean different things to a browser and the same thing to a test harness; a commit
and a `tar` mean different things to a developer and the same thing to a working tree; a boundary
glob means "who owns this" to me and "what work may happen" in effect. Each time, a specialist
measuring the actual behaviour found it.

What the factory got right here is narrower and worth keeping: `ui-dev` implemented the *intent* of
the ruling, found the letter of it was wrong, fixed it, and told me — rather than either following
the letter into a defect or silently diverging. That is what `PREAMBLE.md` rule 1 is for ("if you
think a rule blocks you, say so in your handoff"), pointed at a ruling instead of a contract.

## 2026-12-04 — I built a brief/boundary checker, measured it, and deleted it
**Prompted by**: T021 — the third instance of my writing a brief that instructs work the task's
boundary forbids (T011's joints tests, T015's README, now T021 being told to promote two `it.fails`
markers in `test/oracle/tunnelling.test.ts`, a path its boundary excluded *and* its role definition
absolutely forbids).

Three repetitions means discipline is not the fix, so I wrote `factory/bin/checkbrief.mjs`:
extract backticked repo paths from a brief's instruction sections, drop obvious read-only
references, warn on anything the task's `allowed:` globs do not cover.

**First run: 20 warnings across 21 tasks, almost all of them prohibitions** — a brief saying
"`test/oracle/**` is not in your boundary" is *correct* and must not warn. I narrowed it to
paragraphs containing an instruction verb and no prohibition phrase. **Second run: 16 warnings,
roughly 3 of them real.**

So I deleted it. A check with a 5:1 false-positive rate is worse than no check, because it trains
me to skim past it — which is the exact failure mode I wrote into `seals`' own documentation
("a forgotten integrity check becomes a permanently red gate, which becomes an ignored gate"). I
would have been shipping the thing I had already identified as the way these mechanisms die.

The honest conclusion is that **prose analysis of my own briefs is the wrong instrument**, and I
should have predicted that: a brief is argumentative text where the same path appears as an
instruction, a prohibition and a cross-reference, often in one paragraph. There is no reliable
signal there.

What actually works is already working, and I had been treating it as luck rather than design:
**all three times, the specialist caught it and reported it** — T011 did the work and flagged the
frontmatter gap, T015 reported it as factory feedback, T021 did exactly what the brief asked and
the `seals` gate surfaced the conflict. That is a 3-for-3 detection rate by the people best placed
to notice, because they are the ones who hit the wall. `PREAMBLE.md` rule 2 already requires it
("if you need a change outside your boundary, write it under `## Requests` — do not make it"), and
`PROTOCOL.md` now carries the brief-authoring rule from T015.

So the mitigation stays human-plus-`seals`, and I am recording the failed attempt rather than
quietly removing it, because "I tried to automate this and the tool was too noisy to keep" is
useful information for anyone deciding whether to try again.

## 2026-12-04 — the closing finding: the factory had a shaped blind spot
**From**: `spec-auditor`'s T023 handoff. The most valuable factory feedback of the run, and it
arrived from the only role that saw the whole output at once.

Every `partial` it filed for **absent evidence** rather than **absent feature** sat at the same
seam: *a well-tested pure function with an untested DOM adapter in front of it*. `tools.ts` has 40
tests and `items-ui.ts` has none. `shortcuts.ts` tests the matcher; nothing tests the panel.
`history.ts` is tested through real sim state; nothing clicks undo. `rules-ui.ts` is the extreme
case — 315 lines, zero tests, sitting in front of a rules engine with nine oracle tests.

It appeared in three places independently, which is what makes it a property of the factory rather
than of an agent. Its three causes, which I accept in full:

1. **The DOM-free split was rewarded and the DOM half was not.** "Keep logic DOM-free so it can be
   unit-tested in bare Node" is a good rule and `ui-dev` followed it well. But the `unit` gate
   counts tests, `boundaries` counts ownership, and **nothing counts adapters**. The rule made the
   testable half easy and silently licensed the other half.
2. **`testids` is a static-surface gate, so coverage stops exactly where §7.2's list stops.** All
   twenty required ids are on §5 **MUST** controls. The rule editor and the field/joint panels are
   §5 **SHOULD** features, so they have no ids — so `browser-qa` could not reach them even if it
   tried. **The §5 SHOULD tier was structurally untestable in a browser from the moment §7.2 was
   the only id contract**, and I never noticed because every gate I wrote was green.
3. **No role owned "the UI does what the logic says".** `ui-dev` owns the app, `browser-qa` owns
   §7, `invariant-engineer` owns the core oracle. The §5 SHOULD features fall between all three,
   and `ui-dev` reasonably read its own unit tests as discharging its duty.

**The fix for the next one of these**, which is cheap and which I would do from the start:
*extend the id contract to every feature with a status row.* Anything that will appear in
`STATUS.md` as a §5 MUST **or** SHOULD gets a `data-testid` by rule, and the `testids` gate takes
its list from the requirement list rather than from §7.2. That converts four "nobody knows" rows
into either `done` or a filed defect.

Two smaller findings, both mine:

- **My brief told it `DEFECTS.md` had 37 entries; it had 38.** D038 was filed in the commit
  immediately before. Harmless because it counted them itself — but the brief also called the task
  file authoritative, so an agent that trusted me would have missed the newest and most relevant
  defect in the file. **Cite the file, not a count of it.** A count of a mutable artifact is stale
  the moment it is written, and this is the same class as the acceptance line where I wrote "13
  probe checks" from memory when there were 11.
- **What changed its output was adversarial, not procedural.** Its words: *"The instruction that
  actually changed my output was 'for each item, ask what command proves it', plus your own list
  of six prior errors. The list was more useful than the method, because it told me where to spend
  scepticism. Four of my six downgrades came from probing items you flagged."*

That last point is the one I would carry to any future factory. The single highest-leverage thing
in an auditor's brief was not a procedure, a checklist or a gate — it was **a written list of the
orchestrator's own known errors, used as a map of where to look.**
