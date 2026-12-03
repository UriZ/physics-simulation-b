# Factory changelog

Revisions to the factory itself, during the build. Each entry names the handoff or gate run that
prompted it. A factory that ends a project identical to how it started was not tested.

<!-- newest first -->

---
## 2026-12-04 — `contracts` gate: line-count check + phantom-glob fix
**Prompted by**: `core-architect` factory feedback on T001.

Two real holes, both found by the first agent to use the gate:

1. The brief states a sizing rule as a number ("~120 lines") and the gate did not check it, so the
   architect trimmed `world.md` from 163 lines by hand with no mechanical signal. Now: advisory
   over 120, **fail** over 160. A rule stated in a brief but not checked by a gate is a rule the
   next agent will quietly ignore.
2. Ownership globs were extracted from *any* backticked token containing `/` in the Ownership
   section, so a path mentioned in prose there became a phantom glob and could trigger a false
   overlap failure. Now restricted to list items only.

Both are the same underlying mistake on my part: I wrote the gate from what I expected the
document to look like rather than from what the format actually permits.

## 2026-12-04 — `scenes` gate driver injects a real clock
**Prompted by**: the same handoff's `stepTimeMs` request (ADR-012).

The gate printed `stepTimeMs` from a core that is forbidden to read a clock, so it would have
reported `0.000` for every scene and looked like a broken measurement rather than an absent one.
The driver now injects `performance.now` from outside `src/core/`, which is where §1.3 says the
boundary is.

## 2026-12-04 — Sequencing constraint found while planning (no code change)
The `invariant-engineer` was designed to start *before* the implementation, which is the point of
the role. In practice it cannot start before the §2 surface exists, because oracle files importing
a non-existent `src/core/index.ts` make `npm test` fail to collect, which turns the shared `build`
gate red for every concurrently running task. Recorded here rather than silently reordered: the
oracle starts after slice 1 and runs in parallel from there, so the role keeps its "written beside,
not after" property for nine of the ten contracts but not for the first two.

## 2026-12-04 — new `core-unit` stage and `unit` gate
**Prompted by**: creating T002, the first implementation task.

`core-impl` runs `api` and `build`. Neither can pass for slice 1: `api` needs
`src/core/index.ts`, which `world.md` owns and which is the *last* module implemented, and
`build` runs `vite build`, which bundles through `index.html` and so needs `src/app/main.ts`
from `ui-dev`. Sending the first physics-dev at a stage whose gates are structurally red would
have taught it that red gates are normal — the exact habit `PREAMBLE.md` rule 5 is trying to
prevent.

Added `core-unit` = `boundaries + constraints + unit`, where `unit` is typecheck plus vitest
without the vite bundle. Modules graduate to `core-impl` once the public surface exists.

This is a flaw in my original stage design, not a discovery about the work: I wrote the stage
table assuming every task would be a whole vertical feature, when the dependency DAG the
architect produced is necessarily built bottom-up.
