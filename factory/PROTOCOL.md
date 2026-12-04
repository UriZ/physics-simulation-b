# Factory protocol — state, handoffs, gates, failure

This is the mechanical part of the factory. It is short on purpose: every rule here is either
enforced by a script in `factory/gates/` or by the orchestrator, and nothing is enforced by
good intentions.

## 1. The unit of work is a task file

`factory/state/tasks/T<NNN>-<slug>.md`. It is simultaneously the brief, the handoff envelope,
the gate record and the audit trail. There is no other channel. An agent prompt is a pointer to
a task file, never a substitute for one.

```markdown
---
id: T007
title: Narrowphase — polygon/polygon SAT with clipped manifolds
stage: core-impl            # selects which gates run
owner: physics-dev
status: ready               # ready | in-progress | gated | blocked | done | abandoned
attempt: 1                  # incremented by the orchestrator on every send-back
budget: 3                   # max attempts before forced escalation
allowed:                    # file boundary; enforced by the boundaries gate
  - src/core/collide/**
  - test/core/collide/**
forbidden:                  # belt and braces for shared files
  - src/core/index.ts
depends_on: [T003, T004]
contracts: [factory/contracts/collide.md]
---

## Brief
What to build, in terms of the contract. Written by the orchestrator (or the core-architect for
interface-heavy work).

## Acceptance
- [ ] Checkable statements. Each one must be falsifiable by a command or a number.

## Handoff — ... (appended by the agent)
## Gate — ... (appended by the gatekeeper)
```

### A brief that cites a spec section owns every MUST in it

Added after T015. Its brief quoted `SPEC.md` §5 as its scope, and §5 MUST includes
"a `README.md` with: how to run it, a short architecture overview, and the status of every
MUST/SHOULD item" — a file its `allowed:` globs excluded entirely. So the brief asked a specialist
to satisfy a requirement it was structurally unable to touch, and the only reason that did not
become a silent gap is that §1.6 made it go looking for one.

**Rule: a brief that cites a spec section as scope must either widen the boundary to cover every
MUST in that section, or name the excluded ones explicitly and say who owns them.** The
orchestrator writes both halves; a specialist cannot be expected to notice that its scope and its
boundary disagree.

**Mechanically checked, before dispatch:**

```bash
node factory/bin/checkbrief.mjs TNNN     # or --all
```

It compares the paths named in a task's **`## Acceptance`** section against its `allowed:` and
`forbidden:` globs. The insight is `solver-surgeon`'s, from T021: prose is argumentative and a path
in it may be an instruction, a prohibition or a cross-reference — but **an acceptance criterion is
a commitment**, so a path there is a declared intent to change it. My first attempt scanned the
whole brief and produced 20 warnings on 21 tasks; scoped to Acceptance, with parenthetical asides
and negative items ("`X` untouched") excluded, it finds 3 — two of them genuine, including one in
T009 that nobody noticed at the time. Run it on every new task.

### Rules about task files

- The **orchestrator** is the only writer of frontmatter. Agents never change `status`, `owner`,
  or `attempt`. This is what stops two agents believing they own the same work.
- The **agent** appends exactly one `## Handoff` per attempt. Never edits a previous one.
- The **gatekeeper** appends exactly one `## Gate` per attempt.
- Nothing is ever deleted from a task file. A task file is a transcript.

`factory/state/BOARD.md` is the index — task, stage, owner, status, attempt. The orchestrator
keeps it current; it is derived data and may be regenerated with `node factory/bin/board.mjs`.

## 2. Shared truth lives in four places, and nowhere else

| Where | What | Written by | Read by |
|---|---|---|---|
| `factory/contracts/*.md` | module seams: exported signatures, invariants, units, conventions | core-architect | every implementer |
| `factory/decisions/ADR-*.md` | decisions with their reasoning, so nobody relitigates | orchestrator, core-architect | everyone |
| `factory/state/DEFECTS.md` | open defects with repro commands and severity | invariant-engineer, browser-qa, gatekeeper | orchestrator, implementers |
| `factory/state/TRAPS.md` | cross-cutting traps promoted out of completed handoffs | orchestrator (from handoffs) | every implementer, before starting |

If a fact is not in a task file, a contract, an ADR, DEFECTS.md or TRAPS.md, the factory does not
know it.

`TRAPS.md` was added mid-build. A handoff's `## Traps` section is read by the orchestrator and
then dies in a task file nobody else opens, so the same four warnings were about to be
copy-pasted into four parallel briefs. When information has to go into more than one prompt, it
belongs in shared state instead — a prompt is not a state store.

## 3. Pipeline

Not one pipeline — four, because the work is not homogeneous. The stage in a task's frontmatter
picks the route and the gate set.

```
  design       core-architect ──► contracts/ + ADRs ──► [G:contracts] ──► orchestrator fans out
                   ▲ (contract change requests come back here)
                   │
  core-unit    physics-dev ──┬──► [G:core-unit] ──► gatekeeper ──► done
   (a module not  │        (modules not yet reachable from src/core/index.ts)
    yet exported) │
  core-impl    physics-dev ──┬──► [G:core] ──► gatekeeper ──► done
                             │       ▲
  oracle       invariant-engineer ───┘  (written in PARALLEL with physics-dev, against the
                   │                     contract, not against the implementation)
                   └──► DEFECTS.md

  stability    solver-surgeon ──► [G:core + invariants] ──► gatekeeper ──► done
                   (entered only from a defect, never from a feature)

  app-impl     ui-dev ──► [G:app] ──► browser-qa ──► [G:browser] ──► gatekeeper ──► done
  scenes       scene-author ──► [G:scenes] ──► gatekeeper ──► done
  report       spec-auditor ──► [G:all] ──► orchestrator (terminal; audits everyone else)
```

The parallelism between `physics-dev` and `invariant-engineer` is the single most important
structural choice in this factory. Tests written after an implementation, by someone who has read
that implementation, test what the code does. Tests written beside it from the same contract test
what the code *should* do. For a physics engine — where "wrong" usually means "plausible but
drifting" — that difference is the whole game.

## 4. Gates: deterministic first, judgement second

```bash
node factory/gates/gate.mjs <stage> [--task T007] [--json]
```

Gates are plain Node scripts. They **fail closed**: a gate that crashes is a FAIL, not a skip.
They are the fast path and they run before any model looks at the work.

| Gate | Checks | Runs at stage |
|---|---|---|
| `boundaries` | git diff ⊆ `allowed` and ∩ `forbidden` = ∅ | every stage with a task |
| `constraints` | SPEC §1: banned runtime deps; `src/core/` imports nothing outside itself; no DOM/`window`/`rAF`/canvas in core; no `Math.random`/`Date.now`/`performance.now` in core; default gravity is −9.81 on Y | core-impl, oracle, stability, scenes, all |
| `api` | `src/core/index.ts` exports exactly the §2 surface, with the §2 signatures, and the module imports clean in bare Node | core-impl, all |
| `unit` | `tsc --noEmit` + `vitest run`, but **not** `vite build` | core-unit |
| `build` | `tsc --noEmit`, `vite build`, `vitest run` | every stage with a buildable app |
| `invariants` | the physics oracle suite: determinism bit-identity, round-trip equality, energy bounds, penetration bounds, settle, roll-vs-slide | oracle, stability, all |
| `scenes` | all eight `scenes/NN-name.json` exist with the required stems, parse, load into a world, and step 600 times without throwing or producing NaN | scenes, all |
| `browser` | `window.__sim` shape, all 20 required `data-testid`s present, zero `console.error` across a scripted session | app-impl, browser-qa, all |
| `testids` | static scan for the 20 required ids (cheap pre-check that doesn't need a browser) | app-impl, all |

Only once the deterministic set is green does the **gatekeeper** agent spend tokens, and it judges
only the residue — the things no script can check: does the implementation match the contract's
*intent*, is the handoff honest, is the brief actually satisfied, is there a stub being passed off
as finished. A gatekeeper is forbidden from passing a task whose scripts are red, and forbidden
from failing a task on style.

### 4a. Gates are not concurrency-safe against a shared build

Learned the hard way (CHANGELOG, "boundary gate semantics"). `boundaries`, `unit` and `build` all
measure the *working tree*, and a working tree has no author. With four specialists writing at
once, every task's report contains every other task's half-written files: `boundaries` reported
peers' directories as violations, and `unit` went red on code belonging to a task that had not
finished yet.

**A commit is also a measurement of the tree, and it is the one that persists.** This cost real
damage: a `git add -A` of mine snapshotted the working tree while a specialist held a
*mutation-verification window* open — it had deliberately flipped `>=` to `>` in
`src/core/islands/sleep.ts` for a few seconds to confirm a new test catches that mutant — and the
mutant went into `HEAD`, silently, past 257 green tests. No gate could see it: every gate asks
"does the tree pass?", and it did.

Three consequences, all binding:

- `boundaries` is scoped to what a diff can actually prove — *nothing touches a file no task
  owns* — and reports peers' files separately as "claimed by another task". Collision safety
  between concurrent specialists comes from the `contracts` gate guaranteeing disjoint ownership
  up front, not from this gate.
- **The gatekeeper runs at wave boundaries, not concurrently with implementers in the same
  build.** Running a gate while peers are mid-edit produces a verdict about the tree, not about
  the task. If a verdict is needed mid-wave, the gatekeeper must say which red scripts it could
  not attribute.
- **Any snapshot of the shared tree is a measurement of it — not just a commit.** `tar`, `cp -r`,
  `rsync` and `git archive` on the working tree all capture whatever a peer happens to have
  mutated at that instant. T017 hit this: it tarred the tree while another agent had
  `serialize.ts` flipped to `touching: []`, and the poisoned scratch copy reported two mutants as
  *surviving* when both actually die, plus two truncated runs. It would have concluded the suite
  had coverage gaps it does not have.
  **So, before taking a scratch copy: run `git status --porcelain` and confirm every modified path
  is one you own. Re-check after copying.** If a peer's source file is modified, either exclude it
  or wait. `git archive HEAD` is clean of peer mutations but also lacks your own uncommitted work,
  so it is only useful for a pure before-measurement.
- **The orchestrator never runs `git add -A` while any specialist is running.** Use
  `node factory/bin/commit.mjs -m "..." <paths>` or `--task TNNN`, which stages explicit paths
  only, refuses `-A`, and runs the `seals` gate first. Mutation verification is a *required*
  deliverable in this factory and the shared working tree is the only place to do it, so every
  sweep is a window in which an undisciplined commit poisons shipped code.

### 4c. Seals: the one gate that asks a different question

`factory/state/seals.json` records a sha256 per file in a task's boundary at the moment a
gatekeeper passed it. The `seals` gate fails if a sealed file changed and **no open task claims
it** — a task reopened for a new attempt, or a later task whose boundary covers the file, is
authorised and merely noted.

Every other gate asks *"does the tree pass right now?"*, which by construction cannot catch a
change that passes. This one asks *"has something already verified changed without being
re-verified?"*. It needs a recorded baseline, which is the idea I read in the FSM factory — gate
results bound to a content digest — and rejected in `DESIGN.md` as over-engineering for a
non-adversarial team. The threat model was never adversaries. It was concurrency, and I was
wrong. Kept deliberately simpler than that factory's version: plain sha256, no HMAC, no hash
chain, because nobody here has an incentive to forge a seal.

Re-seal after a task passes: `node factory/bin/seal.mjs TNNN --note "gatekeeper PASS attempt N"`.

### 4b. `FAIL (not attributable)`

A third verdict, because the two-valued one was wrong. A gatekeeper may not pass red scripts, but
a script can be red for reasons the specialist did not cause and cannot fix — a gate bug, a peer's
in-flight work, a broken baseline. In that case the verdict is `FAIL (not attributable)`, which:

- **does not increment `attempt`** and does not go back to the specialist;
- routes to the **orchestrator**, naming what must change;
- is re-gated once fixed.

Invented in practice by the gatekeeper on T002, which wrote "CONDITIONAL PASS" because the
protocol gave it no legal way to say "this work is sound and the gate is wrong". It was right and
the protocol was wrong, so the protocol changed.

## 5. Failure policy

On gate FAIL the orchestrator sends the task back with the machine output pasted into the task
file. `attempt` increments.

- **attempt 2** — same owner, same brief, feedback attached. Most failures are honest slips.
- **attempt 3** — the brief is now a suspect, not just the work. The orchestrator must change
  something structural before re-sending: split the task, fix the contract, or reassign the role.
  Re-sending an unchanged brief a third time is a protocol violation.
- **attempt > budget** — forced escalation. The orchestrator either implements it directly (and
  records that in the journal, because it means a role failed to earn its keep) or cuts the scope
  and records the cut in `STATUS.md`. Silent scope cuts are the one unforgivable move here.

`BLOCKED` is not a failure. A blocked task returns to the orchestrator immediately with the
dependency named; it does not burn attempts.

## 6. Budgets

Every task carries `budget` (default 3 attempts). The orchestrator additionally caps concurrency
at **4 parallel specialists**, because the boundary gate can only prevent collisions it can see,
and because a wider fan-out than that produced more integration work than it saved.

## 7. Revising the factory

Every handoff ends with `## Factory feedback`. The orchestrator reads it and, when a point is
valid, changes the factory *immediately* — the role definition, the protocol, a gate, a contract —
and appends the change to `factory/CHANGELOG.md` with the handoff that prompted it. A factory that
ends the project identical to how it started was not tested.
