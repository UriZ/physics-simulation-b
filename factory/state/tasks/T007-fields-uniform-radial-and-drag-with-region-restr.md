---
id: T007
title: Fields: uniform, radial and drag, with region restriction
stage: core-unit
owner: physics-dev
status: ready
attempt: 1
base: 7f667e72255c51b47c90f7eaf172cb306e1f33b2
budget: 3
allowed:
  - src/core/fields/**
  - test/core/fields/**
forbidden: []
depends_on:
  - T002
contracts:
  - factory/contracts/fields.md
---

## Brief

Implement `factory/contracts/fields.md`: the three §2 field kinds — `uniform`, `radial`, `drag` —
each restrictable to a `Region` (`all`, `aabb`, `circle`). All three are §4 MUST.

### What the spec actually says, which is easy to get subtly wrong

- `uniform.force` is **force per unit mass** (§2 comment). So it is an *acceleration*: apply it as
  `v += force * h`, not `v += force * invMass * h`. A heavy and a light body must respond
  identically, exactly as gravity does. Getting this backwards produces a field that looks right
  until two different masses enter it.
- `radial.strength` **positive attracts** (§2). Sign errors here are invisible in a still frame
  and obvious in `06-attractor`, which is the scene that grades it.
- `falloff` is `'none' | 'linear' | 'inverseSquare'`, and `fields.md` fixes the magnitudes as
  `strength`, `strength/r` and `strength/r²`. Do not invent a different normalisation —
  `scene-author` derives `06-attractor`'s orbital radii from these exact formulas, so changing
  them silently breaks that scene's assertions.
- `drag.linear` and the optional `drag.angular` oppose motion. `fields.md` gives `maxDragFactor`
  to stop a large `linear * h` from reversing a body's velocity instead of damping it — a drag
  that overshoots zero is an energy *source* and will show up in an energy oracle as injection.
- Region membership is tested **at the centre of mass** (`fields.md`), not by shape overlap. State
  that in a test so nobody later "improves" it into an overlap test and changes every scene.

### Non-negotiable interactions with what already exists

- **Fields never wake a sleeper** — `ADR-006` and `factory/state/TRAPS.md`. A world-sized drag
  field would otherwise keep all 300 bodies awake forever and `08-stress-300` would never hold
  60 fps. There is already a test in `test/core/islands/sleep.test.ts` asserting a per-step force
  does not wake a sleeper; do not break it, and skip sleeping bodies when accumulating.
- Gravity is **not** a field — it lives in `src/core/bodies/integrate.ts`. Do not reimplement it.
- Static bodies are unaffected: skip them rather than relying on `invMass === 0`, and never write
  `mass * x` anywhere (`TRAPS.md`, the `Infinity * 0` trap).
- `minRadius = 1e-3` guards the radial singularity. A body exactly at the attractor centre must
  produce a finite force, not `Infinity` or `NaN`.

### Tests

- Each field kind × each region kind, including a body just inside and just outside each region
  boundary.
- Two bodies of very different mass in a `uniform` field get bit-identical velocity change
  (`Object.is`, not `toBeCloseTo`) — this is the per-unit-mass requirement.
- `radial` with positive strength pulls *towards* the centre; each `falloff` matches its
  closed-form magnitude at two radii.
- A body at the exact attractor centre stays finite.
- `drag` with an absurdly large `linear` damps towards zero and never reverses velocity.
- A sleeping body in every field kind is untouched and stays asleep.
- Determinism: the same world with fields stepped twice is bit-identical.

## Acceptance

- [ ] `node factory/gates/gate.mjs core-unit --task T007` exits 0
- [ ] Every export in the contract exists with its exact signature
- [ ] All three field kinds × all three region kinds work, each with a boundary test
- [ ] `uniform` is per-unit-mass, proven by a bit-identical heavy-vs-light test
- [ ] Each `falloff` matches its closed form; positive `strength` attracts
- [ ] A body at the radial centre produces a finite force
- [ ] `drag` cannot reverse velocity at any `linear` value
- [ ] Sleeping and static bodies are skipped — tested, and the existing islands sleep test still
      passes
