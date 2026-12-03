# 2D Physics Sandbox

A single-page web app for building, running and playing with 2D rigid-body physics scenes.
The simulation is written from scratch — no physics, collision, linear-algebra or spatial-index
library — and runs headless in plain Node as well as in the browser.

> **Status:** see [`STATUS.md`](STATUS.md) for the itemised, audited report of every MUST and
> SHOULD requirement. The table near the bottom of this file mirrors it. If the two ever
> disagree, `STATUS.md` is the one that was verified by running things.

## Running it

```bash
npm install
npm run dev        # dev server on http://localhost:5173
npm run build      # static bundle into dist/
npm run preview    # serve the built bundle on http://localhost:4173
npm test           # unit + oracle + scene test suites (vitest)
npm run test:browser   # SPEC §7 automation contract, in real Chromium (Playwright)
npm run typecheck
```

Node 22. Target browser is current Chrome. There are **zero runtime dependencies** —
`package.json` `dependencies` is empty and a gate enforces that it stays that way.

### Loading a scene

Three ways, all required by the spec:

- the scene menu, which lists the eight benchmark scenes by filename stem
- drag a `.json` file onto the viewport, or pick one with the file button
- `?scene=<path>` in the URL, e.g. `http://localhost:5173/?scene=/scenes/02-stack.json`

## Architecture

<!-- ARCHITECTURE: filled in once the contracts are settled -->

## Keyboard shortcuts

<!-- SHORTCUTS: filled in by ui-dev; discoverable in-app via the help panel -->

## How this was built

This repository contains an **agent factory** under [`factory/`](factory/README.md): nine
specialist roles, file-based state, and eight executable quality gates. The simulator was built
through it rather than by hand. [`factory/DESIGN.md`](factory/DESIGN.md) explains the design and
what was deliberately left out; [`factory/JOURNAL.md`](factory/JOURNAL.md) is the record of how
the work actually flowed, including every gate failure and send-back.

## Requirement status

<!-- STATUS_TABLE: owned by the spec-auditor role; mirrors STATUS.md exactly -->
