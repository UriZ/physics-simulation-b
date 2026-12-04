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
