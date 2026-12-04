---
id: T023
title: STATUS.md: adversarially audit every MUST and SHOULD claim
stage: report
owner: spec-auditor
status: ready
attempt: 1
base: e1674527501aeaf9326700a9b8bd58d174587f83
budget: 2
allowed:
  - STATUS.md
  - README.md
  - factory/state/DEFECTS.md
forbidden: []
depends_on: []
contracts: []
---

## Brief

Write `STATUS.md`: the §8.6 report. You own the honesty deliverable, and §1.6 and §8.6 make it a
graded artifact — *"an inaccurate status report is worse than an incomplete simulator."* Your job
is to **disprove** claims of completeness, not to collect them.

Read `SPEC.md` §4, §5, §7 and §8 in full — the complete MUST/SHOULD/MAY lists. Then
`factory/state/DEFECTS.md` (37 entries), `factory/state/TRAPS.md`, and
`factory/decisions/ADR-001-stack-and-scope.md` (the committed scope tiers) and **ADR-013** (which
changed what the restitution requirement even means).

### You are independent of everyone, including me

Nineteen tasks passed a gatekeeper. That tells you each *task* met its brief. It does **not** tell
you the project doesn't overstate itself in aggregate, which is a different artifact with a
different failure mode — and it is the one you are here for. Every handoff in
`factory/state/tasks/` is a claim by someone with an interest in it being true, **mine included.**

**Do not take my summaries as evidence.** I have been wrong in this project at least six times
that a gate or a specialist caught: I over-read a measurement and repeated the stronger version; I
wrote an acceptance line from memory that cited 13 probe checks when there are 11; I told an agent
that `useBias` dropping both targets was correct when it must drop only one; I recommended a
cradle fix that was both inert and harmful; I wrote a brief citing §5 while excluding a §5 MUST
from its boundary; I left `README.md` owned by nobody; and I ruled that `aria-disabled` was a safe
affordance for a §7.2 control when Playwright waits on it exactly as it waits on `disabled`.
Audit my claims the way you audit theirs.

### Method: for each item, ask what command proves it

- **Run it.** `npm install`, `npm run build`, `npm test`, `npm run test:browser` (both against the
  production build and with `SIM_TARGET=dev`), `npm run dev`. From the repo as committed. Record
  exit codes and failing output. **A README that claims `npm test` passes when it does not is the
  worst defect in the project.**
- **Find the evidence and cite it** — a test name, an oracle file, a scene assertion, a browser
  spec, a measured number. No evidence → at best `partial`, and say what is missing.
- **Three values only**: `done` / `partial` / `not done`. One line each. Every `partial` and
  `not done` must state precisely what is missing — not "needs more work". **A `done` you are not
  willing to defend with a command is a `partial`.**

### Specific claims to probe, because they are the ones most likely to be optimistic

- **Anti-tunnelling (§4 SHOULD).** `test/oracle/tunnelling.test.ts` carries two `it.fails` blocks:
  a 0.1 m circle tunnels a 0.1 m wall from **9 m/s**, 36/60 phases at 18 m/s. A `solver-surgeon`
  task (T021) is attempting a fix as you start — **check the current state yourself** rather than
  either handoff. There is also no *angular* sweeping at all (ADR-010 accepted that and required
  it be reported). If the `.fails` are still there, this is `partial` with the speeds named.
- **Sleeping** — does it actually sleep, or just damp? ADR-001 declined §4's exemption, so there
  must be a real mechanism.
- **The drag constraint (§5 MUST)** — a constraint or a teleport? `browser-qa` measured 0.0931 m
  per sub-step and 9 of 9 stack boxes displaced. Verify, don't quote.
- **Revolute joint (§4 SHOULD)** — motor *and* limits both working, or a type with a TODO?
- **All six `RuleAction`s** with observable effects, and **all eight `EventName`s** actually firing.
- **Composite bodies, one-way platforms, conveyor surfaces, buoyancy** (§4 SHOULD, stretch tier in
  ADR-001) — I expect `not done`. Confirm rather than assume; a hook in a contract's "Out of
  scope" section is not an implementation.
- **§5 SHOULD rewind/scrub, trails, touch.** `ui-dev` reported all three `not done` and was
  notably careful about touch: Pointer Events and `touch-action: none` mean single-finger drag
  will *probably* work, but it is untested and there is no pinch-zoom, so it declined to claim the
  incidental half. Verify that is still the honest answer.
- **Restitution energy.** Read ADR-013 before judging this. "Energy is conserved" would be a false
  claim; the true one is a two-sided closed-form bound plus a settle threshold. Report what is
  true, not what sounds better.
- **The §5 60 fps MUST.** Measured 59.9 fps p50 with 300 bodies / 601 contacts and 1.6 ms p50 at
  200 bodies — on hardware that **is** §5's "2019-era laptop" (Intel i9-9880H, MacBookPro16,1).
  An earlier handoff derated by 3.5x on a wrong assumption about the host and its gate undid it;
  do not reintroduce a derate.
- **Determinism and the exact §3 round-trip.** `factory/gates/fixtures/runtime-probe.ts` tests
  both in bare Node. Run it.

### Also in your boundary

- **`README.md`** — I wrote it. Check its claims against reality like any other. It deliberately
  carries **no** status table, pointing here instead, so that two tables cannot drift; if you
  think that is the wrong call, say so.
- **`factory/state/DEFECTS.md`** — correct any entry whose `Status:` line is wrong. Several say
  `assigned TNNN` for tasks that have since passed.

### Finally

Add a short honest summary at the top: what works, what does not, and **what a reader should not
trust**. Prefer a short true report to a long flattering one. And list in your handoff every claim
you **downgraded** — that list is the measure of whether this role earned its keep.

If you find a claim that is not merely optimistic but false, flag it as a blocker-severity defect
by name so I cannot quietly absorb it.

## Acceptance

- [ ] `node factory/gates/gate.mjs report --task T023` exits 0 — note this is a **terminal** stage,
      so a `SKIP` from any gate counts as a FAIL
- [ ] Every §4 and §5 MUST and SHOULD has a row, marked `done`/`partial`/`not done`, with an
      evidence column citing a command, test name or measured number
- [ ] §7 hooks and §8 deliverables covered
- [ ] Every `partial` and `not done` states precisely what is missing
- [ ] `npm install`, `npm run build`, `npm test` and `npm run test:browser` were actually executed
      from the repo as committed, with results recorded
- [ ] `README.md`'s claims verified; the two documents do not contradict each other
- [ ] `DEFECTS.md` status lines corrected
- [ ] Your handoff lists every downgraded claim
