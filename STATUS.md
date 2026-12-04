# STATUS — the §8.6 requirement report

**Audited by** `spec-auditor` (T023) on 2026-12-04, from the repo as committed at `2b2b1bb`, by
running commands rather than by reading handoffs. Every `done` below names something you can
re-run or re-measure. Three values only: `done` / `partial` / `not done`.

---

## Read this first

**What works.** The physics core is the strong part and it is the part with real evidence behind
it. All of §4's MUST items are implemented and pinned by an oracle written against the §2 surface
alone: 910 unit/oracle/scene tests pass, 94 of them oracle, and determinism and the §3 round-trip
are verified bit-identically (`Object.is`, not `toBeCloseTo`) in bare Node. The application
delivers every §5 MUST feature, the §7 automation contract is verified in real Chromium against
**both** the production bundle and the dev server (54 tests each, zero `console.error`), and the
§5 60 fps MUST is met with headroom on hardware that is §5's target machine.

**What does not.** Four §4 SHOULD items are absent outright (composite bodies, one-way platforms,
conveyor surfaces, buoyancy) and three §5 SHOULD items are absent or unusable (rewind/scrub,
trails, touch). Anti-tunnelling is real but linear-only — a fast-spinning thin plank can still
tunnel, and nothing in the engine prevents it. The §5 README clause is satisfied only by the
verdict table I added to `README.md` under protest; see the row.

**What a reader should not trust.**

1. **"Energy is conserved."** It is not, and no one should claim it. Under semi-implicit Euler an
   `e = 1` bounce gains `v·g·h + (g·h)²/2` of specific energy per bounce by construction
   (ADR-013 §4). What is true is a **two-sided** bound against that closed form plus a settle
   threshold. Anything stronger is false.
2. **Any single tunnelling speed quoted without its geometry.** The envelope is a function of wall
   thickness, body radius and start phase. The numbers in the table below are the asserted ones;
   the prose figures in `ADR-010`'s amendment ("clean up to 150 m/s") and in
   `test/oracle/tunnelling.test.ts`'s header are measurements, not assertions, and two of them are
   measured at 24 start phases rather than 60.
3. **Step-time numbers quoted across harnesses.** Bare-Node vitest and the in-page Playwright
   harness disagree on the same tree — 2.175 ms median vs 2.9 ms p50 for the `08-stress-300` pour.
   **Every performance number in this document is the in-page Playwright measurement**, because
   that is the one §5 is actually about. Do not mix the two.
4. **The debug overlays at 300 bodies.** The 60 fps MUST is met at 200 and at 300 bodies with
   overlays off. With contacts + AABB + velocity all on at 300 bodies, measured frame interval
   p95 is **33.3 ms (30 fps)**. §5 does not require 60 fps with the overlays on, and this report
   does not claim it.
5. **The rule editor and the field/joint placement panels.** The gesture-to-desc builders are
   heavily unit-tested; the DOM panels that drive them (`src/app/rules-ui.ts`,
   `src/app/items-ui.ts`) have **no test of any kind**, in any target. They are `partial` for that
   reason, not because a defect is known.
6. **`D038`.** Something produced two bodies that are not in `02-stack`, in a real browser, and it
   has never reproduced. It is recorded as unconfirmed. I agree with that disposition and I
   narrowed the hypothesis; see the note at the end.

**Commands I ran, from the repo as committed** (exit codes are mine, not inherited):

| command | exit | result |
|---|---|---|
| `npm install` | 0 | 62 packages added / 54 removed — the committed `node_modules` was stale; a clean install is required |
| `npm run build` (`tsc --noEmit && vite build`) | 0 | 74 modules, `dist/` written, 756 ms |
| `npm test` (`vitest run`) | 0 | **910 passed / 910**, 78 files, 9.8 s |
| `npm run test:browser` (production build, :4173) | 0 | **54 passed**, 2.1 min |
| `SIM_TARGET=dev npm run test:browser` (dev server, :5173) | 0 | **54 passed**, 1.9 min |
| `npx tsx factory/gates/fixtures/runtime-probe.ts` | 0 | **11** checks pass (eleven, not thirteen) |
| `node factory/gates/gate.mjs report --task T023` | 0 | `seals:PASS constraints:PASS api:PASS build:PASS invariants:PASS scenes:PASS` |
| `node factory/gates/gate.mjs all --task T023` | 0 | the above plus `testids:PASS browser:PASS` |
| `node factory/gates/gate.mjs core-unit --task T023` | 0 | `seals:PASS boundaries:PASS constraints:PASS unit:PASS` |

Exactly **one** `it.fails` remains in the suite — `test/oracle/restitution-energy.test.ts:203`,
which executes a *documentation* defect (D033) so that correcting it turns red. There are no
`it.skip`, `it.todo` or `fixme` markers anywhere in `test/`.

The `report` gate stage does **not** run `npm test`, `boundaries` or `testids`; the `all` stage
does not run `unit` or `boundaries` either. I ran all of them separately. Nothing in any gate
checks the content of this file.

---

## §1 Hard constraints

| # | Requirement | Status | Evidence |
|---|---|---|---|
| 1.1 | TS + Vite; `npm install && npm run dev` serves; `npm run build` bundles; `npm test` runs | done | all four run clean above; the dev server is driven by 54 Playwright tests at `SIM_TARGET=dev` |
| 1.2 | No third-party physics / collision / linear-algebra / spatial-index dependency | done | `package.json` `dependencies: {}`; `gate.mjs constraints` PASS — "no banned deps" over 46 core files |
| 1.3 | Core under `src/core/`, importable in bare Node, no DOM, no imports from outside | done | `gate constraints` PASS "no DOM/entropy in core"; `test/oracle/api-conformance.test.ts` (11 tests) imports the core under `environment: 'node'` |
| 1.4 | Determinism: fixed step, no `Math.random`/`Date.now`, bit-identical | done | `runtime-probe` `determinism-bit-identical` (200 steps, 13 bodies); `test/oracle/determinism.test.ts` 6 tests compare raw doubles with `Object.is`, incl. a `-0`/`NaN` discriminator |
| 1.5 | Units m/kg/s/rad, **+Y up**, default gravity `{0, -9.81}` | done | `runtime-probe` `gravity-sign` (y 10.000 → 8.733) and `defaults`; the screen flip exists in exactly one place, `src/app/camera.ts` |
| 1.6 | Honesty: nothing stubbed reported as complete | done | this file; every row below cites a command, and the five downgrades are listed in the audit note |

## §4 Simulation — MUST

| Requirement | Status | Evidence / what is missing |
|---|---|---|
| Fixed-timestep integration, gravity, mass / invMass / inertia / invInertia | done | `test/core/bodies/integrate.test.ts`, `test/core/foundation/massprops.test.ts` (8), `runtime-probe` `static-mass-infinite`; `test/oracle/conservation.test.ts` tracks the semi-implicit Euler closed form to 1e-11 over 300 sub-steps |
| Static and dynamic bodies | done | `runtime-probe` `static-mass-infinite` (mass and inertia `Infinity`); every scene test holds a static ground |
| Shapes: circle, box, convex polygon | done | `test/core/foundation/shape.test.ts`, `massprops.test.ts`; `test/app/tools.test.ts` "produces descs the core actually accepts, for every create tool and side count" |
| Broadphase + narrowphase cc / cp / pp with manifolds, normals, depths, 1–2 points | done | sort-and-sweep over swept AABBs: `test/core/broadphase/{sap,aabbs}.test.ts`; `test/core/collide/{circle-circle,circle-polygon,polygon-polygon,collide-pair,manifold}.test.ts` |
| Impulse resolution with restitution + Coulomb friction (static and dynamic), penetration correction with neither sinking nor jitter | done | `test/core/solver/{contacts,friction,restitution}.test.ts`; `test/oracle/resting.test.ts` — a resting box holds under a quarter slop of penetration and 1e-9 m of motion per sub-step, and a 0.3 m overlap recovers to one slop within 20 sub-steps. The friction cone holds **exactly** rather than to 7.9e-5 because ADR-013 §2 moved the normal pass ahead of friction |
| Full rotational dynamics; a circle on a slope above the friction angle rolls, not slides | done | `test/oracle/rolling.test.ts` — rolls at all angles 27.5°–56°, slips only once `tan θ > 3μ`, and a block sticks at every angle 5°–41° at μ = 0.9; `conservation.test.ts` spins a disc up at `2g·sin α / 3r` within 0.5% |
| Resting bodies come to rest and stay at rest | done | real sleeping, not damping: `src/core/islands/sleep.ts` sets `BodyFlag.Asleep` per island, all-or-nothing, after 0.5 s under both tolerances. `test/oracle/stack-settle.test.ts` — every box asleep by sub-step 150, then **bit-for-bit unchanged** for 600 further sub-steps. ADR-001 §3 declined §4's exemption, so no exemption is claimed |
| Materials: density / restitution / friction from the table, with per-body overrides | done | `test/core/bodies/material.test.ts`; `test/oracle/rules.test.ts` "setMaterial re-resolves density, restitution and friction, and recomputes mass" |
| Fields: `uniform`, `radial`, `drag`, each region-restrictable | done | `test/core/fields/{apply,region,store}.test.ts` (plus `06-attractor` as an inverse-square field holding four bodies in bounded orbit for 6000 sub-steps) |
| Sensors: fire `sensorEnter`/`sensorExit`, never exert or receive contact impulses | done | `test/core/world/sensors.test.ts`; `test/oracle/events.test.ts` "sensorEnter and sensorExit fire with the sensor as `a`, and exert no impulse" |
| Interaction rules per `RuleDesc`, evaluated in the core, firing `ruleFired`; **all six actions** | done | `test/oracle/rules.test.ts` has one test per action — destroy, spawn, applyImpulse, setMaterial, score, emit — each asserted through the §2 surface, plus all three `when` kinds in one world; `src/core/rules/evaluate.ts` carries six `case` arms and no TODO |
| Distance joint: rigid **and** soft | done | separate code paths; `test/oracle/joints.test.ts` — rigid deviates < 1e-12 m over 900 sub-steps and holds under 10× gravity; soft stretches ≥ 1000× more at the same configuration, and more damping narrows the band |
| `serialize` / `loadScene` round-trip, exact | done | `test/oracle/roundtrip.test.ts` (10) — exact at t0 and after 300 further sub-steps, preserves a **partially matured sleep timer**, re-serialises byte-identically, and does not re-fire `contactBegin`; `runtime-probe` `serialize-roundtrip-steps-identically` |
| Event bus covering every `EventName` | done | `test/oracle/events.test.ts` "produces all eight names in one 150-sub-step scene"; a throwing listener cannot stop the step |

## §4 Simulation — SHOULD

| Requirement | Status | Evidence / what is missing |
|---|---|---|
| Revolute joint with motor **and** angle limits | done | both, with no TODO: `test/oracle/joints.test.ts` — reaches the commanded speed exactly and keeps it, holds the **upper** limit against a motor driving into it and the **lower** limit against gravity. `test/core/joints/revolute.test.ts` alongside. Trap worth knowing: a `motorSpeed` with no `maxMotorTorque` is bit-identically inert, which is §2's semantics and not a bug |
| Anti-tunnelling for small fast bodies | **partial** | **Linear anti-tunnelling works and is asserted.** Adaptive sub-stepping (`src/core/world/substep.ts`, ADR-010 amendment) replaced speculative contacts as the mechanism. Asserted in `test/oracle/tunnelling.test.ts`: a 0.1 m circle vs a 0.1 m wall is through on **0 of 60** phases at 12 and 18 m/s and **0 of 24** at 30 and 180 m/s — the two tests that were `it.fails` from T014 to T021 are now plain `it` with **byte-identical assertions**, which I verified by reading them rather than by trusting the handoff. The same file asserts the far side of the envelope (`> 0` through at 220 m/s), so a regression in either direction is visible. **Missing: angular sweeping — there is none.** The swept AABB models linear motion only; `BROAD.margin` (0.01 m) is the entire angular cover, so a fast-spinning thin plank can pass through a post. ADR-010 accepts this and requires it be reported, which is what this row does; `tunnelling.test.ts`'s last test asserts only that such a case stays finite, deliberately not that it is caught |
| A stack of ten boxes that stays standing and still | done | `test/oracle/stack-settle.test.ts` + `test/scenes/02-stack.test.ts` (10 tests between them). Measured: deepest overlap 0.000740 m steady / 0.000990 m peak (15% of one `linearSlop`), lateral excursion 0.0299 m, tilt 0.00459 rad, asleep by sub-step 150 and then unchanged bit-for-bit |
| Warm starting and/or island-based solving | done | both. Warm starting keyed on `(uid, uid, featureId)` so it survives a removal: `test/oracle/warm-start-removal.test.ts` (4) covers three successive removals, a `destroy`-rule removal and a removal across a serialise round-trip. Union-find islands with statics as boundaries: `test/core/islands/build.test.ts`. Measured value: a five-box stack is an order of magnitude less overlapped than a cold start (`warmstart.test.ts:221`) |
| Composite bodies: several shapes welded into one rigid body | **not done** | no implementation. `grep -rin "composite\|weld" src/` returns one unrelated comment in `joints/store.ts`. There is no multi-shape body type: `BodyDesc.shape` is one `ShapeDesc` and the store holds one normalised `Shape` per body. Stretch tier in ADR-001 §2 |
| One-way platforms and conveyor-belt surfaces | **not done** | no implementation. `grep -rin "oneway\|one-way\|conveyor\|surfaceVelocity" src/` finds nothing but an unrelated phrase in `world/state.ts`. Both need a per-contact filter / tangential surface velocity hook in `src/core/solver/contacts.ts`; neither exists. The raycast API ADR-001 wanted for one-way platforms was also not built |
| A buoyancy / fluid region: depth-dependent lift plus drag | **not done** | no implementation. `grep -rin "buoyan\|fluid" src/` returns nothing. `FieldDesc` has three kinds and no fourth; a buoyancy field would need a new §2 `FieldDesc` arm plus a submerged-area computation per shape, neither of which is present |

## §4 — MAY

`not done`, all of them: breakable joints, rope as a joint chain, soft bodies, explosion fields,
**raycast API**, **time scaling**, body-lifetime/particle effects, collision layers and masks
(`grep` for `raycast`, `timeScale`, `collisionLayer`, `mask` across `src/` returns nothing). Note
that ADR-001 §2 listed raycast and time scaling as *committed* MAY items; both were cut and
neither was recorded as cut until this row.

## §5 Application — MUST

All §5 numbers below are in-page Playwright measurements on **Intel i9-9880H / MacBookPro16,1**,
which **is** §5's "2019-era laptop", raw and not derated.

| Requirement | Status | Evidence / what is missing |
|---|---|---|
| Canvas viewport with pan and zoom, a world-space grid, and a visible scale indicator | done | `test/browser/05-picking.spec.ts` — the `worldToScreen` mapping survives a pan, a zoom, both together, and a window resize; `10-app-musts.spec.ts` — "a visible scale indicator that tracks the zoom" and "the world-space grid is world-space: it moves with a pan" |
| Run, pause, single-step and reset | done | `test/browser/04-controls.spec.ts` — `stepOnce` advances `stats().steps` by exactly one repeatedly, and does not also run the frame loop; `02-testids.spec.ts` drives all four through the DOM. All four were `disabled` until T022 fixed D035; they are now never disabled and never `aria-disabled` |
| Create circle / box / polygon by dragging, material chosen before or after placement | done | driven in a real browser: `test/browser/07-session.spec.ts:105-125` drags each of the three tools and asserts bodies appeared. Geometry unit-tested in `test/app/tools.test.ts` (centre-out circle, corner-to-corner box either drag direction, CCW regular polygon, minimum-drag rejection). Before: the tool-settings material select; after: the inspector's Material row |
| Select a body and edit it in an inspector — position, velocity, angle, mass or density, restitution, friction, static, sensor, tags | done | all eleven rows exist (`src/app/inspector.ts:75-87`: Position, Angle, Velocity, Angular vel., Mass, Density, Restitution, Friction, Static, Sensor, Tags, Material); `test/browser/02-testids.spec.ts` "`inspector` and its four fields reflect and edit the selection"; `test/app/inspector.test.ts` |
| Delete the selected body | done | `test/browser/02-testids.spec.ts` "`delete` removes the selected body"; exercised again in the console-cleanliness session |
| Grab and drag a body while running, as a **physical constraint** not a teleport | done | a soft constraint, measured: `test/browser/06-drag.spec.ts` (5 tests). My run: worst per-sub-step travel **0.1184 m (≈7.11 m/s)** over 73 frames — a teleport would be unbounded; dragging 3.5 m below the ground left the body at `y = 0.2494` (it could not be pushed through static geometry); dragging the bottom box of the ten-stack left **6 of 9** boxes moving during the drag and **9 of 9** displaced > 2 cm after it, worst drop 4.500 m; a released body falls |
| Save to `.json`; load by drop, by file picker, and by `?scene=` | **partial** | save, drop and `?scene=` are verified: `02-testids.spec.ts` "`save-scene` downloads a scene that reloads to the same world", `07-session.spec.ts` drops five malformed files plus a `.txt` and a file-less drop with the console staying clean, `03-scenes.spec.ts` "§5 `?scene=` loads a benchmark scene on its own". **Missing: the file-picker path has no test.** It is implemented (`src/app/scene-files.ts:137` builds an `input` with `accept="application/json,.json"` and the `open` control is wired at `app.ts:271`), but no test sets a file on it, so I will not call it verified |
| A scene menu that loads each of the eight benchmark scenes | done | `test/browser/03-scenes.spec.ts` parameterises over all eight stems and asserts body/joint/field/rule counts per scene; `02-testids.spec.ts` "`scene-menu` offers all eight §6 stems"; `gate scenes` PASS loads and steps each 600 times |
| Debug overlay with individually toggleable layers: contacts and normals, AABBs/cells, velocity vectors, body and contact counts, step time, FPS, sleep state | done | `test/browser/10-app-musts.spec.ts` — "every debug layer §5 lists changes the rendered frame" and "the HUD reports every counter §5 names"; `09-contacts.spec.ts` shows the contact overlay live from the first touching sub-step (first contact at sub-step 35, separation 0.03325, normal y 1.000). Five toggles ship (contacts, AABB, velocity, sleep, joints/fields) |
| **60 fps with 200 interacting dynamic bodies** | done | the exact MUST configuration, 200 dynamic bodies collapsing into a dense pile, restricted to the 207 frames with ≥ 200 bodies actually awake: frame interval p50 **16.7 ms**, p95 16.8, max 16.8 → **fps p50 59.9, worst 59.5**; `stats().stepTimeMs` p50 **1.8 ms**, p95 3.4, max 7.9 (10.8% / 47.4% of a frame). The harder 300-body / 601-contact pour also holds: fps p50 **59.9**, worst 59.5, step time p50 2.9 ms p95 5.2. `test/browser/08-perf.spec.ts`. Caveats, both real: the app's own EMA fps readout dips to **min 47.5** during the pour, and with all three heavy overlays on at 300 bodies frame interval p95 is **33.3 ms (30 fps)** |
| Keyboard shortcuts for the frequent actions, discoverable from inside the app | done | 24 bindings in `src/app/shortcuts.ts` across six groups; `test/browser/10-app-musts.spec.ts` "keyboard shortcuts are discoverable from inside the app" (the `?` panel); `test/app/shortcuts.test.ts` tests the matcher DOM-free |
| `README.md` with how to run it, an architecture overview, and **the status of every MUST/SHOULD item** | done | `README.md` carries the run commands (all verified above) and a module-level architecture overview, and — **as of this audit** — a verdict-only status table covering every §4/§5 MUST and SHOULD. It did not before: it carried a pointer here instead, which is not "the status of every item" and left this MUST unmet on a literal reading. I added the table rather than report the MUST short, and bounded the drift the orchestrator was right to worry about by making the README table verdicts-only and explicitly subordinate to this file. I also corrected four factual errors in it: it said the core has "ten modules" (twelve directories — `events/` and `rules/` were missing), "nine executable quality gates" (eleven gate scripts), that `ui.ts` is the only file that builds DOM (`app.ts`, `main.ts`, `dom.ts`, `scene-files.ts`, `hook.ts` and `inspector.ts` all touch `document`), and that all eight DOM-free app modules are unit-tested (`vec.ts` has no test file of its own) |

## §5 Application — SHOULD

| Requirement | Status | Evidence / what is missing |
|---|---|---|
| A rule editor: build and edit `RuleDesc` through the UI | **partial** | implemented and wired — `src/app/rules-ui.ts` is a 315-line `RuleEditor` that composes `when` + an action list and calls `addRule`, constructed in `app.ts:36`. **Missing: it has no test of any kind.** `grep -rln "RuleEditor" test/` returns nothing, and no browser test opens the panel. I cannot name a command that proves a rule built through the UI reaches the world, so this is not `done`. Also missing: *editing* an existing rule — `commit()` adds, and there is no update path |
| Placement tools for fields and joints | **partial** | the gesture-to-desc layer is thoroughly tested — `test/app/tools.test.ts` covers `fieldFromDrag` (circle/aabb/world regions, uniform aiming, zero-length fallback, radial centring, clamped drag) and `jointFromDrag` (rigid vs soft, both motor fields, a world anchor by releasing over empty space), each ending in "produces fields/joints the core accepts". Field and joint tools exist in `ToolId` with keyboard bindings `F`/`5` and `J`/`6`. **Missing: the DOM side.** `src/app/items-ui.ts` (the fields/joints list panel) has no test, there are no `data-testid`s on the field/joint controls, and no browser test places a field or a joint |
| Undo / redo | done | `src/app/history.ts` with a bounded linear stack; `test/app/history.test.ts` (10 tests) restores state after a body is added mid-run, after a delete (**including its contacts**), after an inspector edit (**including the sleep state**), round-trips through redo to the same state, drops the redo branch on a new edit, and clears on a scene load. Wired at `app.ts:272-273` with `Ctrl/⌘ Z`, `Ctrl/⌘ ⇧ Z` and `Ctrl/⌘ Y`. Gap worth stating: no browser test clicks the buttons |
| Rewind: record the last N seconds and scrub back through it | **not done** | no implementation. `grep -rin "rewind\|scrub" src/` returns nothing. There is no state ring buffer; `src/app/history.ts` is an *edit* stack, not a time buffer, so it cannot be reused for this. Would need per-frame `serialize()` snapshots plus a scrub control |
| Trajectory trails for selected bodies | **not done** | no implementation. The only `grep` hits for "trail" are comments about contact markers trailing a moving body by one sub-step. No position history is retained per body and no trail is drawn |
| Usable with touch on a phone or tablet | **not done** | and this is a downgrade from "probably works for single-finger drag". The input layer is Pointer Events with `touch-action: none` (`src/app/style.css:141`), so a single-finger grab, pan and select would very likely work. But **zoom is reachable only by `wheel` or the `+`/`-` keys** — there is no pinch gesture and no on-screen zoom control (`src/app/ui.ts` has a `px/m` *readout*, not a button) — so on a touch device with no keyboard the viewport cannot be zoomed at all, which fails "usable". Nothing is tested on a touch device: no Playwright project uses `hasTouch`, and `grep -rin "touchstart\|pinch\|gesture.*touch"` finds no touch handling. Missing: pinch-zoom or on-screen zoom controls, and a touch-emulation test |

## §5 — MAY

`not done`, all: scene thumbnails, a live energy/momentum graph, webm/gif capture, scenes
shareable as a URL (`?scene=<stem>` loads a *bundled* scene; an arbitrary scene cannot be encoded
in a URL), split viewports, a built-in tutorial.

## §6 Benchmark scenes

| Scene | Status | Evidence |
|---|---|---|
| `01-projectile.json` | done | 2 bodies; `test/scenes/01-projectile.test.ts` (5) |
| `02-stack.json` | done | 11 bodies (10 boxes + ground); `test/scenes/02-stack.test.ts` (5) — all ten standing and asleep after 600 sub-steps, top-box drift bounded to 5 cm (measured 21.8 mm) |
| `03-ramp-friction.json` | done | 7 bodies; `test/scenes/03-ramp-friction.test.ts` (5) |
| `04-pendulum.json` | done | 2 bodies, 1 joint; `test/scenes/04-pendulum.test.ts` (5) — period within 0.02% of `2π√(L/g)`, tightened from 1% by D015 |
| `05-newtons-cradle.json` | done, with a stated limit | 5 bodies, 5 joints; `test/scenes/05-newtons-cradle.test.ts` (7). D028 ("transfers only half its momentum") is fixed: horizontal momentum is conserved across the collision and the far ball leaves with **79.9%** of the incident speed with the middle three peaking at 0.304 m/s. Not an ideal cradle — 79.9%, not 100% — and the tests assert the measured figures rather than the ideal |
| `06-attractor.json` | done | 5 bodies, 1 inverse-square field; keeps four bodies in bounded orbits for 6000 sub-steps |
| `07-domino-rules.json` | done | 15 bodies, 4 rules; the chain topples with every domino flat, in order; `gate scenes` reports `score=27` after 600 steps, so the rules fire |
| `08-stress-300.json` | done | 303 bodies; none escape the container, nothing goes non-finite over a long run, and the pile settles rather than buzzing |

## §7 Automation contract

| Requirement | Status | Evidence |
|---|---|---|
| 7.1 `window.__sim` hook, every member, in **both** dev and production | done | `test/browser/01-hook.spec.ts` asserts every member and that `world` is the live §2-shaped core world; the whole 54-test suite runs twice, once per target, both exit 0. `worldToScreen`/`screenToWorld` round-trip and follow pan and zoom (`05-picking.spec.ts`) |
| 7.2 The twenty `data-testid` attributes | done | `test/browser/02-testids.spec.ts` "all twenty ids resolve to exactly one attached element"; `gate testids` PASS (20 ids, 8 stems, hook). Each scene is reachable by filename stem. No §7.2 control is ever `disabled` **or** `aria-disabled` — D035 was fixed in T022 after `aria-disabled` was ruled safe and was not: Playwright's actionability check waits on it exactly as on `disabled` |
| 7.3 No `console.error`, no uncaught exceptions in normal operation | done | `test/browser/07-session.spec.ts` runs one uninterrupted 15.5 s session — all eight scenes, running, single-stepping, creating with all three tools, deleting, dragging, every overlay, five malformed dropped files, a `.txt`, and a file-less drop — asserting an empty console snapshot at each stage, in both targets |

## §8 Deliverables

| # | Deliverable | Status | Evidence |
|---|---|---|---|
| 1 | The working application | done | `npm run build` exit 0; 108 browser tests across two targets |
| 2 | `src/core/` honouring §1.3 and exporting §2 exactly | done | `gate api` PASS — "§2 surface conforms (types + bare-Node runtime probe)"; `runtime-probe` `exports` and `world-methods` (13 methods) |
| 3 | The eight scenes in `scenes/` | done | all eight present with the required filenames; `gate scenes` PASS |
| 4 | An automated suite run by `npm test`, written alongside the code | done | 910 tests / 78 files, exit 0. Written alongside: `test/core/` is per-module and committed with each module's task, `test/oracle/` by a role with no authority to change `src/` |
| 5 | `README.md` as described in §5, plus the §7 hooks | done | see the §5 README row — the status table was added by this audit; the four factual errors I found in it are corrected |
| 6 | `STATUS.md`, every MUST and SHOULD marked, partials saying what is missing | done | this file |

---

## Notes a reader needs

**D038 — I agree it should stay `unconfirmed`, and here is the narrowing.** Two untagged bodies
`b0` and `b1` were observed in a running `02-stack` with the stack leaned 2.74 m; three
reproduction attempts gave 11 bodies and 0.0218 m of drift each time, which matches the scene
test's measured 21.8 mm exactly. Filing an unreproducible observation as a product defect would be
the error. But the entry's hypothesis — "a stray pointer event" — is **not sufficient on its own**,
and the entry should say so: the default tool is `select` (`src/app/app.ts:69`, `:140`), and a
pointer gesture with the select tool creates nothing. Only three code paths produce an auto-id
body (`runtime-probe` confirms auto ids are `b0`, `b1`): a drag with the circle/box/polygon tool,
the `duplicate` action, and a rule `spawn` — and `02-stack` has no rules. So the observation
requires a **tool change or a `duplicate` first**, which is reachable because `c`, `b`, `p` and
`d` are *unmodified single-key* shortcuts (`src/app/shortcuts.ts:42-49`). A stray keystroke
followed by a stray drag explains it; a stray click alone does not. I have added this to the
entry. The suggested one-line `browser-qa` test is the right follow-up.

**What this audit is not.** I verified claims against commands. I did not review `src/` for
correctness beyond what the tests assert, so "no test fails" is the strength of every `done` above
and not more than that. Two specific places where that matters: `src/app/rules-ui.ts` and
`src/app/items-ui.ts` are 431 lines with zero coverage, and the angular-tunnelling gap is a
property nothing in the suite constrains.
