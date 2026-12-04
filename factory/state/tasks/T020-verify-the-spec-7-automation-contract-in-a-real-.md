---
id: T020
title: Verify the SPEC §7 automation contract in a real browser
stage: browser-qa
owner: browser-qa
status: ready
attempt: 1
base: 367a5b75d5a98c42c101148ca2d15adf23fb5d97
budget: 3
allowed:
  - test/browser/**
forbidden: []
depends_on:
  - T015
contracts: []
---

## Brief

Verify the `SPEC.md` §7 automation contract against the real application in a real browser. This is
the one requirement nothing else in the factory can check: §7 says the app will be graded by a
script that knows nothing about the UI design and drives it through `window.__sim` and twenty exact
`data-testid` strings. No unit test, no screenshot and no amount of source reading substitutes.

Read `SPEC.md` §5 and §7 in full, then T015's handoff (the app's own account of what it built and
what it did not), then `factory/state/TRAPS.md` — its UI, world and contacts sections all bear on
what you will see.

Playwright is already a dev dependency and `playwright.config.ts` exists: it drives the **built
bundle** on port 4173 by default and the dev server when `SIM_TARGET=dev`. §7 requires the hooks in
**both**, so run the suite twice. `npm run test:browser` is wired.

### What to cover, at minimum

1. **Hook shape.** `window.__sim` with every §7.1 member and `version === 1`, in dev **and** in the
   production build. Check the built bundle specifically — hooks stripped or tree-shaken by a
   production build is a real and easy failure.
2. **The twenty ids**, queried individually and reported individually by name if missing. The
   static `testids` gate already passes, so this is about them being present *and functional in a
   live DOM*, not merely present in source.
3. **Scene menu**: all eight stems reachable, each loads, each leaves bodies in the world, console
   clean. Note `06-attractor` sets `world.gravity` to `{0,0}` and an explicit `WorldOptions` beats
   the scene's own block — if the menu re-applies a global gravity option it kills that scene.
4. **Console cleanliness (§7.3).** Hook `console.error` and `pageerror` for an entire session:
   load all eight scenes, run each, drag bodies, toggle every overlay layer, create and delete
   bodies, save a scene, step while paused, and feed it **malformed scene JSON**. A single
   `console.error` is a blocker-severity defect.
5. **`worldToScreen` fidelity.** Pick a body, map it, click there, assert *that* body is selected.
   Then pan and zoom and repeat. This catches the offset and scale errors that make every other
   interaction test flaky.
6. **Drag is physical, not a teleport (§5 MUST).** While running, grab a body near the bottom of a
   stack and move it: assert other bodies' velocities changed **and** that the dragged body's
   per-step position delta stays physically plausible. A UI that assigns position passes a naive
   "did it move" test and must fail this one. The real question is whether dragging can push a
   stack over.
7. **Controls**: `isPaused()` flips; `stepOnce()` advances `stats().steps` by exactly one;
   `reset()` restores the current scene's initial state.
8. **Performance (§5 MUST).** Load `08-stress-300`, run it, record real frame times and
   `stepTimeMs`. **This machine IS the §5 target hardware** — Intel i9-9880H, MacBookPro16,1, a
   2019 16-inch MacBook Pro — so report raw numbers and **do not derate**. Report the measurement
   and let me judge; do not assert a pass/fail on 60 fps yourself.

### Two things T015 told me, which you should check rather than assume

- It verified §7 with **throwaway scripts in its scratchpad, not committed tests**. So nothing in
  the repo currently proves the contract. That is precisely your deliverable.
- `contacts()` returns **prepare-time** geometry and trails a fast body by up to one sub-step
  (6.7 cm at 4 m/s). If the contact overlay looks offset on a moving body, that is known and
  documented — do not file it as a rendering bug. Do check it is *not* stale at first-touch, which
  was the original defect.

### Rules specific to you

- **You find and report; you do not fix.** App fixes go to `ui-dev`, core fixes to `physics-dev` or
  `solver-surgeon`, via `factory/state/DEFECTS.md`. You may edit only `test/browser/**` and the
  defects file.
- **Report every defect individually with a repro.** Batching five failures into "the inspector is
  broken" destroys the information the fixer needs.
- **Separate contract violations from quality observations.** A missing test id, a `console.error`,
  an absent hook field are blockers. "The grid is ugly" goes at the end and may be ignored.
- If the app will not start, that is a blocker defect with the exact failing command and output.
  Do not work around it.
- Your tests must be reproducible by me with one command. A finding I cannot reproduce is half a
  finding.

## Acceptance

- [ ] `node factory/gates/gate.mjs browser-qa --task T020` exits 0
- [ ] `npm run test:browser` passes against the **built bundle**, and again with `SIM_TARGET=dev`
- [ ] All twenty ids verified live; all eight scene stems load; `version === 1` in both targets
- [ ] Zero `console.error` and zero uncaught exceptions across the full scripted session,
      including malformed scene JSON
- [ ] `worldToScreen` round-trip verified by clicking a mapped body, before and after pan/zoom
- [ ] Drag proven physical: other bodies disturbed **and** no teleport-sized position delta
- [ ] `08-stress-300` frame and step times reported raw and un-derated, with the machine named
- [ ] Every defect filed individually with a one-command repro

## Handoff — browser-qa — 2026-12-04T10:40:00Z
**Result**: DONE
**Gates**: `GATE_RESULT PASS :: boundaries:PASS constraints:PASS testids:PASS browser:PASS`
(54 browser tests, 10 files; green against the **production build** and again with
`SIM_TARGET=dev`; three full runs, no flakes in the final shape)

**Files touched**: `test/browser/helpers.ts`, `test/browser/01-hook.spec.ts`,
`02-testids.spec.ts`, `03-scenes.spec.ts`, `04-controls.spec.ts`, `05-picking.spec.ts`,
`06-drag.spec.ts`, `07-session.spec.ts`, `08-perf.spec.ts`, `09-contacts.spec.ts`,
`10-app-musts.spec.ts`; `factory/state/DEFECTS.md` (D035, D036, D037).

**What I did**:
- **Committed the §7 contract as tests.** T015 verified it with throwaway scratchpad scripts, so
  nothing in the repo proved it; `test/browser/` did not exist. Reproduce the whole thing with
  `npm run test:browser` and `SIM_TARGET=dev npm run test:browser`.
- **§7.3 is an `auto` Playwright fixture (`console73` in `helpers.ts`), not one dedicated test.**
  Every test in the suite fails at teardown on a `console.error` or a `pageerror`, so an error
  raised while dragging belongs to the drag test's verdict. A test that feeds the app deliberate
  junk would have to call `allowErrors()` — **nothing in the suite does**, including the session
  test that feeds it 17 malformed scenes. Zero console errors, zero uncaught exceptions, in both
  targets.
- **Drag proven physical on four independent properties**, because "did it move" and "is it near
  the cursor" are both passed by a position-assigning UI: (1) the world's joint count rises by
  exactly one for the duration of the grab and returns on release; (2) per-**sub-step** position
  delta stays bounded when the cursor jumps 3 m in a single mouse event (a teleport reproduces
  the jump in one sub-step); (3) dragging 3.5 m below the ground leaves the body at y = 0.2497,
  i.e. on the surface; (4) grabbing the bottom box of the ten-box stack moves all nine above it
  and brings the stack down 4.5 m.
- **`worldToScreen` round-tripped through the real mouse**, which is the grader's own method:
  map a body's centre, click there, assert the hook reports *that* body. Repeated after a pan,
  after a zoom in, after a zoom out, after pan+zoom+pan, after a window resize, and at
  `deviceScaleFactor: 2`. Includes a regression for `ui-dev`'s pick-slop defect — all ten box
  centres in `02-stack`, each of which used to select the box above.
- **Eight scene stems, one test each**, driven through `scene-menu` and asserted on the world
  (name, body/field/joint/rule counts, 1.2 s of running, no non-finite state), plus a dedicated
  test that `06-attractor` still loads with gravity `{0,0}` and that its orbiters do not fall.
- **`08-stress-300` and a 200-body pile measured and reported raw, with no pass/fail asserted** —
  numbers below. The only assertions in `08-perf.spec.ts` are that it ran and stayed finite.
- **Found and filed three defects** (D035, D036, D037), each with a one-command repro. None is a
  §7 contract violation; D035 is the one I would act on.

**What is not done**:
- `08-perf.spec.ts` asserts no frame-rate bound, deliberately and per my brief. The §5 60 fps
  judgement is the orchestrator's.
- No committed test for D035 or D036. D035 is a reading of §7's *intent* and a test would assert
  my reading over `ui-dev`'s; D036 needs route interception that pins the lazy-chunk layout. Both
  carry a copy-pasteable repro instead.
- Touch, WebKit and Firefox: not tested. `playwright.config.ts` is Chromium-only and §5 lists
  touch as a SHOULD that `STATUS.md` reports as not done.

**Numbers** — all raw, **not derated**. Host **is** the §5 target: Intel i9-9880H,
MacBookPro16,1, a 2019 16-inch MacBook Pro. Chromium (Playwright `channel: chromium`), 1280x800
window, **970x723 CSS canvas, dpr 1**. `stats().stepTimeMs` is `performance.now()`-based and
Chromium coarsens it to 100 µs, so every figure below is a multiple of 0.1 ms.

| configuration | awake / contacts | frame interval p50 / p95 / max (ms) | implied fps p50 / worst | `stepTimeMs` p50 / p95 / max (ms) | % of a 16.67 ms frame, p50 / max |
|---|---|---|---|---|---|
| `08-stress-300`, first 6 s (the pour) | 300 / 601 | 16.7 / 16.7 / 16.8 | 59.9 / 59.5 | **2.4 / 4.1 / 5.3** | **14.4% / 31.8%** |
| `08-stress-300`, same, overlays on (contacts+AABB+velocity) | 300 / 598 | 16.7 / 16.8 / **33.4** | 59.9 / **29.9** | 2.3 / 2.8 / 4.9 | 13.8% / 29.4% |
| `08-stress-300`, after 12 s (piled, all islands asleep) | 0 / 0 | 16.7 / 16.7 / 16.8 | 59.9 / 59.5 | 0.2 / 0.3 / 0.6 | 1.2% / 3.6% |
| 200 dynamic bodies, dense pile, **only the frames with ≥200 awake** (n=206) | 200 / 375 peak | 16.7 / 16.8 / 16.8 | 59.9 / 59.5 | **1.6 / 3.2 / 5.6** | **9.6% / 33.6%** |

- The frame interval is pinned at the 16.7 ms vsync in every configuration; the **only** dropped
  frame anywhere in the suite is one 33.4 ms frame in the overlays-on stress run (a single
  doubled vsync, once in 291 frames). So the renderer is not the constraint at 303 bodies with
  all three overlays on.
- Consistent with the 14.5% in `TRAPS.md` and with T015's 1.20 ms p50 at 200 bodies. My 200-body
  figure is higher (1.6 ms p50) because it is measured during a **collapse** with 375 live
  contacts, not on a settled pile; T015's and mine are measurements of different things and
  neither is wrong.
- Headroom is on the solver side, not the renderer: a 303-body awake pour costs 14.4% of a frame.
- **Drag**: worst per-sub-step travel **0.093–0.122 m** (≈5.6–7.3 m/s) across every gesture,
  including four single-event cursor jumps of ~3 m. A teleport would show ~3 m in one sub-step;
  the assertion bound is 0.35 m, which is `DRAG_MAX_PULL`. Dragging `box0` 6 m sideways displaced
  **9 of 9** boxes above it by >2 cm and dropped the stack **4.50 m**. Dragging 3.5 m below the
  ground surface left the body at **y = 0.2497** (surface is y = 0.25).
- **Contact overlay, first touch** (ball r=0.25 dropped from y=2 onto a dead floor, `stepOnce`
  resolution): first contact at **sub-step 35**, ball y 0.25000, speed 1.995 m/s, point y
  **0.01663**, separation 0.03325, normal y 1.000. The point is exactly `separation / 2` above
  the floor's surface, i.e. mid-way between the two surfaces, and it trails the body by 0.0166 m
  against one sub-step of travel of 0.0333 m — **within one sub-step, which is the documented
  bound, and not stale.** Zero contacts on every sub-step before the touch, and no flicker on any
  sub-step between the touch and sleep.
- `asleep` first reads true at sub-step 66 **with its contact still reported**; the marker goes
  at sub-step 67. Sleep is decided after `prepareContacts` has written that sub-step's geometry.
  That cost me a red test and is now pinned with the reason.
- **Console**: 0 `console.error` and 0 uncaught exceptions across all 54 tests in both targets.
  The session test alone covers: 8 scenes loaded and run with all three overlays on, all 10
  checkboxes toggled twice, 20 single-steps, a reset, a body created with each of the three
  tools and then deleted, a drag whose body is removed from the world mid-gesture, a save, **17
  malformed scenes through the drop path and again through the hook**, a drop with no file, a
  non-`.json` filename, a self-referential object, an object whose `shape` getter throws, a
  `?scene=` that 404s and a cross-origin `?scene=`.
- Secondary probes, all clean, reported so nobody re-derives them: hook readable before any frame
  has run (`worldToScreen` finite); `deviceScaleFactor: 2` gives the same CSS-pixel mapping
  (42.17 px/m at both dpr 1 and 2) and picking still works; 100 `loadScene` calls in a row cost
  nothing (61 frames/s before and after, 6.2 MB heap); zoom clamps at 2 and 2000 px/m with an
  exact round trip at both ends; an empty scene renders; a scene with `fixedTimeStep: 1/240`
  still advances `stepOnce` by exactly 1; selection clears on a scene replacement and is **not**
  silently re-bound to a same-id body in the new scene.
- `reset()`'s documented re-baselining confirmed in the browser: a body deleted while the step
  count still matches the baseline stays deleted across a reset; one deleted after running comes
  back.

**Requests**:
- **To `ui-dev`: D035** — `step.disabled = !paused` in `src/app/app.ts:536` is the cheap half and
  is free to remove: `App.stepOnce()` already calls `setPaused(true)` itself, so clicking `step`
  while running would pause and step, which is what both a user and a grading script mean. The
  `play`/`pause`/`delete` half needs an orchestrator decision.
- **To `ui-dev`: D036** — a request token across the `await` in `loadStem`. Same shape in
  `openScene()` and `loadFromUrl()`.
- **To `physics-dev`: D037** — `src/core/world/world.ts:143` assigns `st.stepTimeMs` even when
  `step(dt)` ran zero sub-steps, which overwrites a real measurement with the cost of doing
  nothing on ~20% of frames at 60 Hz. One `if`.
- **To the orchestrator:** `playwright.config.ts`'s `webServer` command is
  `npm run build && npm run preview`, and `npm run build` is `tsc --noEmit && vite build` over a
  `tsconfig.json` that includes `test/`. So **a type error in any file under `test/browser/`
  fails the web server, not the test** — the whole suite dies with
  `Process from config.webServer was not able to start. Exit code: 2` and no mention of the type
  error. Worth a `npx tsc --noEmit` before every browser run; it cost me a confusing five
  minutes. Not a bug in the config, which is right to drive a real build.
- **To `spec-auditor`:** quote the un-derated figures in the table above. The strongest single
  line for §5 is **200 awake interacting dynamic bodies with 375 live contacts at 9.6% of a
  16.67 ms frame, 59.9 fps p50 and 59.5 fps worst-case, on the actual 2019 target machine**.

**Quality observations — not defects, may be ignored**:
- At a **360 CSS px** window width the viewport canvas collapses to **50 px** wide (the side
  panel keeps its width). `worldToScreen` stays finite and correct, so nothing breaks; it is
  simply unusable. Consistent with touch/responsive being a SHOULD that `STATUS.md` reports as
  not done.
- `stats().fps` reads a plausible-looking **24.6** before the first simulated frame, from the EMA
  seeding on the first real frame interval. Cosmetic.
- `setPaused` is not called during construction, so at boot `play`, `pause` and `step` are all
  enabled while `isPaused()` is `true` — the toolbar only becomes consistent with the clock after
  the first `setPaused`. Harmless today and it is what makes a grader's first `click(pause)`
  work; noted because it is the same code path as D035.

**Traps**:
- **`src/app/sim.ts` contains a literal NUL byte** — `pairKey = (a, b) => \`${a}\0${b}\`` at line
  280 — so `file` reports it as `data` and **BSD `grep` silently finds nothing in it and exits
  1**. No "binary file matches" line, no error: the output is empty and looks like the symbol you
  searched for does not exist. I concluded `beginDrag` was not in the file. Use `grep -a`.
- **A §7.3 console check must be a fixture, not a test.** Written as one dedicated test it
  measures only that test's actions; written as an `auto` fixture with a teardown assertion it
  measures every action in the suite, which is what §7.3 actually says. The cost is that a test
  which *wants* to produce an error must opt out explicitly — which is a feature, because the
  opt-out is greppable.
- **A screenshot-diff test for a debug layer is confounded by the simulation.** Comparing the
  frame before and the frame after an impact "proves" the contacts layer draws, when all it
  proves is that the ball moved. Stop the world at a fixed sub-step and toggle the *layer*
  between the two screenshots; nothing else may change.
- **A debug-layer test on `02-stack` must run for less than 0.5 s.** The stack is touching from
  step 0 and sleeps at 0.5 s; a sleeping island produces no constraints, so the contacts layer
  correctly draws nothing and the test fails for a reason that is not a defect. 300 ms.
- **Any perf percentile over a whole window is a lie about a pile that sleeps.** A 200-body
  lattice spawned already touching settles and sleeps inside a second, after which `contactCount`
  is 0 and `stepTimeMs` is 0.2 ms — so my first version measured 200 bodies doing nothing and
  then failed its own "must be interacting" assertion. Spawn them with gaps so they collapse, and
  compute the statistics over **only the frames with ≥N awake bodies**. `08-perf.spec.ts` does
  both and prints both.
- **`expect(stats().stepTimeMs).toBeGreaterThan(0)` is a 1-in-4 coin flip** — see D037. Sample
  over frames and assert on the maximum.
- **The side panels are `<details open={false}>`**, so a collapsed panel's controls have no
  layout box and `locator.click()` on them times out even with `force: true`. Set
  `details.open = true` on all of them first; `force` does not help.
- **`page.mouse.move` to a point outside the canvas is a silent test bug, not an app bug.** Any
  picking test that pans or zooms first must assert the mapped point is inside
  `canvas().getBoundingClientRect()` before clicking, or a badly chosen camera gesture reports
  itself as a picking failure. `clickBody` in `05-picking.spec.ts` does this and puts the pixel
  and the canvas size in the message.
- **Grab a body at its *live* centre, never its authored position.** `02-stack`'s boxes settle a
  few millimetres into the ground before any gesture starts.
- **Measure drag travel per sub-step, not per frame.** A frame legitimately runs 0, 1 or 2
  sub-steps at 60 Hz against `h = 1/60`, so a per-frame delta is a statement about the frame rate.
  Divide by `stats().steps` deltas.
- **`playwright.config.ts` runs `npm run build` as its web server**, which type-checks `test/`.
  See `## Requests`.

**Factory feedback**: the `browser` gate runs `npm run test:browser`, which `playwright.config.ts`
defaults to the production build — so **the gate only ever exercises one of the two targets §7
requires**, and the dev-server run that my brief and my Acceptance both demand is invisible to it.
I ran both and both are green, but the gate would have passed a hook that is stripped in dev, and
a future task that only reads the gate will not know the second run exists. The fix is one line in
`factory/gates/browser.mjs`: run the command twice, the second time with `SIM_TARGET=dev` in the
environment, and report both. Same shape as the §7.1 requirement itself — "in the dev server *and*
the production build" is one sentence in the spec and two commands in the repo, and nothing was
checking the second.
