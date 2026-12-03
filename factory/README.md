# The factory

Working infrastructure for building the `SPEC.md` physics sandbox through a team of specialists
rather than by hand. Nine roles, file-based state, eight executable gates, one orchestrator.

## Read in this order

| | |
|---|---|
| **`DESIGN.md`** | Why it is shaped like this. What I read, what I took, what I rejected, and what breaks without each role. Start here. |
| **`PROTOCOL.md`** | The mechanics: task files, the four pipelines, the gate table, the failure policy, budgets. |
| **`PREAMBLE.md`** | What every specialist reads before starting. The five hard rules and the handoff format. |
| **`JOURNAL.md`** | How the work actually flowed — every fan-out, gate verdict and send-back, in order. |
| **`CHANGELOG.md`** | Every change I made to the factory mid-build, and the handoff that prompted it. |
| **`state/BOARD.md`** | Current task board (derived; regenerate with `node factory/bin/board.mjs`). |

## The roster

Specialists are real Claude Code subagents in `../.claude/agents/`. They are invokable by name.
None of them has the Agent tool: the call tree is flat, so only the orchestrator delegates and
the journal stays complete.

| agent | owns | may not |
|---|---|---|
| *orchestrator* (main session) | decomposition, assignment, integration, scope cuts | — |
| `core-architect` | `factory/contracts/`, `factory/decisions/` | write implementation code |
| `physics-dev` | one module of `src/core/` per task | touch `src/core/index.ts` unless assigned; tune solver constants |
| `invariant-engineer` | `test/oracle/`, `state/DEFECTS.md` | fix the implementation |
| `solver-surgeon` | solver behaviour and its constants | **edit `test/oracle/`** |
| `ui-dev` | `src/app/`, the §7 hooks | touch `src/core/` |
| `scene-author` | `scenes/`, `tools/scenes/`, `test/scenes/` | reshape a scene to hide a core bug |
| `browser-qa` | `test/browser/` | fix anything it finds |
| `gatekeeper` | gate verdicts on task files | edit any file |
| `spec-auditor` | `STATUS.md`, the README status table | fix the product to improve the report |

## Running the gates

```bash
node factory/gates/gate.mjs <stage> [--task T007] [--json] [--only constraints,api]
```

Stages: `design` `core-impl` `oracle` `stability` `app-impl` `browser-qa` `scenes` `report` `all`
(plus `quick` for mid-flight sanity checks). Gates fail closed — a gate that crashes is a FAIL,
never a skip, because "the check did not run" and "the check passed" must never look the same.

| gate | what it actually checks |
|---|---|
| `boundaries` | `changed ⊆ allowed` and `changed ∩ forbidden = ∅` on the working-tree diff |
| `constraints` | §1: banned runtime deps; core imports nothing outside `src/core`; no DOM global or `Math.random`/`Date.now` in core; −9.81 on Y |
| `api` | §2 twice — type-checks a transcription of the spec, then runs a probe in **bare Node** (which is also the §1.3 no-DOM proof) |
| `build` | `tsc --noEmit`, `npm run build`, `npm test` |
| `invariants` | the physics oracle suite in `test/oracle/` |
| `scenes` | all eight §6 stems exist, parse, load, and step 600× with no NaN |
| `testids` | static scan for the twenty §7.2 strings, the eight scene stems, and the `__sim` members |
| `browser` | the Playwright suite: hook shape, drag-is-a-constraint, console cleanliness |
| `contracts` | contracts have their required sections, disjoint file ownership, acyclic dependency graph |

## Creating work

```bash
node factory/bin/newtask.mjs --title "..." --stage core-impl --owner physics-dev \
     --allowed "src/core/collide/**,test/core/collide/**" --contracts factory/contracts/collide.md
node factory/bin/board.mjs    # regenerate the board
```

A task cannot be created without a stage, an owner and a file boundary — the three fields every
gate depends on.

## The one-paragraph version

A task file is the only legal handoff: it is brief, envelope, gate record and audit trail at once,
and anything not written into it is lost. Contracts are written up front so parallel implementers
compose. Deterministic scripts gate every handoff and run before any model looks at the work; the
`gatekeeper` judges only the residue and cannot pass red scripts. Tests are written beside the
implementation by someone with no authority to change it, and the implementation is tuned by
someone with no authority to change the tests. On a second failure the brief becomes the suspect,
not the worker. Every handoff ends with feedback about the factory, and `CHANGELOG.md` records
what that feedback changed.
