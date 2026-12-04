---
id: T019
title: Close D031 world-pipeline coverage gaps
stage: core-impl
owner: invariant-engineer
status: ready
attempt: 1
base: 177277dd4596bc82d696213615c90656b84ca982
budget: 2
allowed:
  - test/core/world/**
forbidden: []
depends_on:
  - T012
contracts:
  - factory/contracts/world.md
---

## Brief

<!-- Written by the orchestrator. What to build, in terms of the contract. -->

## Acceptance

<!-- Falsifiable statements only: each must be checkable by a command or a number. -->
- [ ] `node factory/gates/gate.mjs core-impl --task T019` exits 0

<!-- Agents append "## Handoff — role — timestamp"; the gatekeeper appends "## Gate — attempt N". -->
