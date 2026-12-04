# 2D Physics Sandbox

A single-page web app for building, running and playing with 2D rigid-body physics scenes. The
simulation is written from scratch — no physics, collision, linear-algebra or spatial-index library
— and runs headless in plain Node as well as in the browser.

> **Status:** [`STATUS.md`](STATUS.md) is the itemised, independently audited report of every MUST
> and SHOULD requirement. It is written and verified by a role that did not build the thing, by
> running commands rather than reading handoffs. Where this file and `STATUS.md` disagree,
> `STATUS.md` is the one that was checked.

## Running it

```bash
npm install
npm run dev            # dev server on http://localhost:5173
npm run build          # static bundle into dist/
npm run preview        # serve the built bundle on http://localhost:4173
npm test               # unit + oracle + scene suites (vitest)
npm run test:browser   # SPEC §7 automation contract, in real Chromium (Playwright)
npm run typecheck
```

Node 22. Target browser is current Chrome. **There are zero runtime dependencies** —
`package.json` `dependencies` is `{}`, and a gate fails the build if that ever changes.

### Loading a scene

- the **scene menu**, which lists the eight benchmark scenes by filename stem
- **drag** a `.json` file onto the viewport, or pick one with the file button
- **`?scene=<stem>`** in the URL — e.g. `http://localhost:5173/?scene=02-stack`

## Architecture

Two halves with a hard, mechanically enforced boundary.

### `src/core/` — the simulation

Pure TypeScript, no DOM, no clock, no entropy except a seeded PRNG. It imports nothing from outside
itself and runs under bare Node; a gate greps for every browser global and for `Math.random`,
`Date.now` and `performance.now` on every change. The public surface is `src/core/index.ts` and is
exactly `SPEC.md` §2.

Twelve directories, in dependency order (`events/` is the §2 event bus and `rules/` the §4 rule
evaluator; `world/` drives both):

| | |
|---|---|
| `math/` | `Vec2`, rotations, AABBs, and `rng.ts` — mulberry32, integer ops only, the only entropy in the core |
| `shapes/` | the normalised internal `Shape` (a §2 `box` becomes a CCW polygon) and closed-form mass properties |
| `bodies/` | the body store: struct-of-arrays, index-addressed, **index order is creation order** — which is what makes `bodies()` stable and the §3 round-trip reachable. Material resolution and integration live here |
| `broadphase/` | sort-and-sweep over swept AABBs, emitting pairs **re-sorted into ascending `(a, b)`** so contact solve order never depends on body positions |
| `collide/` | the narrowphase — pure geometry, no world state. SAT with incident-edge clipping, manifolds carrying a signed separation and stable feature ids for warm starting |
| `islands/` | union-find connectivity, per-island all-or-nothing sleep. Statics are boundaries, not members |
| `joints/` | distance (rigid **and** soft, separate code paths) and revolute with motor and limits |
| `fields/` | `uniform`, `radial` and `drag`, each restrictable to a region. Fields never wake a sleeper — a world-sized drag field would otherwise keep every body awake forever |
| `solver/` | sequential impulses: biased sweeps → relax sweeps → restitution, with warm starting keyed on `(uid, uid, featureId)` so it survives a body being removed |
| `world/` | the 17-step sub-step pipeline, the event bus, sensors, rules, and `serialize`/`loadScene` |

Determinism is a design property, not a review finding. Every ordering the result depends on —
body iteration, pair order, contact solve order, island numbering, event dispatch — is named in
[`factory/decisions/ADR-004`](factory/decisions/ADR-004-determinism-and-ordering.md) and asserted
by an oracle that compares raw doubles with `Object.is`, not `toBeCloseTo`.

### `src/app/` — the application

Vanilla TypeScript and Canvas2D, no framework. Nineteen modules, and the split is by what each one
is allowed to touch: `sim.ts` owns the world and the injected clock, `render.ts` is the only file
that touches a canvas, `ui.ts` and `dom.ts` build the panel markup, and `hook.ts` is `SPEC.md`
§7.1 verbatim. Six of the eight DOM-free modules — `camera`, `geom`, `tools`, `scene-io`,
`shortcuts`, `history` — have their own bare-Node unit tests; `materials` is covered through
`tools.test.ts` and `vec` only indirectly.

The +Y-up world to +Y-down screen flip lives in exactly one place, the camera transform, so
`worldToScreen` and the renderer cannot disagree.

### Tests

| | |
|---|---|
| `test/core/` | per-module unit tests, written by each module's implementer |
| `test/oracle/` | the physics oracle — determinism, conservation, round-trip exactness, resting, rolling, sleep integrity, tunnelling. Written against the §2 surface only, by a role with no authority to change the implementation |
| `test/scenes/` | one behavioural assertion per benchmark scene, proving each demonstrates the phenomenon its name claims |
| `test/app/` | the DOM-free application logic |
| `test/browser/` | the §7 automation contract, driven in real Chromium |

## Keyboard shortcuts

Press **`?`** in the app for the full list — §5 requires them to be discoverable from inside the
app, so the in-app panel is authoritative rather than this table.

## How this was built

This repository contains an **agent factory** under [`factory/`](factory/README.md): nine
specialist roles, file-based state, and eleven executable quality gates. The simulator was built
through it rather than by hand.

- [`factory/DESIGN.md`](factory/DESIGN.md) — why it is shaped this way, what was taken from the
  factories it was modelled on, and what was deliberately left out.
- [`factory/JOURNAL.md`](factory/JOURNAL.md) — how the work actually flowed, including every
  mistake.
- [`factory/CHANGELOG.md`](factory/CHANGELOG.md) — every change made to the factory mid-build and
  the handoff that prompted it.
- [`factory/state/TRAPS.md`](factory/state/TRAPS.md) — the accumulated list of things that
  misled someone, with corrections where a later agent disproved an earlier claim.

## Requirement status

**[`STATUS.md`](STATUS.md) is the authoritative report** and the only place the evidence lives: a
command, test name or measured number per item, and a precise statement of what is missing for
every `partial` and `not done`. §5 requires this file to carry the status of every MUST/SHOULD
item, so the verdicts are repeated below — **verdicts only, deliberately**. If this table and
`STATUS.md` ever disagree, `STATUS.md` is right.

| §4 MUST | |
|---|---|
| Fixed-timestep integration, gravity, mass/inertia properties | done |
| Static and dynamic bodies | done |
| Shapes: circle, box, convex polygon | done |
| Broadphase + narrowphase (cc / cp / pp) with manifolds | done |
| Impulse contacts: restitution, Coulomb friction, penetration correction | done |
| Full rotational dynamics; rolling driven by friction | done |
| Resting bodies come to rest and stay (real sleeping) | done |
| Materials with per-body overrides | done |
| Fields: uniform, radial, drag, each region-restrictable | done |
| Sensors: events, never impulses | done |
| Interaction rules — all six `RuleAction`s | done |
| Distance joint, rigid and soft | done |
| `serialize` / `loadScene` exact round-trip | done |
| Event bus covering all eight `EventName`s | done |

| §4 SHOULD | |
|---|---|
| Revolute joint with motor and limits | done |
| Anti-tunnelling for small fast bodies | **partial** — linear only; no angular sweeping |
| Ten-box stack standing and still | done |
| Warm starting and island-based solving | done |
| Composite bodies | **not done** |
| One-way platforms and conveyor surfaces | **not done** |
| Buoyancy / fluid region | **not done** |

| §5 MUST | |
|---|---|
| Canvas viewport: pan, zoom, world grid, scale indicator | done |
| Run, pause, single-step, reset | done |
| Create circle / box / polygon by dragging, with a material | done |
| Inspector: position, velocity, angle, mass/density, restitution, friction, static, sensor, tags | done |
| Delete the selected body | done |
| Grab and drag while running, as a physical constraint | done |
| Save to `.json`; load by drop, picker and `?scene=` | **partial** — the file-picker path is untested |
| Scene menu loading all eight benchmark scenes | done |
| Debug overlay with individually toggleable layers | done |
| 60 fps with 200 interacting dynamic bodies | done |
| Keyboard shortcuts, discoverable in-app | done |
| This `README.md` | done |

| §5 SHOULD | |
|---|---|
| Rule editor | **partial** — implemented and wired, untested; no edit-existing path |
| Placement tools for fields and joints | **partial** — builders tested, DOM side untested |
| Undo / redo | done |
| Rewind / scrub | **not done** |
| Trajectory trails | **not done** |
| Usable with touch | **not done** — no pinch or on-screen zoom |

The MAY tiers of §4 and §5 are `not done`; see `STATUS.md` for the enumeration.
