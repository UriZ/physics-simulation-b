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

- [ ] `node factory/gates/gate.mjs app-impl --task T022` exits 0
- [ ] **No §7.2 control sets the `disabled` property, ever** — verify by querying all twenty in a
      browser in several states (paused, running, nothing selected, mid-drag)
- [ ] `step` while running pauses and advances exactly one fixed step; `stats().steps` goes up by
      exactly 1
- [ ] `delete` with no selection is a silent no-op — no console output
- [ ] Two rapid `scene-menu` changes land on the **last** one requested
- [ ] `stepTimeMs` is not zeroed by a `step(dt)` that ran no sub-steps, with a
      `test/core/world/` test pinning it
- [ ] 899 unit + 54 browser tests green in both targets; state the counts
- [ ] D035, D036, D037 updated to `Status: fixed`
