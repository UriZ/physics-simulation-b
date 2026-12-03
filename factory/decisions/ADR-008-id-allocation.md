# ADR-008 — Id allocation for bodies, fields, joints and rules

**Status**: accepted · **Author**: core-architect · **Date**: 2026-12-04 · **Task**: T001

## Context

§2: `addBody` returns a string id and assigns one when `BodyDesc.id` is omitted; `addField`,
`addJoint` and `addRule` return handle ids that `remove(handleId)` consumes; `RuleDesc.id` is
optional. §3 requires an exact `serialize()` → `loadScene()` round-trip, and §1.4 requires
determinism. So ids must be deterministic, stable across a round-trip, and collision-free even
though scene JSON is untrusted and may contain duplicates.

## Decision

- **Four monotonic counters plus one uid counter**, all in the world, all serialised:
  `nextBody`, `nextField`, `nextJoint`, `nextRule`, `nextUid`.
- Generated ids are `b<n>`, `f<n>`, `j<n>`, `r<n>` with `n` from the matching counter. Counters
  never reset and never reuse a number, so a destroyed `b7` is never resurrected as a different
  body — which matters because rules and the UI hold ids.
- **A supplied id is used verbatim when free.** When it is taken, `#2`, `#3`, … is appended
  until it is free; the actual id is returned from `addBody`/`addJoint`/`addRule` and the
  collision is appended to `diagnostics()`. No throw, no `console.error` (§7.3).
- `RuleDesc.id`, when present and free, *is* the rule's handle id. `remove(handleId)` resolves
  by exact string against the field, then joint, then rule tables; the letter prefixes are a
  convention for generated ids, never a dispatch mechanism.
- **`uid` is separate from `id`**: a monotonic integer per body, never reused, used for the
  warm-start cache key and the contact/sensor touching sets. Body *indices* shift when a
  lower-indexed body is removed; uids do not.

## Alternatives rejected

- **Throwing on a duplicate id.** Defensible for `addBody` (a programmer error) and wrong for
  `loadScene`, where the input is a user's file. Two behaviours for the same situation is worse
  than one slightly surprising one, and `diagnostics()` keeps it honest rather than silent.
- **UUIDs or hashes.** Need entropy (§1.4 bans it) or a hash of mutable state, and they make
  every scene file unreadable for a human author.
- **Index-as-id** (`id = String(index)`). Breaks the moment a body is removed, because indices
  shift and a held id would silently refer to a different body.
- **One shared counter for all four handle kinds.** Makes `remove()` unambiguous but makes a
  scene diff noisy and loses the at-a-glance "`j3` is a joint" readability.

## Consequences

- `serialize()` must emit the counters, or a loaded world would re-issue `b0` and collide with
  a body that already exists under that name (ADR-011).
- The uid cap matters: the warm-start key packs `ua`, `ub` and `fid` into one double, so uids
  must stay below `2**19`. That is half a million bodies in one world's lifetime; the solver
  asserts it at insert rather than silently aliasing two contacts.
