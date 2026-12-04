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

## 2026-12-04 — orchestrator error: a brief that contradicted its own contract

T006's brief listed "a field acting on the body" as a sleep wake source. `islands.md` and
`ADR-006-sleep-policy.md` say the exact opposite, with a reason: *"Fields and gravity never wake
anything. A world-sized drag field would otherwise keep all 300 bodies awake forever, which is
the exact failure sleeping exists to prevent."*

The implementer followed the **contract**, wrote a test asserting a force written into the
accumulator every step does *not* wake a sleeper, declined to implement the brief's version, and
said so under `## Requests`. That is precisely the behaviour `PREAMBLE.md` rule 1 asks for and
the opposite of what a compliant agent would have done.

My error, and worth naming the mechanism: I wrote that wake list from general physics-engine
intuition rather than from the ADR I had commissioned two hours earlier. The factory caught it
because the contract is written down and the specialist was told the contract outranks the brief.
Had I phrased the brief as authoritative, the agent would have broken `08-stress-300`'s frame
budget to obey me.

**Resolution:** the contract stands unchanged; the brief was wrong. No code change.

## 2026-12-04 — the worst failure so far, and it was mine

A `git add -A` committed a specialist's transient mutation-verification edit as shipped code.
Silent against the full suite. Caught by the specialist, not by any gate, not by me.

Audited all twelve commits for other swept-in changes. Method: per-file commit history across
`src/core/**`, looking for any file touched by a commit whose subject belongs to a different
module. Two files had multiple commits — `joints/solve.ts` (second commit was its own handoff
work, and the T005 gate verified the code at that exact HEAD) and `islands/sleep.ts` (the
corruption). The `fields/**` and `rules/**` files I swept into `2e3afe9` are in-flight work by
still-running agents, not mutants, and will be superseded by their handoffs. One real corruption,
now reverted, with the revert committed on its own.

Fixes: `seals` gate, `commit.mjs`, PROTOCOL §4a/§4c. Detailed in CHANGELOG.

## 2026-12-04 — a gate corrected the orchestrator's reading of a handoff

T011's gate found that my claim about D015 — "a tolerance 200x the measured error was admitting
three structural mutations" — was true of one test and false of the suite. Four mutants, all
caught by other tests even at the loose bound. The handoff had disclosed those other tests in its
own table; I over-read it and then repeated the stronger version in a commit message and to the
user. Corrected on the task file.

The mechanism that caught it is worth recording: I had told this gate to *re-run* the specialist's
measurements rather than read them, and I only added that instruction because the solver handoff
arrived at the same time and I was worried T016 would tune against a false baseline. An
instruction added for one reason caught something unrelated. The generalisable version is that
"verify the numbers, do not read them" is worth saying to every gate, not only when the numbers
feed a downstream tuning pass — and I have put it in the two remaining gate briefs.

## 2026-12-04 — core engine complete; a gate corrected an assumption with one shell command

T016 (stability) PASS. Twelve mutants, twelve killed, zero survivors — the only task in the run
with a clean sweep, which is unsurprising for a task whose entire content was changes a previous
gate had already specified.

The gate's most useful finding was not about physics. T016 derated its performance numbers by
3.5x because it assumed the host was Apple silicon. The gate ran `sysctl` and found an
**i9-9880H in a MacBookPro16,1** — a 2019 16-inch MacBook Pro, which *is* §5's "2019-era laptop".
So no derate was needed and the §5 60 fps MUST is supported more strongly than claimed: 14.5% of a
16.67 ms frame at 200 bodies on a dense pile. I verified the CPU myself before accepting it.

T016 behaved well — it flagged the derate as the one number it could not take itself, rather than
burying it. But the lesson generalises: *before flagging something as unknowable, check whether it
is cheaply knowable*. It had Bash. And partly my omission — my brief named the §5 budget without
saying the host was the target machine. Both halves are now in TRAPS.md and in the two remaining
briefs that make performance claims.

Core engine status: ten modules, 430 tests, zero runtime dependencies, nine gate PASSes, zero
send-backs. The world pipeline is next and it is the last thing blocking scenes, oracle and UI.

## 2026-12-04 — an agent audited its own evidence, not its code

`ui-dev` went idle, then came back unprompted with this: every §7 number it had reported was
measured against the production bundle via `vite preview`, while §7.1 requires the hook in the dev
server too — and `import.meta.glob` resolves completely differently in dev (lazy module requests
rather than pre-built chunks). It had asserted both halves of that acceptance criterion and checked
one. So it re-ran the whole contract against `npm run dev` and reported the figures, which came out
clean and byte-identical on the build-independent paths.

Worth recording because it is a different and higher thing than the honesty rule asks for. §1.6 and
`PREAMBLE.md` rule 6 forbid reporting a stub as working — compliance is "do not claim what you did
not build". This was "my claim was true but my *evidence* only covered half of it", noticed after
the task was done and the gate was green, with nothing forcing the issue.

I did not design for this and I do not think I could have. What I can say is which parts of the
factory made it possible: the acceptance list named dev *and* build as separate conditions rather
than saying "§7 works", so there was something specific to notice a gap against; and three rounds
of gates re-deriving measurements instead of reading them had made "did I actually measure this?"
a normal question to ask. The second is a culture effect of a mechanism, which is not a thing I
can put in a gate.

## 2026-12-04 — T023: the audit, and what it changed

`spec-auditor` wrote `STATUS.md` (29 KB) from the repo as committed, by running commands. It
overruled one of my design decisions correctly: I had removed the status table from `README.md`
so two tables could not drift, and §5 MUST requires the README to carry "the status of every
MUST/SHOULD item" — so it added a verdicts-only table "under protest" and kept the evidence in one
place. The spec wins over my preference, and it was right to say so.

It also corrected my architecture section (twelve core directories, not ten; six of eight DOM-free
app modules with their own tests, not eight — I wrote both from memory), and it verified the thing
I most needed checked by someone other than me: that the two tunnelling tests `solver-surgeon`
promoted from `it.fails` to `it` carry **byte-identical assertions**, "which I verified by reading
them rather than by trusting the handoff". A surgeon promoting its own failing test is the
highest-risk edit in the project and it is now independently confirmed.

The downgrade I would have got wrong: **touch support**. The standing claim was "probably works
for single-finger drag". It found that zoom is reachable only by `wheel` or the `+`/`-` keys — no
pinch, no on-screen control — so on a touch device with no keyboard the viewport cannot be zoomed
at all, which fails "usable" outright rather than partially. That is reasoning from the
requirement instead of from the implementation.

Honest shape of the result: the core is strong and evidenced; the application's *logic* is well
tested and several of its **DOM panels are not tested at all** — the rule editor and the
field/joint list are `partial` for exactly that reason, implemented and wired but with no command
that proves a rule built through the UI reaches the world.

Terminal gate at the end: `GATE_RESULT PASS :: seals constraints api build invariants scenes`.
