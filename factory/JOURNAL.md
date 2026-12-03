# Journal — how the work actually flowed

Append-only. One entry per orchestration event: fan-out, handoff, gate verdict, send-back,
factory change, scope cut. This is the record that makes the run legible afterwards; the task
files hold the detail, this holds the sequence and the reasoning.

<!-- oldest first -->

---
## 2026-12-04 — Step 1: research

Read, online only:
- `UriZ/agentic-dev-team-` (the brief's reference) — raw-fetched README, CLAUDE.md, criteria.md
  and all ten agent definitions. Roster, GitHub-issues-as-state, judge-gate-per-stage,
  three-layer criteria, mandatory Improvement Insights + TL retrospective.
- `LE0ST/autonomous-multi-agent-software-factory` — FSM stages, six deterministic gates, the
  `modified ⊆ allowed` diff gate, per-task execution budgets, worktree isolation.
- `ironmindai/claude-dev-team` — flat call tree, docs-as-shared-memory, decisions-up-front.
- Orchestrator-worker literature: single-point-of-failure warning, hierarchy past ~5 workers,
  the "deterministic fast path / LLM slow path" tiered-verification pattern.

Taken: deterministic gates before model judgement; file boundaries as set operations;
flat call tree + contracts pre-defined for parallel workers; the factory-feedback loop.
Rejected: GitHub issues as state (offline, and the state here is numeric); a generic prose judge
as the *primary* gate; the `security`, `devops` and `ui-designer` roles. Reasoning in DESIGN.md.

## 2026-12-04 — Step 2: factory built

Nine roles (orchestrator + eight subagents in `.claude/agents/`), none holding the Agent tool.
Eight gate scripts under `factory/gates/`, fail-closed, stage-mapped by `gate.mjs`.
State: task files as the sole handoff envelope, contracts, ADRs, DEFECTS.md, JOURNAL, BOARD.
Verified the runner works on the empty repo: `gate.mjs quick` correctly reports
`constraints:FAIL api:FAIL` rather than vacuously passing.

**Written by the orchestrator directly (no specialist fits, per the brief's note):** the factory
itself — agent definitions, protocol, gates, task tooling, and the §2 conformance fixture. The
conformance fixture is deliberately factory-owned rather than given to a specialist, so that no
agent can relax the definition of the surface it is being measured against.

## 2026-12-04 — T001 design accepted, slice 1 fanned out

T001 (`core-architect`) → PASS. 10 contracts, 11 ADRs, every §4 MUST mapped to one owner.
Reviewed by me rather than the gatekeeper (PROTOCOL §3: I am the consumer of the mapping table).
Answered its `clock` request with ADR-012; applied both its factory-feedback points.

T002 (`physics-dev`, foundation + bodies) → PARTIAL, then PASS after I fixed three gate bugs it
had found. 862 source lines, 85 tests green. Notable: it measured that `originOf`/`setOrigin`
cannot round-trip bit-exactly for arbitrary angles (2.3% of triples off by one ULP, information
genuinely lost), and solved it by special-casing a zero centroid so every circle and box — which
is every body in seven of the eight benchmark scenes — round-trips bit-identically. That is the
kind of finding the handoff `## Numbers` field exists to carry; without it the next agent would
have rediscovered it while debugging a failing round-trip oracle.
