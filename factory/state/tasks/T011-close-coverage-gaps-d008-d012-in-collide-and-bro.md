---
id: T011
title: Close coverage gaps D008-D012 in collide and broadphase tests
stage: core-unit
owner: invariant-engineer
status: ready
attempt: 1
base: 5c7455d653e9b4d307647e1ddec8de2014899f5d
budget: 2
allowed:
  - test/core/collide/**
  - test/core/broadphase/**
  - src/core/broadphase/**
forbidden: []
depends_on:
  - T003
  - T004
contracts:
  - factory/contracts/collide.md
  - factory/contracts/broadphase.md
---

## Brief

<!-- Written by the orchestrator. What to build, in terms of the contract. -->

## Acceptance

<!-- Falsifiable statements only: each must be checkable by a command or a number. -->
- [ ] `node factory/gates/gate.mjs core-unit --task T011` exits 0

<!-- Agents append "## Handoff — role — timestamp"; the gatekeeper appends "## Gate — attempt N". -->
