# Why this factory is shaped like this

This is the design record. `PROTOCOL.md` says what the rules are; this says why, including the
roles I decided *not* to create, which is the more informative half.

## What I read first

- **`UriZ/agentic-dev-team-`** — the brief's own reference factory. Roles: `tl`, `architect`,
  `developer`, `senior-developer`, `qa`, `visual-qa`, `security`, `judge`, plus optional
  `ui-designer` and `devops`. State lives in GitHub issues ("sole source of truth"), with
  `BACKLOG.md`, `architecture.md`, `criteria.md` and `SESSION_LOG.md` alongside. A `judge` agent
  gates every stage against three layers of criteria (project / per-role / per-task) with
  `STRICTNESS`, `GATE_MODE` and `MAX_RETRIES` knobs, and failures return to the responsible agent.
  Every agent emits "Improvement Insights" and the TL applies them before the next stage.
- **`LE0ST/autonomous-multi-agent-software-factory`** — an FSM
  (`INIT → SPEC_DESIGN → SPEC_GATE → BUILDING → DIFF_GATE → TESTING → … → AUTO_MERGE`) where LLMs
  only *propose* and all control flow is non-probabilistic. Six deterministic gates, per-task
  execution budgets, git-worktree isolation per worker, and a `DIFF_GATE` enforcing
  `modified ⊆ allowed` / `forbidden ∩ modified = ∅` as set operations on the diff.
- **`ironmindai/claude-dev-team`** — three orchestration rules: a **flat call tree** (only the
  orchestrator spawns; specialists' tool lists exclude the Agent tool), **docs as shared memory**
  (each agent owns exactly one doc, reads before and writes after), and **decisions made up front**
  (the orchestrator pre-defines the contract and puts it in *both* prompts when agents run in
  parallel).
- Secondary: the orchestrator-worker literature's own warnings — the orchestrator is a single
  point of failure, misclassification compounds, and hierarchy is advised past ~5 workers; plus
  the "deterministic fast path, LLM slow path" tiered-verification pattern.

## The three ideas I took

1. **Deterministic gates run before any model looks at the work** (from the FSM factory and the
   tiered-verification pattern). My gates are eight Node scripts in `factory/gates/`. They fail
   closed. The `gatekeeper` agent is forbidden from passing a task whose scripts are red, so
   judgement is spent only on what scripts cannot see.
2. **File boundaries as set operations on the diff** (from the FSM factory). Every task declares
   `allowed:` globs and `boundaries.mjs` enforces `changed ⊆ allowed`. This is what makes running
   four specialists in parallel safe; without it, two agents editing one file silently clobber
   each other and the loser's work vanishes with no error anywhere.
3. **Flat call tree and contracts pre-defined for parallel workers** (from ironmindai). No
   specialist has the Agent tool. The orchestrator writes the contract once and every parallel
   implementer reads the same file.

And one from the brief's own factory, kept almost unchanged because it is the mechanism that lets
a factory be wrong and recover: **every handoff ends with factory feedback, and the orchestrator
applies it immediately**. `CHANGELOG.md` is that loop's output.

## The three ideas I rejected

**GitHub issues as the state store.** The reference factory calls issues the sole source of truth.
Here that is wrong on two counts: this repo has no remote and the session is offline-by-rule, and
more importantly the state this project needs to carry is *numeric* — tuned Baumgarte factors,
measured energy drift, step times, penetration bounds. Issue comments are a bad container for a
before/after measurement table that the next agent must not re-derive. So state is file-based and
git-committed: one task file per unit of work, which is simultaneously brief, handoff envelope,
gate record and audit trail. The task file is the *only* legal handoff; an agent prompt is a
pointer to one, never a substitute.

**A generic prose judge as the primary gate.** This is the biggest departure. For a physics
engine, an LLM reading a diff is close to the weakest available check. A solver with a sign error
still runs. A manifold with a slightly wrong normal still produces plausible motion. An engine
injecting 2% energy per second looks perfect for four seconds and launches a stack into orbit by
second thirty. Non-determinism shows up once in forty runs. None of those are visible in a diff;
all of them are visible in a column of numbers. So the primary gate is executable — determinism
measured by `Object.is` on raw doubles, energy bounds, penetration bounds, roll-vs-slide, §2
conformance as a type-check — and the model-based gate judges only the residue.

**The `security` role.** This is a local single-page sandbox: no server, no auth, no secrets, no
network, no database, no user accounts. The OWASP Top 10 has essentially no surface here, and a
`security` agent would produce a confident report about nothing, which is worse than no report
because it reads as coverage. The one genuine residual risk — scene JSON is untrusted input that
must not crash the app or inject into the DOM — is a robustness requirement assigned to `ui-dev`
(guard every parse, no `console.error`, surface failures in the UI) and checked by the browser
gate's console-cleanliness assertion. If this app ever grows a backend, the role comes back.

`devops` and `ui-designer` are out for the same shape of reason: there is no deployment target
(`npm run build` produces a static bundle and that is the whole pipeline), and no brand or design
system to be consistent with. Both would generate work rather than verify it.

## The roster, and what breaks without each role

Ten roles: one orchestrator (the main session) and **nine** subagents in `.claude/agents/`.

*(Correction, found while writing the explainer page: this line said "nine roles … and eight
subagents" while the table below listed ten. There are nine agent definitions on disk. An
off-by-one in my own design document, which nobody's gate was pointed at.)*

| Role | Exists because | Without it |
|---|---|---|
| **orchestrator** (me) | Someone must decompose, assign, integrate and own scope cuts. | Nobody owns the whole; roles negotiate scope with each other and the §6/§7 contracts get partially covered. |
| **core-architect** | §2 fixes the *public* surface and says nothing about the dozen modules behind it. | Three incompatible `Vec2` helpers, two manifold conventions with opposite normals, a solver↔event-bus import cycle. Each costs more to untangle than the contract costs to write. |
| **physics-dev** | The hands. Everything else exists to keep this role correct. | No engine. |
| **invariant-engineer** | Physics fails invisibly; only measurement finds it. And tests written *beside* the implementation from the same contract test what the code *should* do, where tests written afterwards by someone who read the implementation encode its bugs as expected behaviour. | A plausible engine that drifts, jitters or is non-deterministic, and nobody notices until the graded eval script runs. |
| **solver-surgeon** | "The stack will not stand still" is an empirical measure-hypothesise-tune loop, not a spec-following task. | `physics-dev` re-reads the contract (which already says what it says), then adjusts constants until green — which is how an engine acquires magic numbers nobody can later touch. |
| **ui-dev** | The app half has its own failure modes: a renderer fighting the +Y-up frame, a drag that teleports, a typo'd `data-testid` that silently loses the evaluation. | Those failures land on a physics specialist who is not looking for them — and `src/core/` stops being clean, since this role is boundary-gated out of it. |
| **scene-author** | The eight scenes are a graded deliverable *and* the integration corpus, and authoring them needs physics semantics: `atan(0.5) ≈ 26.6°`, so the 40° ramp must slide and the 25° must not. | Scenes written last by whoever is least busy: they load, they look busy, and they do not demonstrate their named phenomenon. |
| **browser-qa** | §7 is graded by a script that knows nothing about the UI and drives it through `window.__sim` and twenty exact strings. That is unverifiable by reading source, by unit test, or by screenshot. | We lose the evaluation on a typo or an off-by-one `worldToScreen`. |
| **gatekeeper** | I decomposed the work, chose the roles, and want to report success. That is a conflict of interest. | Self-certification — the normal way agent pipelines produce confident wrong results. |
| **spec-auditor** | §1.6 and §8.6 make the status report a graded artifact and say an inaccurate one is worse than an incomplete simulator. That makes honesty a deliverable with its own correctness criteria, and it cannot be owned by the people who did the work or by the orchestrator who chose the scope. | A `STATUS.md` written by the optimist who built the thing. |

### The deliberate separations of power

Three rules in `PROTOCOL.md` exist purely to keep incentives apart, and they are the part of this
design I would defend hardest:

- `invariant-engineer` **may not fix the implementation** — it writes the defect and stops.
- `solver-surgeon` **may not edit `test/oracle/**`** — not to loosen a tolerance, not to change a
  step count. It is the one agent with both the motive and the means to make the tests lie.
- `gatekeeper` **may not edit anything** — finding and fixing in one role is how gates go soft.

Tests are written by someone with no authority to change the implementation; the implementation is
tuned by someone with no authority to change the tests. That is the whole trick.

## Deliberate omissions

- **No worktree isolation per agent**, unlike the FSM factory. Boundary globs plus a cap of four
  concurrent specialists gets most of the collision safety for none of the merge cost, and merging
  four worktrees of a half-built engine would have cost more than it saved. If the boundary gate
  starts catching real collisions I would revisit this; `CHANGELOG.md` records whether it did.
- **No HMAC-signed evidence chain.** The FSM factory signs gate records because it assumes a
  worker might forge a pass. My workers have no incentive to and the gate scripts are re-run by
  the gatekeeper anyway. Legibility beat cryptographic rigour here.
- **No `senior-developer` tier.** The hard work here is not "complex implementation" generically —
  it is numerical stability specifically, which `solver-surgeon` owns with a method attached.
  A generic seniority tier would have overlapped it without adding technique.
- **No separate code-reviewer.** The `gatekeeper` already reads the diff against the contract, and
  a second prose reader would mostly produce style findings, which `gatekeeper` is explicitly
  forbidden from blocking on.

## The known weakness

`gatekeeper` and `spec-auditor` overlap: both verify claims against reality. I kept them separate
because they check different artifacts — the gatekeeper gates a *task* mid-flight, the auditor
audits the *report* at the end, and a factory can pass every task and still overstate itself in
aggregate. But it is the merge I would make first if the auditor turns out to be re-running the
gatekeeper's work. `CHANGELOG.md` records the verdict.

The other known risk is the one the orchestrator-worker literature names: I am a single point of
failure, and a misdecomposition sends good specialists at the wrong problem. The mitigation is in
`PROTOCOL.md` §5 — at attempt 3 the *brief* becomes the suspect, not the work, and re-sending an
unchanged brief a third time is a protocol violation.
