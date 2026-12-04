# ADR-010 — Anti-tunnelling: speculative contacts with swept broadphase bounds

**Status**: accepted · **Author**: core-architect · **Date**: 2026-12-04 · **Task**: T001

## Context

§4 SHOULD: "anti-tunnelling for small fast bodies (continuous collision, speculative contacts,
or sub-stepping)", committed by ADR-001. A 0.3 m circle at 30 m/s moves 0.5 m per sub-step at
1/60 s, so discrete collision detection can miss a 0.1 m wall entirely. The scenes that expose
it are `01-projectile` and `08-stress-300`.

## Decision

**Speculative contacts, plus swept AABBs in the broadphase.**

- The broadphase expands each body's AABB by its linear motion over the sub-step (`v * h`)
  before fattening by `BROAD.margin`. A pair that *will* overlap is therefore found before it
  does.
- The narrowphase produces manifolds for separated pairs up to
  `COLLIDE.speculativeMargin = 0.04 m`, with a positive `sep`.
- The solver turns a positive separation into a velocity bias of `sep / h`: the contact permits
  exactly enough approach to close the gap within this sub-step and refuses any more. A body
  arriving at 30 m/s therefore stops at the surface instead of passing through it, with no
  restitution artefact and no position correction, because it never penetrated.

## Alternatives rejected

- **Conservative advancement / time-of-impact.** The accurate answer and a large amount of
  machinery: a TOI solve per pair, sub-step rewinding, and a separate "bullet body" pass. Also
  history-dependent in ways that complicate the determinism argument.
- **Global sub-stepping** (run 4 sub-steps per frame). A 4x cost on every scene to fix a problem
  that appears in two, and it changes `h`, which ADR-003 fixes for the world's lifetime.
- **Velocity clamping** (`|v| <= 0.5 * minExtent / h`). Two lines, and it silently lies about the
  physics: a projectile scene would cap out at a speed the user did not ask for.

## Consequences

- `sep` is signed everywhere in the engine, negative when overlapping
  (`factory/contracts/collide.md`). Every module must agree on this sign; a module that stores
  "penetration depth" as a positive number reintroduces the bug this ADR exists to avoid.
- A speculative contact exists while bodies are still apart, so `contactBegin` must fire on
  *touching* (`sep <= 0` or a non-zero normal impulse), not on manifold existence — otherwise
  `07-domino-rules` fires its rules a few centimetres early.
- The speculative margin is a tunable; too large and resting bodies acquire phantom contacts,
  too small and fast bodies tunnel. `solver-surgeon` owns the number, with a measurement.
- Angular tunnelling (a thin plank spinning fast) is **not** covered. Accepted, and it must be
  reported as such in `STATUS.md` rather than claimed.


---

## Amendment, 2026-12-04 (T021) — speculative contacts were not sufficient

**This ADR's conclusion was wrong, and the oracle proved it.** The claim that "a body arriving at
30 m/s therefore stops at the surface instead of passing through it" is false as written: measured,
a 0.1 m circle at 30 m/s passed a 0.1 m wall on **11 of 24 start phases**, and tunnelling began at
**9 m/s** — *below* the speed at which the body crosses the obstacle in one step.

The reason is arithmetic the original decision did not do. The swept broadphase AABB worked
correctly and always had; but `collidePair` then produces a manifold only up to
`COLLIDE.speculativeMargin = 0.04 m` of separation, **and that margin does not scale with closing
speed**. So a speculative contact could only catch a body whose per-sub-step travel was under
0.04 m — **2.4 m/s**. Above that, the body was stopped only when a sample happened to land inside
the wall, which is ordinary discrete detection and is exactly what this ADR set out to replace.

**Resolution:** §4 SHOULD sanctions three mechanisms — "continuous collision, speculative contacts,
or sub-stepping" — and this ADR implemented one. T021 added **adaptive sub-stepping**
(`src/core/world/substep.ts`): a sub-step is now `n` micro-steps, `n` derived from the fastest
awake body against the smallest relevant extent. Measured result: tunnelling moves from 9 m/s to
clean up to **150 m/s**, at a cost of **+10% solver time** at 200 and 300 bodies.

Speculative contacts are retained — they are what makes a resting contact behave well — but they
are no longer the anti-tunnelling mechanism. **Angular sweeping remains absent** and is still
reported rather than claimed: a fast-spinning thin plank can tunnel.
