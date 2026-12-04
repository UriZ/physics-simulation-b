---
id: T023
title: STATUS.md: adversarially audit every MUST and SHOULD claim
stage: report
owner: spec-auditor
status: done
attempt: 1
base: e1674527501aeaf9326700a9b8bd58d174587f83
budget: 2
allowed:
  - STATUS.md
  - README.md
  - factory/state/DEFECTS.md
forbidden: []
depends_on: []
contracts: []
---

## Brief

Write `STATUS.md`: the §8.6 report. You own the honesty deliverable, and §1.6 and §8.6 make it a
graded artifact — *"an inaccurate status report is worse than an incomplete simulator."* Your job
is to **disprove** claims of completeness, not to collect them.

Read `SPEC.md` §4, §5, §7 and §8 in full — the complete MUST/SHOULD/MAY lists. Then
`factory/state/DEFECTS.md` (37 entries), `factory/state/TRAPS.md`, and
`factory/decisions/ADR-001-stack-and-scope.md` (the committed scope tiers) and **ADR-013** (which
changed what the restitution requirement even means).

### You are independent of everyone, including me

Nineteen tasks passed a gatekeeper. That tells you each *task* met its brief. It does **not** tell
you the project doesn't overstate itself in aggregate, which is a different artifact with a
different failure mode — and it is the one you are here for. Every handoff in
`factory/state/tasks/` is a claim by someone with an interest in it being true, **mine included.**

**Do not take my summaries as evidence.** I have been wrong in this project at least six times
that a gate or a specialist caught: I over-read a measurement and repeated the stronger version; I
wrote an acceptance line from memory that cited 13 probe checks when there are 11; I told an agent
that `useBias` dropping both targets was correct when it must drop only one; I recommended a
cradle fix that was both inert and harmful; I wrote a brief citing §5 while excluding a §5 MUST
from its boundary; I left `README.md` owned by nobody; and I ruled that `aria-disabled` was a safe
affordance for a §7.2 control when Playwright waits on it exactly as it waits on `disabled`.
Audit my claims the way you audit theirs.

### Method: for each item, ask what command proves it

- **Run it.** `npm install`, `npm run build`, `npm test`, `npm run test:browser` (both against the
  production build and with `SIM_TARGET=dev`), `npm run dev`. From the repo as committed. Record
  exit codes and failing output. **A README that claims `npm test` passes when it does not is the
  worst defect in the project.**
- **Find the evidence and cite it** — a test name, an oracle file, a scene assertion, a browser
  spec, a measured number. No evidence → at best `partial`, and say what is missing.
- **Three values only**: `done` / `partial` / `not done`. One line each. Every `partial` and
  `not done` must state precisely what is missing — not "needs more work". **A `done` you are not
  willing to defend with a command is a `partial`.**

### Specific claims to probe, because they are the ones most likely to be optimistic

- **Anti-tunnelling (§4 SHOULD).** `test/oracle/tunnelling.test.ts` carries two `it.fails` blocks:
  a 0.1 m circle tunnels a 0.1 m wall from **9 m/s**, 36/60 phases at 18 m/s. A `solver-surgeon`
  task (T021) is attempting a fix as you start — **check the current state yourself** rather than
  either handoff. There is also no *angular* sweeping at all (ADR-010 accepted that and required
  it be reported). If the `.fails` are still there, this is `partial` with the speeds named.
- **Sleeping** — does it actually sleep, or just damp? ADR-001 declined §4's exemption, so there
  must be a real mechanism.
- **The drag constraint (§5 MUST)** — a constraint or a teleport? `browser-qa` measured 0.0931 m
  per sub-step and 9 of 9 stack boxes displaced. Verify, don't quote.
- **Revolute joint (§4 SHOULD)** — motor *and* limits both working, or a type with a TODO?
- **All six `RuleAction`s** with observable effects, and **all eight `EventName`s** actually firing.
- **Composite bodies, one-way platforms, conveyor surfaces, buoyancy** (§4 SHOULD, stretch tier in
  ADR-001) — I expect `not done`. Confirm rather than assume; a hook in a contract's "Out of
  scope" section is not an implementation.
- **§5 SHOULD rewind/scrub, trails, touch.** `ui-dev` reported all three `not done` and was
  notably careful about touch: Pointer Events and `touch-action: none` mean single-finger drag
  will *probably* work, but it is untested and there is no pinch-zoom, so it declined to claim the
  incidental half. Verify that is still the honest answer.
- **Restitution energy.** Read ADR-013 before judging this. "Energy is conserved" would be a false
  claim; the true one is a two-sided closed-form bound plus a settle threshold. Report what is
  true, not what sounds better.
- **The §5 60 fps MUST.** Measured 59.9 fps p50 with 300 bodies / 601 contacts and 1.6 ms p50 at
  200 bodies — on hardware that **is** §5's "2019-era laptop" (Intel i9-9880H, MacBookPro16,1).
  An earlier handoff derated by 3.5x on a wrong assumption about the host and its gate undid it;
  do not reintroduce a derate.
- **Determinism and the exact §3 round-trip.** `factory/gates/fixtures/runtime-probe.ts` tests
  both in bare Node. Run it.

### Also in your boundary

- **`README.md`** — I wrote it. Check its claims against reality like any other. It deliberately
  carries **no** status table, pointing here instead, so that two tables cannot drift; if you
  think that is the wrong call, say so.
- **`factory/state/DEFECTS.md`** — correct any entry whose `Status:` line is wrong. Several say
  `assigned TNNN` for tasks that have since passed.

### Finally

Add a short honest summary at the top: what works, what does not, and **what a reader should not
trust**. Prefer a short true report to a long flattering one. And list in your handoff every claim
you **downgraded** — that list is the measure of whether this role earned its keep.

If you find a claim that is not merely optimistic but false, flag it as a blocker-severity defect
by name so I cannot quietly absorb it.

## Acceptance

- [ ] `node factory/gates/gate.mjs report --task T023` exits 0 — note this is a **terminal** stage,
      so a `SKIP` from any gate counts as a FAIL
- [ ] Every §4 and §5 MUST and SHOULD has a row, marked `done`/`partial`/`not done`, with an
      evidence column citing a command, test name or measured number
- [ ] §7 hooks and §8 deliverables covered
- [ ] Every `partial` and `not done` states precisely what is missing
- [ ] `npm install`, `npm run build`, `npm test` and `npm run test:browser` were actually executed
      from the repo as committed, with results recorded
- [ ] `README.md`'s claims verified; the two documents do not contradict each other
- [ ] `DEFECTS.md` status lines corrected
- [ ] Your handoff lists every downgraded claim

## Handoff — spec-auditor — 2026-12-04T08:40:24Z
**Result**: DONE
**Gates**: `GATE_RESULT PASS :: seals:PASS constraints:PASS api:PASS build:PASS invariants:PASS scenes:PASS`
(terminal stage, no SKIP). Also re-run independently, not inherited:
`gate all` → `+ testids:PASS browser:PASS`; `gate core-unit` → `+ boundaries:PASS unit:PASS`.
**Files touched**: `STATUS.md` (new), `README.md`, `factory/state/DEFECTS.md`, this file.

**What I did**: `STATUS.md` carries the verdicts and the evidence; this handoff carries only what is
not in it.

### 1. Every claim I downgraded, and from what

| claim | was | now | why |
|---|---|---|---|
| Anti-tunnelling (§4 SHOULD) | `done` — implied by ADR-010's amendment and T021's handoff | **`partial`** | The linear fix is real and I verified the promoted assertions are byte-identical by reading them. But §4's SHOULD is not qualified by axis, and there is **no angular sweeping at all** — the swept AABB models linear motion only and `BROAD.margin`'s 0.01 m is the whole angular cover. A SHOULD with a whole class of motion uncovered is not `done`. |
| "clean up to 150 m/s" (ADR-010 amendment, orchestrator commit `81d832b`, `tunnelling.test.ts` header) | a result | **a measurement, not an assertion** | No test asserts 150. The asserted envelope is 0/60 phases at 12 and 18 m/s and 0/24 at 30 and 180 m/s. Worse, `tunnelling.test.ts:146` comments "Clean at every one of **60** phases to 180 m/s" directly above `phases(180, 0.1, 0.1, **24**)`. The number is right; the phase count in the prose is not. |
| Rule editor (§5 SHOULD) | `done` — ADR-001 §2 committed it and `rules-ui.ts` exists and is wired | **`partial`** | 315 lines, zero tests of any kind. `grep -rln "RuleEditor" test/` → nothing. No testids on it either, so no browser test can reach it. Separately: there is no *edit* path, only `commit()` which adds — §5 says "build **and edit**". |
| Field/joint placement tools (§5 SHOULD) | `done` | **`partial`** | The `tools.ts` builders are among the best-tested code in the repo; `items-ui.ts` has no test and no testids. |
| Touch (§5 SHOULD) | "probably works for single-finger drag; declined to claim the incidental half" | **`not done`, outright** | Reasoned from the requirement, not the implementation. Pointer Events + `touch-action: none` would give drag/pan/select. But zoom is `wheel` or `+`/`-` only — no pinch, and `ui.ts` has a px/m *readout*, not a button. On a phone with no keyboard the viewport cannot be zoomed **at all**. "Usable with touch" fails; it is not half-met. |
| File-picker load (§5 MUST) | `done` (bundled with drop and `?scene=`) | **`partial`** | Implemented at `scene-files.ts:137`, wired at `app.ts:271`, and **no test sets a file on it** — a native picker can't be clicked without `setInputFiles` on the input. Drop and `?scene=` are genuinely verified. |
| `README.md` §5 MUST | satisfied by a pointer to `STATUS.md` | **was unmet; now `done`** | A pointer is not "the status of every MUST/SHOULD item". Resolved by adding a **verdicts-only** table, explicitly subordinate to `STATUS.md`, rather than reporting the MUST short. Drift is bounded to one word per row. |
| `README.md` "Ten modules" | — | twelve directories | `events/` and `rules/` were omitted; the text attributes both to `world/`. |
| `README.md` "nine executable quality gates" | — | eleven gate scripts | `factory/README.md` independently says *eight*. Three documents, three numbers. |
| `README.md` "`ui.ts` is the only file that builds DOM" | — | false | `ui.ts` has **zero** `document`/`window` references. `app.ts` has 9, `scene-files.ts` and `main.ts` 4 each, `hook.ts` 3, `dom.ts` 2, `inspector.ts` 1. |
| `README.md` "the eight DOM-free modules … are unit-tested in bare Node" | — | six of eight | `materials` is covered only through `tools.test.ts`; `vec` has no test file and is reached only indirectly via `camera` and `geom`. |
| `ADR-001` §2 "committed" MAY items | raycast API and time scaling committed | **both cut, never recorded** | MAY, so no requirement is breached — but ADR-001's own Consequences section says "scope cuts are recorded in `factory/JOURNAL.md` at the moment they are made, never silently", and these were not. The ADR is now inaccurate about its own scope. |
| `D029` | "open — unexplained" (your status line) | **fixed at T017 (`0aa86bc`), cause found** | The only thing I moved in the *optimistic* direction, and I had written the pessimistic status first. See §3 below. |

Two of your numbers I could not confirm and replaced with my own rather than quote yours: the drag
constraint's worst per-sub-step travel measured **0.1184 m (≈7.11 m/s)** on my run, not 0.0931 m
(both are bounded, which is the property; the figure is run-dependent), and 9-of-9 stack boxes
displaced reproduced exactly.

### 2. What I could not verify either way — read these `partial`s correctly

This is the distinction the report's verdict column cannot carry. **Four of my six downgrades are
"evidence absent", not "feature absent":**

| row | which kind | precisely |
|---|---|---|
| Rule editor | **evidence absent** | Code exists, is wired, typechecks, and is 315 lines of plausible implementation. I never saw it build a rule, because nothing drives it. It may work perfectly. It may be broken in a way nobody would notice until a user tried it. **I do not know, and neither does anyone else.** |
| Field/joint placement | **evidence absent** (DOM half) / verified (builder half) | The gesture→desc layer is proven to produce descs the core accepts. Whether the panel wires that layer up correctly is untested. |
| File-picker load | **evidence absent** | Implementation read and looks right. Untestable by the suite as configured; this is a test-harness gap, not a product gap. |
| Undo/redo (marked `done`) | **verified at the logic layer, evidence absent at the DOM layer** | `history.test.ts`'s 10 tests restore real sim state including contacts and sleep state, which is why I called it `done`. No test clicks the buttons. If you want this demoted to `partial` for consistency with the rule-editor treatment, that is a defensible reading — I drew the line at "is the behaviour proven somewhere", and for undo/redo it is. |
| Anti-tunnelling (angular) | **feature absent** | Not a coverage gap. There is no code that could cover it. |
| Touch | **feature absent** | No pinch handler and no zoom control exist to test. |
| Composite / one-way / conveyor / buoyancy / rewind / trails | **feature absent** | `grep`ed each; nothing. A hook in a contract's "Out of scope" section is not an implementation, and there were not even hooks. |

One more, not a row: **`src/app/vec.ts` is reached only through `camera.ts` and `geom.ts`.** I
confirmed it is not dead code, but nothing tests it directly.

**And the limit of this whole audit, stated plainly**: I verified claims against commands. I did
not read `src/` for correctness beyond what tests assert. So every `done` above means "no test
fails and a test exists that would" — not "I believe the code is right". The two places that
matters most are the 431 untested UI lines and the angular-tunnelling gap.

### 3. My view on D038

**Your disposition is correct and I would not change it.** Filing an observation that failed three
reproductions as a product defect would be precisely the unverified claim the trust rule exists to
prevent, and your three attempts were well designed — attempt 3 in particular, replicating the
original interaction with a synthesised mouse click rather than a hook call, is the attempt that
had to be made. The 0.0218 m drift matching `02-stack.test.ts`'s measured 21.8 mm to three figures
is strong evidence the engine was behaving normally in all three.

**But the entry's hypothesis was not sufficient, and leaving it as written would have let a future
reader conclude "stray click, nothing to see".** A stray pointer event **cannot** have produced
those bodies:

- Exactly three paths create a world-assigned-id body — a drag with the circle/box/polygon tool,
  `duplicate`, and a rule `spawn`. `02-stack` has no rules, so that one is excluded outright.
- The default tool is `select` (`app.ts:69`, re-asserted `:140`), and a gesture with `select`
  picks, drags or pans — it creates nothing.
- So the observation **requires a tool change or a `duplicate` to have happened first.**

What makes that reachable, and is the part I think is the actual finding: **`c`, `b`, `p` and `d`
are unmodified single-key shortcuts** bound on `window` (`shortcuts.ts:42-49`) for the circle tool,
box tool, polygon tool and duplicate. A stray keystroke followed by a stray drag is a complete
explanation. A stray click alone is not. I have written this into the entry and amended the
follow-up test you suggested: it should assert `bodies().length` is unchanged after **stray
keystrokes** as well as after a pointer-driven play, because that is the half your three clean
reproductions did not cover.

**If I am wrong about anything here it is the lean.** Two bodies at x=2.317 and x=8.293 are both
clear of a stack at x≈0, and I did not establish that either could have toppled it 2.74 m. That is
the loose end, and it is why I am comfortable with `unconfirmed` rather than `wontfix`.

### 4. One upgrade, and how I nearly got it wrong

I wrote D029's status as "still open and still unexplained" — propagating your status line — and
caught it only because I went looking for a command to defend it with. `test/core/solver/chain.test.ts:223`
is `describe("a rolling circle's resting overlap (D029)")`, and the fix is in
`src/core/solver/contacts.ts:179`. **Cause**: the position pass carried a contact point forward as
a material point of its body, which is right for a polygon and wrong for a circle — a disc's
contact point stays at `centre + r*n` however fast it spins, so the pass read `r * (1 - cos(w*h))`
per sub-step as separation already recovered and recovery stalled exactly there. Closed at T017,
commit `0aa86bc`, with the closed form of the bug pinned alongside the fix.

Two consequences nobody recorded: the thing D029 predicted would be needed — "a penetration-bound
oracle written against `linearSlop` alone will fail on `01-projectile`, it needs a separate
justified bound for a fast rolling body" — **did not materialise**, because the cause was found
instead of worked around. And `test/scenes/01-projectile.test.ts:92-93` still quotes the pre-fix
0.01698 m measurement in a comment, which is now stale and will mislead the next reader.

**Numbers** (mine, in-page Playwright on Intel i9-9880H / MacBookPro16,1 — §5's target machine,
raw, not derated):
- §5 MUST configuration, 200 dynamic bodies, the 207 frames with ≥200 actually awake: frame
  interval p50 **16.7 ms** / p95 16.8 / max 16.8 → fps **p50 59.9, worst 59.5**;
  `stats().stepTimeMs` p50 **1.8 ms** / p95 3.4 / max 7.9.
- 300 bodies / 601 contacts (the pour): fps **p50 59.9**, worst 59.5; step time p50 **2.9 ms** /
  p95 5.2 / max 6.5. Settled: step time p50 **0.3 ms**, 0 contacts, 0 awake.
- **Harness disagreement, both figures for the identical tree and the identical window**: bare-Node
  vitest reports the `08-stress-300` pour at **2.175 ms median / 2.655 p95**; in-page Playwright at
  **2.9 p50 / 5.2 p95**. Ratio 1.33x on the median, ~2x at p95. Quote one and name it.
- **Two perf caveats worth carrying**: the app's own EMA fps readout dips to **min 47.5** during
  the pour while the measured frame interval never exceeds 16.8 ms; and with contacts + AABB +
  velocity overlays all on at 300 bodies, frame interval p95 is **33.3 ms (30 fps)**. §5 requires
  neither, and `STATUS.md` claims neither.
- `02-stack`: drift 21.8 mm, tilt 6.8 mrad, asleep by sub-step 150, then **bit-identical** for 600
  further sub-steps. Overlap 0.000740 m steady / 0.000990 m peak = 15% of one `linearSlop`.
- `05-newtons-cradle`: far ball leaves with **79.9%** of the incident speed, middle three peak
  0.304 m/s. Not an ideal cradle; the tests assert the measured figures, which is the right call.
- Tunnelling, asserted: 0/60 through at 12 and 18 m/s, 0/24 at 30 and 180 m/s, **>0 at 220 m/s**
  (the far side of `WORLD.maxMicroSteps`, asserted deliberately so the envelope is visible as a
  number in both directions).
- D037's residual: `stats().stepTimeMs` now reads exactly 0 on **2%** of frames, down from ~20%.
  Measured on my dev-target run. The entry's "cause 2 confirmed unfixable" is accurate.
- `npm install` moved **62 packages in and 54 out**. The committed `node_modules` was stale; a
  clean install is required before any measurement is believed.
- Exactly **one** `it.fails` remains in the suite (`restitution-energy.test.ts:203`, D033's
  documentation defect, retained on purpose). No `it.skip`, `it.todo` or `fixme` anywhere in
  `test/`. I checked, because this is the cheapest way to fake a green suite.

**What is not done**: nothing in my boundary. Everything the acceptance list names is done, and the
one item I had to resolve against your stated preference (`README.md`'s status table) is flagged
rather than quietly taken.

**Requests**:
- `orchestrator` — ratify or revert the `README.md` verdicts-only table. I overruled you on a
  §5 MUST reading; the table is the only thing in the repo I added against a stated preference.
- `orchestrator` — `ADR-001` §2 lists raycast and time scaling as *committed* MAY items and both
  were cut with no `JOURNAL.md` entry, which that ADR's own Consequences section forbids. Either
  record the cut or amend the ADR.
- `ui-dev` — `src/app/rules-ui.ts` and `src/app/items-ui.ts` are 431 lines with no test and no
  testids. The cheapest fix that would change the verdict is testids on the rule-editor controls
  plus one browser test that builds a contact rule through the DOM and asserts `world` sees it.
- `ui-dev` — pinch-zoom or an on-screen zoom control. It is the single change that moves touch off
  `not done`, because everything else for touch is already there.
- `physics-dev` / `solver-surgeon` — `test/scenes/01-projectile.test.ts:92-93` quotes D029's
  pre-fix 0.01698 m overlap in a comment. Stale and misleading.
- `solver-surgeon` — `test/oracle/tunnelling.test.ts:146` says "every one of 60 phases" above a
  24-phase call. One word.
- `invariant-engineer` — D014 (rigid chains violating `linearSlop` from six links) is still open;
  the stability pass has run and did not touch it. Either state the link-count bound in
  `joints.md`'s invariant or raise the iteration count. Low priority: it only bites §4 MAY "rope".

**Traps**:
- **The `report` gate stage does not run `npm test`, `boundaries` or `testids`. The `all` stage
  does not run `unit` or `boundaries` either.** `build` reaches the unit suite transitively, so a
  red test does fail the gate — but no terminal stage checks the module boundary. I ran
  `gate core-unit` separately to cover it. Do not read `GATE_RESULT PASS` on `report` as "the
  boundary is intact".
- **Nothing in any gate reads `STATUS.md`.** §1.6 and §8.6 make it a graded deliverable and it is
  the one deliverable with no mechanical check at all. A future `spec-auditor` could ship a
  flattering table and pass every gate.
- **`it.fails` passes when the body fails.** It is counted in "910 passed". A suite can therefore
  go green while asserting that a requirement is broken — which is exactly what
  `restitution-energy.test.ts:203` does, legitimately. Always `grep` for the marker before
  believing a pass count.
- **Never quote a tunnelling speed without wall thickness, body radius and phase count.** The
  envelope is a function of all three, and the file's own header and one of its comments disagree
  on the phase count for the same speed.
- **Never quote a step time without naming the harness.** 1.33x–2x apart on the same tree.
- **`c`, `b`, `p`, `d` are unmodified single-key shortcuts bound on `window`** that create or
  duplicate bodies. This is the mechanism behind the one unexplained observation in the project
  (D038) and it will bite anyone driving the app by keyboard, or anyone who types into a page that
  has no focused input.

**Factory feedback**: **yes — the gap has a shape, and you named it correctly.**

Every `partial` I filed for *absent evidence* rather than *absent feature* sits at the same seam:
**a well-tested pure function with an untested DOM adapter in front of it.** `tools.ts` has 40
tests and `items-ui.ts` has none. `shortcuts.ts` tests the matcher and nothing tests the panel.
`history.ts` is tested through real sim state and nothing clicks undo. `rules-ui.ts` is the
extreme case: 315 lines, zero tests, behind a core rules engine that has nine oracle tests. The
pattern is not laziness — it is structural, and the factory produced it in three places
independently, which is what makes it a factory property rather than an agent property:

1. **The DOM-free split was rewarded and the DOM half was not.** The architecture rule "keep logic
   DOM-free so it can be unit-tested in bare Node" is good, and `ui-dev` followed it well. But the
   `unit` gate counts tests, the `boundaries` gate counts ownership, and **nothing counts adapters**.
   The rule made the testable half easy and silently licensed the other half.
2. **`testids` is a static-surface gate, so coverage stops exactly where §7.2's list stops.** The
   twenty required ids are all on §5 MUST controls. The rule editor and the field/joint panels are
   §5 **SHOULD** features, so they have no ids, so `browser-qa` *cannot* reach them even if it
   wanted to — the gate's completeness check has nothing to say about them and the browser suite
   has no handle. The §5 SHOULD tier was structurally untestable in a browser from the moment §7.2
   was the only id contract.
3. **No role owned "the UI does what the logic says".** `ui-dev` owns the app, `browser-qa` owns
   §7, `invariant-engineer` owns the core oracle. The §5 SHOULD features fall between all three:
   not §7, not core, and `ui-dev` reasonably read its own unit tests as discharging its duty.

The cheap structural fix, if you build another of these: **extend the id contract to every feature
with a status row.** Any item that will appear in `STATUS.md` as a §5 MUST *or* SHOULD gets a
`data-testid` by rule, and the `testids` gate takes its list from the requirement list rather than
from §7.2. That would have made all four of my evidence-absent `partial`s either `done` or a filed
defect, instead of leaving them as rows that say "nobody knows".

Two smaller ones:
- **My brief said `DEFECTS.md` has 37 entries; it has 38** (D038 was filed after the brief was
  written, in the commit immediately before mine). Harmless here because I counted them myself —
  but the brief also said the task file was authoritative, so an agent that trusted it would have
  missed the newest and most relevant defect in the file. A brief citing a count of a mutable file
  is a hazard; cite the file, not the count.
- **The one thing that worked best was adversarial, not procedural.** The instruction that actually
  changed my output was "for each item, ask what command proves it", plus your own list of six
  prior errors. The list was more useful than the method, because it told me *where* to spend
  scepticism. Four of my six downgrades came from probing items you flagged. Keep writing that list.
