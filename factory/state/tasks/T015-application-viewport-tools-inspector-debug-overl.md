---
id: T015
title: Application: viewport, tools, inspector, debug overlay, scene IO, test hooks
stage: app-impl
owner: ui-dev
status: ready
attempt: 1
base: 6705f1e24c8cd5897d40cfd15a0fb841faf20317
budget: 3
allowed:
  - src/app/**
  - index.html
  - test/app/**
forbidden: []
depends_on:
  - T012
contracts: []
---

## Brief

Build the application: everything above the core API. `SPEC.md` §5 and §7 in full are your
specification — read both completely before starting, then `src/core/index.ts` for the API you are
consuming, then `factory/state/TRAPS.md`.

You never edit `src/core/**`. If the core is missing something, write it under `## Requests`. One
stray import from core into the UI fails the `constraints` gate for everybody.

### Stack

Vanilla TypeScript, Canvas2D, no framework — `factory/decisions/ADR-001-stack-and-scope.md` gives
the reasoning. **`package.json` `dependencies` must stay empty**; the `constraints` gate enforces
it. Dev dependencies are unrestricted but anything you add must land in `devDependencies`.

### §7 is a literal contract, graded by a script that knows nothing about your design

- **Twenty exact `data-testid` strings** (§7.2): `play`, `pause`, `step`, `reset`, `scene-menu`,
  `tool-circle`, `tool-box`, `tool-polygon`, `tool-select`, `delete`, `inspector`,
  `inspector-mass`, `inspector-restitution`, `inspector-friction`, `inspector-static`,
  `save-scene`, `debug-hud`, `debug-toggle-contacts`, `debug-toggle-aabb`,
  `debug-toggle-velocity`. The `testids` gate scans for all twenty plus the eight scene stems.
- **`window.__sim` mounted as soon as the app is interactive, in dev AND in the production
  build**, with the §7.1 shape exactly. `world` must be the live core world object, not a copy.
  Hooks stripped by a production build is a real and easy mistake — check `npm run build` output.
- **`worldToScreen` must reflect current pan and zoom, relative to the canvas element's
  top-left corner.** A script uses it to put the mouse on a specific body, so an offset error
  here breaks every interaction test downstream. `screenToWorld` must be its exact inverse; test
  the round-trip.
- **Zero `console.error` and no uncaught exceptions** during normal operation (§7.3) — loading
  every scene, running, dragging, toggling every overlay. Guard every `JSON.parse` of
  user-supplied scene data and surface failures in the UI, never the console. Leave no diagnostic
  logging in.
- Each scene must be reachable from `scene-menu` **by its filename stem** (e.g. `02-stack`).

### The two requirements most often faked

1. **The mouse drag must be a physical constraint, not a position assignment** (§5 MUST). Build it
   as a soft `revolute` joint through the §2 API from the grab point — `joints.md` says no new
   joint kind is needed. The dragged body must still collide and shove others: the test is whether
   dragging a box at the bottom of a stack can push the stack over. `browser-qa` will assert both
   that other bodies' velocities changed *and* that the dragged body's per-step position delta
   stays physically plausible, so a teleport will fail even though it looks right on screen.
2. **Sleeping bodies must wake when you grab them.** Every §2 mutation aimed at a body needs a
   wake (ADR-006, D007). An inspector edit, a delete, a drag — if you skip it, the body ignores
   you and it reads as "physics is broken".

### Frame and performance

World space is +Y up; screen space is +Y down. **Put the flip in exactly one place — the camera
transform — and never compensate ad hoc in a draw call**, or `worldToScreen` and the rendering
will disagree and the automation will land the mouse in the wrong place.

60 fps with 200 dynamic bodies (§5 MUST). Canvas2D reaches it if you avoid per-body state churn:
batch by shape, hoist `save`/`restore` and style changes out of loops, allocate nothing per body
per frame, and draw the grid analytically from the visible world rect rather than iterating the
world. Measure against `08-stress-300`, not by guessing.

Decouple render rate from the fixed step: accumulate real elapsed time and run whole fixed
sub-steps, with a clamp on sub-steps per frame so a backgrounded tab cannot produce a
thousand-step catch-up spike. Pass **`clock: () => performance.now()`** into
`createWorld`/`loadScene` or the §5 MUST step-time overlay reads 0 — the core never reads a clock
(ADR-012) and the app is the caller that must supply one.

### Scope

All of §5 MUST. From §5 SHOULD, committed per ADR-001: a **rule editor** (§4 calls rules
first-class, so building `RuleDesc` through the UI rather than hand-edited JSON is in scope),
**undo/redo**, and **field & joint placement tools**. Stretch, only if the rest is solid: rewind
scrubbing, trajectory trails, touch support. Do not start a stretch item while any MUST is
incomplete — and say in your handoff exactly which SHOULD items you did and did not reach, because
`spec-auditor` will verify every claim by running it.

Keyboard shortcuts for the frequent actions, **discoverable from inside the app** (§5 MUST) — a
help panel or overlay, not just a README list.

### Tests

`test/app/**`: camera round-trip (`worldToScreen`/`screenToWorld` inverse under pan and zoom),
scene-file parsing and validation including malformed input, the tool state machine, inspector
round-trip through the core API, keyboard mapping. Anything needing a real browser belongs to
`browser-qa` — do not write browser automation yourself.

### This machine is the §5 target hardware

`machdep.cpu.brand_string` is `Intel(R) Core(TM) i9-9880H`, `hw.model` is `MacBookPro16,1` — a
2019 16-inch MacBook Pro, which is exactly §5's "2019-era laptop". **Report measured frame and
step times raw; do not derate them.** T016 assumed Apple silicon and applied a 3.5x derate that
its gate had to undo. The solver currently costs 14.5% of a 16.67 ms frame at 200 bodies on a
dense pile, un-derated, so the §5 60 fps MUST has real headroom — but it is yours to spend.

## Acceptance

- [ ] `node factory/gates/gate.mjs app-impl --task T015` exits 0 — includes `testids` and a full
      `npm run build`
- [ ] All twenty §7.2 `data-testid`s present with exactly those spellings
- [ ] `window.__sim` has every §7.1 member, `version === 1`, in dev **and** in the built bundle
- [ ] `worldToScreen`/`screenToWorld` are exact inverses under pan and zoom — tested
- [ ] Every §5 MUST implemented: viewport pan/zoom + grid + scale indicator; run/pause/step/reset;
      create circle/box/polygon by dragging with material selection; select + inspect + edit every
      listed property; delete; **drag as a physical constraint while running**; save + load by
      drop, picker and `?scene=`; scene menu with all eight stems; debug overlay with every listed
      layer individually toggleable; keyboard shortcuts discoverable in-app
- [ ] Zero `console.error` in normal operation, including malformed scene JSON
- [ ] A clock is injected so `stepTimeMs` in the overlay is real
- [ ] `dependencies` in `package.json` still empty
- [ ] Your handoff states, per §5 SHOULD item, done / partial / not done — `spec-auditor` will
      check each claim by running it
