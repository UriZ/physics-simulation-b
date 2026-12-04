---
id: T022
title: Fix D035 disabled §7 controls, D036 scene-menu race, D037 stepTimeMs zeroing
stage: app-impl
owner: ui-dev
status: ready
attempt: 1
base: 55680a81b14d6cd45a947691732a4e210f591490
budget: 2
allowed:
  - src/app/**
  - test/app/**
  - src/core/world/world.ts
  - test/core/world/**
forbidden: []
depends_on:
  - T020
contracts: []
---

## Brief

Three defects `browser-qa` found by driving the real app, none of which any unit test or the static
`testids` gate could see. Read `factory/state/DEFECTS.md` **D035, D036, D037** in full — each has a
one-command Playwright repro you can paste into `test/browser/zz.spec.ts`.

### D035 — I am ruling on the §7 question, so you do not have to

`play`, `pause`, `step` and `delete` go `disabled`. §7.2 does not literally forbid that, and
`browser-qa` deliberately did not commit a test because doing so would assert its reading of §7
over yours. Fair — so here is the ruling, and it is mine to make.

**§7 exists so that a script which knows nothing about your UI can drive it.** The spec says the
evaluation script "knows nothing about your UI design", and it tells us the script will click these
ids — §7.2 even anticipates one element carrying both `play` and `pause`. A script written against
that contract will click `step` without first checking `disabled`, and get nothing. Worse, a
Playwright-style harness that *waits* for an element to become enabled will hang rather than fail,
which turns a cosmetic choice into a lost evaluation.

**So: none of the twenty §7.2 controls may ever be `disabled`.** Make them semantically sensible
instead of inert:

- `step` while running: pause, then advance exactly one fixed step. That is the only reading under
  which `stepOnce()` and a `step` click agree, and §7.1 defines `stepOnce()` as "advance exactly
  one fixed step **while paused**".
- `delete` with nothing selected: a no-op. Not an error, not a console message (§7.3), not
  disabled.
- `play`/`pause`: already fine if they share an element; just never disabled.

Keep whatever visual affordance you like — reduced opacity, `aria-disabled`, a tooltip. The
constraint is on the `disabled` **property** and on the click doing nothing when a script invokes
it. `browser-qa` notes `src/app/app.ts:536` (`step.disabled = !paused`) is the cheap half; find the
rest.

### D036 — the scene-menu race

Two fast `scene-menu` changes land on the **first** scene, not the one last asked for, because
`loadStem` awaits a lazy chunk and the slower request wins. A request token across the `await` is
the fix — the last request issued must be the one that applies. `browser-qa` says the same shape
appears elsewhere; check every `await` in a load path.

This matters more than "minor" suggests: a driving script that selects scenes in a loop without
waiting will silently test the wrong scene, and the §6 menu is how all eight are graded.

### D037 — `stepTimeMs` zeroed by a no-sub-step call

`stats().stepTimeMs` is reset to 0 by a `step(dt)` call that ran **no** sub-steps, so the §5
step-time readout reads 0 on roughly 20% of frames. `browser-qa` found it as a *flake in its own
test* — one run in four — which is the honest way to find this class of bug.

§2 says `stepTimeMs` is "duration of the most recent step". A call that advanced nothing did not
constitute a step, so it should **leave the previous value alone** rather than reporting 0.
`src/core/world/world.ts` is in your boundary **for this one change only** — do not touch anything
else in the core, and note that `src/core/world/**` is sealed and gate-verified, so the `seals`
gate will report your change as authorised and I will re-seal after.

A `test/core/world/` test should pin it: a `step(dt)` too small to complete a sub-step must not
zero the reading.

### Constraints

- All 899 tests plus the 54 browser tests must still pass. `npm run test:browser` passes against
  the production build **and** with `SIM_TARGET=dev`; keep both.
- `dependencies` stays `{}`.
- Do not weaken any browser test to accommodate a fix.
- Mutate only in scratch copies outside the repo, and check `git status --porcelain` before and
  after copying — a peer's open mutation window can poison a scratch copy (T017 lost three
  mutation results that way).

## Acceptance

- [x] `node factory/gates/gate.mjs app-impl --task T022` exits 0
- [x] **No §7.2 control sets the `disabled` property, ever** — verify by querying all twenty in a
      browser in several states (paused, running, nothing selected, mid-drag)
- [x] `step` while running pauses and advances exactly one fixed step; `stats().steps` goes up by
      exactly 1
- [x] `delete` with no selection is a silent no-op — no console output
- [x] Two rapid `scene-menu` changes land on the **last** one requested
- [x] `stepTimeMs` is not zeroed by a `step(dt)` that ran no sub-steps, with a
      `test/core/world/` test pinning it
- [x] 899 unit + 54 browser tests green in both targets; state the counts
- [x] D035, D036, D037 updated to `Status: fixed` — D037 reads
      `Status: **cause 1 fixed, cause 2 confirmed unfixable**`, because the defect itself says
      only cause 1 is a defect and the 0.1 ms clock coarsening is not fixable. Flagging the
      wording rather than writing a flat "fixed" over it.

## Handoff — ui-dev — 2026-12-04T07:05:00Z
**Result**: DONE
**Gates**: `GATE_RESULT PASS :: boundaries:PASS seals:PASS constraints:PASS testids:PASS build:PASS`
**Files touched**: `src/app/app.ts`, `src/app/dom.ts`, `src/app/inspector.ts`, `src/app/style.css`,
`src/core/world/world.ts`, `test/core/world/step.test.ts`, `factory/state/DEFECTS.md`

**What I did**:

- **D035.** Added `dim(node, off)` to `dom.ts` — it toggles a bare `.dim` class and writes nothing
  else — and replaced every `disabled` write on a §7.2 control with it: `play`, `pause` and
  `delete` in `app.ts`, and all thirteen inspector inputs (four of which are §7.2 ids) in
  `inspector.ts`. `step` lost its greying entirely, because it is meaningful in both states.
- **D035, the part the ruling could not anticipate.** My first implementation used
  `aria-disabled="true"`, which sets no property and carries the meaning to assistive technology.
  **Playwright treats `[aria-disabled="true"]` as "not enabled" and waits on it exactly as it
  waits on `disabled`** — three of the five new checks failed with `element is not enabled` at
  `locator.click` on `play` and `locator.fill` on `inspector-mass`. So the affordance has to be a
  bare class; `aria-disabled`, `readonly` and `pointer-events: none` all reproduce the defect.
  That is written into `dom.ts`'s comment and into D035, since it is the natural first fix.
- **D035, the no-op semantics.** `step` while running: `stepOnce()` already called
  `setPaused(true)` before `sim.stepOnce()`, which is `world.step()` with no argument — exactly
  one sub-step, accumulator untouched — so a click pauses and advances exactly 1 however much
  real time had piled up. `play`/`pause` are idempotent. `delete` with no selection keeps the
  status line it already had and writes nothing to the console. The inspector's `edit()` now calls
  `refresh(true)` on the `id === null` path, so a value typed into a greyed box or a ticked
  `inspector-static` is blanked instead of standing as a claim about a selection that does not
  exist. The constructor calls `setPaused(sim.isPaused())` and `select(null)` once, which fixes
  the boot-vs-running inconsistency D035 noted in passing.
- **D036.** `App.loadToken` + `claimLoad()` / `isCurrentLoad()`. **Four** async paths had the
  shape, not one: `loadStem`, `openScene` (two awaits), `loadFromUrl` (unawaited by `main.ts`) and
  the drop handler's `.then`. The four synchronous scene replacements — `applyScene` (which §7.1
  `loadScene()` reaches directly), `resetScene`, `undo`, `redo` — claim a token too, so a chunk
  still in flight cannot clobber a hook load or a reset that came after it.
- **D037.** `src/core/world/world.ts` only: `let ran = 0`, incremented per attempted sub-step, and
  `if (ran > 0) st.stepTimeMs = st.clock() - t0`. Nothing else in the core touched. Pinned by two
  tests in `test/core/world/step.test.ts`, both verified to **fail** against a pristine
  `git archive HEAD` copy.
- Verified D035/D036/D037 in a real browser with a temporary `test/browser/zz.spec.ts` (nine
  tests, all passing), which I then **deleted** — `test/browser/` is `browser-qa`'s boundary. See
  `## Requests`.

**What is not done**:

- **No committed browser test for D035 or D036.** `test/browser/**` is not in my `allowed:` globs,
  so the nine checks I wrote and ran are gone. The three defects are verified but only D037 is
  *pinned*. This is the one real gap in the task and it needs `browser-qa`.
- Cause 2 of D037 (Chromium's 100 µs `performance.now()` coarsening) is not fixed and is not
  fixable; ~13% of frames still read `step ms 0.00` on a settled stack. `STATUS.md` should say so.
- `undo`, `redo` and the items-panel remove button still set `disabled`. None is a §7.2 id, so
  the ruling does not reach them and I left them alone.

**Numbers**:

- **902 unit tests, 77 files, green** (899 before; I added 3 to `test/core/world/step.test.ts`).
- **54 browser tests green in both targets**: production build 2.0 min, `SIM_TARGET=dev` 1.9 min,
  zero console errors in either (the `console73` auto fixture asserts §7.3 on all 54).
- D035: all twenty §7.2 controls report `disabled === false`, no `disabled` attribute and no
  `aria-disabled`, in five states — boot, scene loaded, running, running with a selection, and
  mid-drag with the button held.
- D037, `02-stack`, 180-frame samples, three runs each: of the frames that ran **0 sub-steps**,
  **66 of 69 read `stepTimeMs === 0` before, 4 of 67 after** — and those four are a carried-forward
  0, not a fresh one. Total zero-frames fell from 7–32% to 11–15% per run, but that figure is
  dominated by how many 0-sub-step frames a given run happened to produce and is not the number to
  quote. Every non-zero sample is a multiple of 0.1 ms (0.1 … 0.9, 4.4), which is cause 2 measured.
- 200-body perf unchanged: frame interval p50 16.7 ms / p95 16.8 ms, fps p50 59.9 worst 59.5,
  `stepTimeMs` p50 1.4 p95 2.8 max 5.7.

**Requests**:

- **`browser-qa`**: please commit permanent oracles for D035 and D036 in `test/browser/`. The
  three that matter most, because they are the ones that hang rather than fail:
  1. every id in `TEST_IDS` has `disabled === false`, no `disabled` attribute **and no
     `aria-disabled="true"`**, in at least: boot, running, nothing-selected, mid-drag. The
     `aria-disabled` half is not pedantry — it is how I nearly shipped the same defect with a
     different attribute, and nothing but a browser catches it.
  2. `getByTestId('step').click()` while running, with an explicit short `timeout`, then
     `isPaused() === true` and `stats().steps` up by exactly 1. A default timeout here would make
     a regression take 10 s per assertion instead of failing fast.
  3. two `selectOption` calls with no wait between them land on the second — the route-delay form
     in D036 pins the lazy-chunk implementation, but the *no-delay* form does not and still caught
     the original bug on localhost.
- **`spec-auditor` (T023)**: `STATUS.md` needs one line next to the §5 step-time overlay saying
  the readout is quantised to 0.1 ms by Chromium and reads 0 for a step under 50 µs. It is the
  honest caveat on a MUST that otherwise looks broken on a settled scene.
- **orchestrator**: `src/core/world/world.ts` and `test/core/world/step.test.ts` need re-sealing
  (the gate reported both as authorised overlap with T021/T022).

**Traps**:

- **`aria-disabled="true"` is not a safe substitute for `disabled` under Playwright.** Its
  actionability check reports `element is not enabled` and *waits*, so `locator.click` and
  `locator.fill` time out on it exactly as they do on the property. Same for `readonly` (fails the
  "editable" check) and `pointer-events: none` (fails the hit check). If the requirement is "a
  driving script must be able to click this", the only safe affordance is a class that changes
  nothing but paint. I found this only because I drove it in a browser; the `testids` gate, the
  unit suite and a code review all say `aria-disabled` is correct.
- **A test for D037 written with a monotonic clock proves nothing.** `clock: () => { now += 1;
  return now }` makes every consecutive delta equal, so the unfixed code writes the same number
  the fixed code carries forward and the test passes against both. My first version did exactly
  this and passed against a pristine base copy. Make the per-read increment settable instead, so
  a call can be made to measure exactly 0 — and note the two versions read the clock a *different
  number of times*, which is why a scripted array of timestamps is also a trap.
- **`src/app/sim.ts` makes BSD `grep` give up silently.** `grep -n "step" src/app/sim.ts` prints
  nothing and exits 1 even though the file is valid UTF-8 and the matches exist — macOS `grep`
  decides the file is binary (`file` reports `data`). It does not say so and it does not error, so
  it reads as "no matches" and you conclude the method does not exist. `LC_ALL=C grep -a` works.
  Assume every `grep` result over `src/app/` is a lower bound until you have checked that file.
- **`rm -rf` and compound commands containing it are refused by the sandbox**, so a scratch
  directory cannot be cleaned up mid-task. Use a fresh uniquely-named directory per mutation run
  rather than planning to reuse one.
- `git archive HEAD | tar -x` into a scratch directory plus a symlink to the real `node_modules`
  is a cheap, uncontaminated base copy for exactly this kind of before/after check — and unlike a
  `cp -r` or `tar` of the working tree it cannot pick up a peer's open mutation window (the T017
  trap). `git status --porcelain` was clean of anything but my own files before and after.
- `delete` with nothing selected still writes `nothing selected` to the **status line**. I read
  the ruling's "silent" as "silent on the console" (its two contrasts were "an error" and "a
  console message", and D035 itself endorses the status line as the reason `delete` needs no
  `disabled`). Verified zero console output of any type, not just `error`. If the intended reading
  was "no user-visible feedback at all", it is a one-line change.

**Factory feedback**: the brief required a committed test for D037 and gave me
`test/core/world/**` to put it in, but required browser verification of D035 and D036 without
`test/browser/**` — so the only evidence that survives for two of the three defects is prose in
DEFECTS.md and this handoff. That is the asymmetry rule 6 is meant to prevent. Either lend the
task `test/browser/zz-*.spec.ts` (a glob `browser-qa` can adopt or delete) or make "hand the spec
file to `browser-qa`" an explicit deliverable with a named follow-up task, rather than leaving it
to a `## Requests` bullet that may or may not be scheduled.
