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

## 2026-12-04 — three gate fixes + one contract amendment, all from T002's handoff
**Prompted by**: `physics-dev` handoff on T002, which came back PARTIAL with a red gate it was
*instructed* to cause. That is the most useful kind of failure a factory can produce.

1. **`constraints` demanded `src/core/index.ts` at every stage.** The brief told the implementer
   not to create it (world.md owns it, and world.md is the DAG sink). So the only honest outcome
   available was a red gate on an instruction it had been given. My `core-unit` fix a few hours
   earlier had addressed the same structural problem and simply missed this check. Now
   stage-conditional.
2. **The §1.5 gravity check passed on a comment.** It grepped raw source, so the §2 doc comment
   `default { x: 0, y: -9.81 }` in `types.ts` satisfied a *behavioural* constraint. A check a
   comment can pass is not checking anything. Now scans `strip(src)`, and is deferred until the
   surface exists rather than satisfied by prose.
3. **`boundaries` attributed my own edits to the agent.** It diffed the working tree against
   `HEAD`, so the gate fixes I made *while* T002 ran showed up as T002 violating its boundary —
   a false positive that would have cost a real agent an attempt. Fixed two ways: `newtask.mjs`
   now records a `base:` commit per task (the "base B" idea from the FSM factory, which I had
   skipped as over-engineering and was wrong to), and a narrow `ORCHESTRATOR_ONLY` list excludes
   infrastructure no specialist can ever be granted. Deliberately narrow: `README.md`,
   `index.html` and `STATUS.md` are *not* excluded, because `ui-dev` and `spec-auditor` own them
   and must declare them.

**Contract amendment (not a gate):** `foundation.md` owned `src/core/types.ts` and listed §2's
types there, including `World` — whose `serialize(): Scene` needs `Scene`, owned by `world.md`,
the last contract implemented. The file therefore could not compile until the end, and the
slice-1 implementer correctly refused to invent a duplicate `Scene`. Ownership of `types.ts`
moved to `world.md`, which appends `Scene`/`SceneState`/`World` to the file T002 created. Both
contracts carry the amendment and the reason.

The architect's suggested gate check for this — flag a contract whose `## Exports` references a
type owned by a contract later in the DAG — is right in principle but needs a TypeScript-aware
parse of a prose Exports block to work, and would have produced false positives on every
contract that mentions a neighbour's type in a comment. Not implemented; recorded as a known
gap. The cheaper mitigation already applied: the DAG sink now owns the whole §2 type block, so
the situation cannot recur for this project.

## 2026-12-04 — `factory/state/TRAPS.md` added to shared state
**Prompted by**: about to brief four parallel implementers with the same eight copy-pasted
warnings from T001's and T002's `## Traps` sections.

A handoff's traps were read by me and then died in a task file no other agent opens. The protocol
said shared truth lives in contracts, ADRs and defects — traps fit none of those: they are not
interface decisions, not rationale, and not defects, they are "this specific thing will mislead
you". So they had nowhere to live except my prompts, and a prompt is not a state store: it is
invisible to the next agent, it cannot be updated, and PROTOCOL §1 explicitly says an agent must
not depend on the prompt that invoked it.

`TRAPS.md` is now the fourth shared-truth location, `PREAMBLE.md` gained a hard rule requiring
every specialist to read it, and `## Traps` in a handoff is now the documented mechanism for
growing it. This is the clearest case so far of the factory-feedback loop finding a structural
gap rather than a bug.
