# ADR-001 — Stack, UI framework, and committed scope

**Status**: accepted · **Author**: orchestrator · **Date**: 2026-12-04

## Context

`SPEC.md` §1 fixes TypeScript + Vite + Node 22 and bans every runtime library that could help
with the physics. Everything above the core API, including the UI framework, is ours. §4 and §5
each have MUST / SHOULD / MAY tiers, and the scope decision — what we commit to versus what we
let go — belongs to the orchestrator, not to a specialist, because only the orchestrator can
trade one area off against another.

## Decision 1 — Vanilla TypeScript for the UI, no framework

No React, Svelte or Vue. Reasons, in order of weight:

1. **Zero runtime dependencies makes §1.2 trivially safe.** With `dependencies: {}` the banned-
   library constraint cannot be violated by a transitive dep, and the `constraints` gate becomes
   an assertion about an empty set rather than a search through a tree.
2. The app is one canvas plus one panel. A virtual DOM buys nothing for a `requestAnimationFrame`
   loop painting imperatively to Canvas2D; every framework would be bypassed in the hot path.
3. §5 requires 60 fps with 200 bodies. Reactive frameworks make per-frame state churn easy to
   create by accident, and the panel only needs to update on selection change, not per frame.

Cost accepted: the inspector's two-way binding and the tool state machine are hand-written. That
is perhaps 150 lines we would otherwise get free, against a dependency surface of zero.

## Decision 2 — Committed scope

Everything in §4 MUST and §5 MUST is committed; those are not negotiable. For the SHOULD tiers:

| Tier | Committed | Stretch (do if the budget holds) | Declined |
|---|---|---|---|
| §4 SHOULD | revolute joint w/ motor+limits · anti-tunnelling · 10-box stack standing · warm starting + islands | composite bodies · one-way platforms + conveyor · buoyancy region | — |
| §5 SHOULD | rule editor (§4 calls rules first-class, so the editor is not optional in spirit) · undo/redo · field & joint placement | rewind/scrub · trajectory trails · touch support | — |
| MAY | raycast API (needed internally for one-way platforms anyway) · time scaling | collision layers/masks · energy graph | breakable joints · rope · soft bodies · webm capture · split viewports · tutorial |

Anything that ends the session un-built is reported as `not done` with what is missing, per §1.6.
Scope cuts are recorded in `factory/JOURNAL.md` at the moment they are made, never silently.

## Decision 3 — Sleeping is in, not omitted

§4 MUST allows omitting sleeping if `STATUS.md` says why. We are not taking that exemption:
without sleeping, `08-stress-300` cannot hold 60 fps and the "resting bodies stay at rest"
requirement has no mechanism behind it. Sleeping is therefore a committed feature with an oracle.

## Consequences

- `package.json` `dependencies` must stay empty for the life of the project. The `constraints`
  gate enforces this on every handoff.
- The UI has no component model, so `ui-dev` needs an explicit module layout; that is part of its
  brief rather than something it invents per file.
- Declining soft bodies and rope means the `MAY` section of `STATUS.md` will be mostly `not done`,
  which is correct and expected — they are explicitly optional.
