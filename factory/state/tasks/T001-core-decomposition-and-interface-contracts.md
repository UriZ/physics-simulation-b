---
id: T001
title: Core decomposition and interface contracts
stage: design
owner: core-architect
status: ready
attempt: 1
budget: 2
allowed:
  - factory/contracts/**
  - factory/decisions/**
forbidden: []
depends_on: []
contracts: []
---

## Brief

Cut `src/core/` into module seams and write one contract per seam, so that four implementers
working in parallel produce code that composes. Also write the ADRs for the cross-cutting
decisions nobody should later relitigate.

Read `SPEC.md` §1-§4 and `factory/decisions/ADR-001-stack-and-scope.md` (the committed scope)
before you start. The §2 public surface is fixed and transcribed at
`factory/gates/fixtures/api.conformance.ts` — that file is the measuring instrument and is
factory-owned, so read it but do not edit it.

### Coverage required

The contract set must collectively cover every §4 MUST, plus these committed §4 SHOULDs:
revolute joint with motor and limits, anti-tunnelling, warm starting, island-based solving,
and sleeping (ADR-001 declines the §4 exemption for sleeping, so it needs a real mechanism).

Treat as stretch — give them a named home in some contract's `## Out of scope` or a one-line
hook, but do not design them in detail: composite bodies, one-way platforms, conveyor surfaces,
buoyancy regions, raycast, time scaling.

### Sizing constraint

Aim for **6-10 contracts**. Each must be independently implementable by one agent in one sitting
and must not exceed ~120 lines. Ownership globs must be **disjoint** — the `contracts` gate fails
on overlap, because two contracts owning `src/core/collide/**` is how two agents end up writing
the same module. The dependency graph between contracts must be acyclic; the gate checks that too.

### Decisions I need you to make and record as ADRs

Solver family and why. Timestep/accumulator semantics for `step(dt)` with an explicit `dt`
(§2 requires determinism either way — pick accumulate-whole-substeps or document the choice).
Determinism strategy: the seeded PRNG, and the *named ordering* for contact solve order, island
membership and body iteration. Broadphase algorithm. Sleep policy. Island construction. The
id-allocation scheme (ids must be deterministic and stable across serialise round-trips).
Storage layout — ADR-001 and your own preamble both push toward flat index-addressed arrays.

### Things that will bite if you leave them implicit

State these explicitly in `## Conventions` on the relevant contract, because they are the
conventions that get silently inverted between two modules:
- contact normal direction (§2 `SimEvent` says `a -> b`) and whether penetration depth is positive
- polygon winding (§2 says convex, counter-clockwise) and how boxes become polygons
- joint anchors: §2 says world coordinates *as of the moment the joint is created* — so what is
  stored, and what `serialize()` round-trips
- `Infinity` mass/inertia for static bodies vs zero inverse mass, and the `0 * Infinity` trap
- how `material` + per-body `density`/`restitution`/`friction` overrides resolve, and what
  happens when a named material is missing
- sensors: §2 says they detect but never collide, so where in the pipeline they are excluded

## Acceptance

- [ ] `node factory/gates/gate.mjs design --task T001` exits 0 (sections present, ownership
      disjoint, DAG acyclic)
- [ ] Between 6 and 10 contracts in `factory/contracts/`, each under ~120 lines
- [ ] Every §4 MUST item is traceable to exactly one contract; state the mapping in your handoff
      as a table so I can fan out from it directly
- [ ] Every committed §4 SHOULD from ADR-001 has an owning contract
- [ ] ADRs exist for: solver family, `step(dt)` semantics, determinism/ordering, broadphase,
      sleep policy, islands, id allocation, storage layout
- [ ] Each contract's `## Exports` gives exact TypeScript signatures — an implementer never has
      to invent a name
- [ ] The six "things that will bite" conventions above are each stated explicitly somewhere, and
      your handoff says which contract states each one
