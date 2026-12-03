# Traps — cross-cutting, carried forward from handoffs

Every implementer reads this before starting. It is the accumulated `## Traps` from completed
handoffs, filtered to the ones that will bite *someone else*. A trap that only affected its own
author stays in its task file.

Added mid-build because four parallel implementers were about to be briefed with the same eight
copy-pasted warnings, which is a sign the information belongs in shared state rather than in a
prompt. The orchestrator appends here when a handoff reveals something another role must know;
nothing is ever deleted, because a trap that stopped applying is still useful history.

---

## From the contracts (T001, `core-architect`)

- **`Infinity * 0 = NaN` is the most likely way to kill this engine.** One `mass * x` in the step
  path with a static body poisons every body it touches within one step, and the symptom
  (everything vanishes) looks nothing like the cause. Use `invMass`/`invInertia` only. There is
  no legitimate exception.
- **Never swap-with-last when removing a body.** It is the obvious optimisation, it passes every
  unit test, and it breaks the §3 round-trip only after a body has been destroyed *and* the scene
  saved and reloaded. ADR-009 forbids it.
- **The reference-face flip.** In polygon–polygon SAT, when the two candidate separations are
  nearly equal the reference face alternates between frames, feature ids change, warm starting
  resets every step, and a stack jitters for no visible reason. `collide.md` requires a
  `0.1 * linearSlop` bias towards keeping A's face. Not a micro-optimisation — do not drop it.
- **Speculative contacts are not touches.** A manifold exists up to `0.04 m` of separation
  (ADR-010). Firing `contactBegin` on manifold *existence* makes `07-domino-rules` score early
  and `05-newtons-cradle` fire five events before anything collides. `world.md` step 14 defines
  the touching criterion; use it.
- **Sort the broadphase pairs.** The sweep emits pairs in `minX` order, which is *not* ascending
  `(a, b)`. Without the re-sort, contact solve order depends on body positions and two logically
  identical worlds diverge.
- **`serialize()` that forgets the warm-start cache or the touching sets** passes a naive
  round-trip test (positions match at t0) and fails 120 steps later. `factory/gates/fixtures/
  runtime-probe.ts` tests exactly this; read it before implementing `serialize`.
- **`BodyState.position` is the body origin, not the centre of mass.** They differ only for a
  polygon whose point list is not centred on its own centroid.

## From foundation + bodies (T002, `physics-dev`)

- **`makeShape` returns `kind: 'polygon'` for a §2 `box`.** Anything switching on `Shape.kind`
  sees **two** kinds, never three. The `'box'` survives only in `BodyDesc`, which is what makes
  `serialize()` re-emit a box rather than a 4-point polygon.
- **`BodyFlag` lives in `src/core/bodies/flags.ts`** and is re-exported from `store.ts`. That is
  structural, not decorative: it is what keeps `store → {state, material, integrate}` acyclic.
  Importing `BodyFlag` from `store.ts` is fine; adding a *runtime* import of `store.ts` into
  `state.ts`, `material.ts` or `integrate.ts` creates a cycle. They import its types only.
- **Normals and perpendiculars produce `-0` on axis-aligned components** (`-ex/len` with
  `ex === 0`). Arithmetically identical to `0` and stable across runs, but `Object.is` and
  `toEqual` distinguish them — so an oracle comparing a normal against a literal `0` fails for a
  reason that has nothing to do with physics. Use `toBeCloseTo`, or `+0` normalisation, or expect
  `-0` deliberately.
- **`removeBodyAt` invalidates every index at or above `i`.** It rebuilds `byId`, but it cannot
  know about your contact list, joint indices, island membership or warm-start indices. Rebuild
  or remap them in the same sub-step. Caches keyed by `uid` need nothing.
- **`pushBody` sets `s.count` before writing the row** (so `recomputeMass` and `setOrigin` see a
  valid body) and calls `makeShape` before that (so a `RangeError` from a bad desc leaves the
  store uncorrupted). Preserve that order if you touch it.
- **No local alias of a typed array survives a `pushBody`.** The store deliberately contains no
  such alias anywhere: growth replaces every column. Write `s.cx[i]`, never
  `const cx = s.cx` across a possible growth.
- **`readBodyState` copies `tags`**, so a caller cannot mutate store state through the §2
  projection. A rule that needs to change tags must write `store.tags[i]` directly.
- **A static body is never reported `asleep: true`** even with the flag set, but `isAsleep(s, i)`
  reads the raw bit. `readBodyState` for anything user-visible, `isAsleep` for the step path.
- **`originOf`/`setOrigin` cannot round-trip bit-exactly for an arbitrary angle** — measured 2.3%
  of random triples off by one ULP, and the information is genuinely lost, not recoverable by a
  compensated subtraction. Mitigated by special-casing `localC === (0,0)`, so every circle and
  every box round-trips bit-identically. **Consequence for `serialize()`: write `cx, cy` directly
  and never re-derive the centre of mass from `BodyState.position`**, or reloading shifts
  off-centre polygons by an ULP and the §3 round-trip stops being exact.
- **`resolveMaterial` is per field, first *valid* match wins.** An out-of-range or non-finite
  candidate (`density: 0`, `friction: -1`, `NaN`) falls through to the next source rather than
  being stored. Every density written into the store must come from it, including after a
  `setMaterial` rule action — `recomputeMass` throws `RangeError` on a non-finite or non-positive
  density *deliberately*, so reaching that throw means a code path bypassed sanitisation.
  Untrusted scene values never throw; they fall back and are reported via `missing`.
