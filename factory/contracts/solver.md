# Contract — solver: contact constraints, friction, restitution, warm starting

Sequential impulses with warm starting and a pseudo-velocity position pass (ADR-002). This is
the module that decides whether a ten-box stack stands still, so it is also the module whose
constants are owned by `solver-surgeon` and live in exactly one file.

## Exports

```ts
// src/core/solver/contacts.ts
export interface ContactPoint {
  px: number; py: number        // world contact point
  rax: number; ray: number      // point - A.com, captured at prepare time
  rbx: number; rby: number
  sep: number                   // signed separation from the manifold
  normalMass: number            // 1 / (effective mass along n)
  tangentMass: number
  bias: number                  // velocity bias: restitution and speculation, see Conventions
  jn: number                    // accumulated normal impulse (warm-started)
  jt: number                    // accumulated tangent impulse (warm-started)
  fid: number
}
export interface ContactConstraint {
  a: number; b: number          // body indices
  nx: number; ny: number        // from A to B
  friction: number; restitution: number
  count: number
  points: [ContactPoint, ContactPoint]
}
export interface ContactArray { count: number; items: ContactConstraint[] }

export function createContactArray(capacity?: number): ContactArray
/** Converts manifolds to constraints, pulling warm-start impulses from the cache by
 *  (uidA, uidB, fid). Non-contact pairs (sensor, both-static, both-asleep) must already be
 *  filtered out by the caller. */
export function prepareContacts(s: BodyStore, manifolds: Manifold[], n: number,
                                cache: WarmStartCache, out: ContactArray): void
export function warmStartContacts(s: BodyStore, c: ContactArray): void
export function solveContactVelocities(s: BodyStore, c: ContactArray, h: number,
                                       useBias: boolean): void
export function solveContactPositions(s: BodyStore, c: ContactArray): number  // max remaining overlap
export function storeImpulses(s: BodyStore, c: ContactArray, cache: WarmStartCache): void

// src/core/solver/warmstart.ts
export interface WarmStartEntry { ua: number; ub: number; fid: number; jn: number; jt: number }
export interface WarmStartCache { map: Map<number, WarmStartEntry>; }   // key: see Conventions
export function createWarmStartCache(): WarmStartCache
export function pruneWarmStartCache(cache: WarmStartCache, liveKeys: Set<number>): void
export function exportWarmStart(cache: WarmStartCache): WarmStartEntry[]   // sorted, see below
export function importWarmStart(cache: WarmStartCache, entries: WarmStartEntry[]): void

// src/core/solver/tuning.ts — solver-surgeon owns these numbers. Nobody else edits them.
export const SOLVER = {
  velocityIterations: 8,
  positionIterations: 3,
  baumgarte: 0.2,              // position-pass fraction of the overlap removed per iteration
  linearSlop: 0.005,           // metres of overlap left alone, matches COLLIDE.linearSlop
  maxLinearCorrection: 0.2,    // metres per position iteration
  restitutionThreshold: 0.5,   // m/s of approach below which restitution is dropped
} as const
```

## Invariants

- `jn >= 0` after every iteration: contacts push, never pull. `|jt| <= friction * jn` after
  every iteration (the Coulomb cone), which is what makes static and dynamic friction a single
  mechanism rather than two cases.
- A static body's velocity is never changed by this module (its `invMass`/`invInertia` are 0, so
  the impulse application is a no-op by construction — do not special-case it with `mass`).
- No `NaN` and no `Infinity` reaches a velocity: `normalMass` and `tangentMass` are set to 0 when
  the effective mass is 0 (two static bodies, which the caller should not have passed anyway),
  and the impulse is then skipped.
- Determinism: constraints are solved in `ContactArray` index order, points in `0..count-1`
  order, and that order comes from the sorted pair list (ADR-004). Warm-start values are read
  from a `Map` by key but **never iterated** during the step.
- `exportWarmStart` returns entries sorted ascending by `(ua, ub, fid)`, so the serialised form
  is canonical and two equal worlds serialise byte-identically.
- `solveContactPositions` returns the largest remaining overlap in metres, so the oracle can
  assert a penetration bound without reaching inside the solver.
- Energy: with `restitution 0` and `friction 0`, total kinetic energy after a sub-step never
  exceeds the pre-step value plus the work done by gravity. The position pass must use
  pseudo-velocities that are discarded, never add to `vx/vy/w`, which is the usual way a
  Baumgarte solver injects energy and launches a stack.

## Conventions

- **Velocity bias.** Per point, computed once in `prepareContacts`:
  - approaching faster than `restitutionThreshold` → `bias = -e * vRelNormal` (restitution);
  - otherwise if `sep > 0` (speculative, ADR-010) → `bias = sep / h`, which permits exactly
    enough approach to close the gap this sub-step and no more;
  - otherwise → `bias = 0`. Overlap is removed by the position pass, not by a velocity push.
  `useBias` is false on the final velocity iteration pass only if `solver-surgeon` adds a relax
  pass; the default pipeline passes `true` throughout.
- **Combination rules**: `friction = sqrt(fa * fb)` (geometric mean),
  `restitution = max(ea, eb)`. Both are fixed here so no caller re-derives them differently.
- **Solve order inside one iteration**: friction (tangent) first using the *current* `jn`, then
  the normal impulse. Both points of a manifold are solved point-by-point, not as a block.
- **Warm-start key**: `key = ua * 2**32 + ub * 2**13 + fid`, with `ua < 2**19`, `ub < 2**19` and
  `fid < 2**13` asserted at insert. The maximum is below `2**52`, so the key is an exact double
  and no hashing or string concatenation is needed. `ua`/`ub` are body **uids**, never body
  indices — indices shift when a lower-indexed body is removed.
- Impulses are applied with scalar locals; no `Vec2` allocation inside the iteration loops.
- `restitution` of a resting contact is dropped by the threshold, which is what stops a stack of
  boxes with `restitution 0.2` from buzzing forever. Changing the threshold is a tuning decision
  and belongs in a `solver-surgeon` handoff with a before/after number.

### Orchestrator amendment, 2026-12-04 — ADR-013

Three corrections, all from T009's measurements. See
`factory/decisions/ADR-013-solver-order-and-restitution-energy.md` for the reasoning.

1. **`bias` is the minimum admissible normal velocity.** The original Conventions block gave
   `bias = -e * vRelNormal` for restitution and `bias = sep / h` for speculation, which cannot both
   be literal with one field and one solve expression. Restitution is as written; speculation is
   **`-sep / h`** — the stated magnitude, negated. ADR-010 is unaffected: it fixes the magnitude.
2. **Constraint order is normal first, then friction** (was friction first). Friction-first makes
   `|jt| <= friction * jn` only approximately true, because the normal pass that follows lowers
   `jn` after `jt` was clamped — measured at 7.9e-5 relative worst case. Normal-then-friction makes
   the §4 MUST cone invariant exact, and matches Box2D 2.4/3.x.
3. **Joints are solved before contacts, per island** — `world.md` step 9 is the pipeline authority
   and this contract disagreed with it. Related, and accepted: `solveContactVelocities` needs **no**
   island range. Islands share no dynamic body, and a static body shared across islands cannot
   carry coupling because every write to it is multiplied by a zero inverse mass, so all-joints-
   then-all-contacts in ascending index order is bit-identical to a per-island loop. Do not "fix"
   the missing range.

### Orchestrator amendment 2, 2026-12-04 — after the T016 stability pass

1. **`SOLVER` tuning values are now `velocityIterations: 24` and `relaxIterations: 4`** (new
   field). The original starting values (8 / none) are stale. Chosen from a measured table at 200
   and 300 bodies against the §5 60 fps budget; see T016's handoff.
2. **`applyRestitution(s: BodyStore, c: ContactArray): void` is a new export**, and the solve is
   now three-stage: `velocityIterations` biased sweeps → `relaxIterations` sweeps with
   `useBias: false` → `applyRestitution` once (Box2D 3.x's scheme).
3. **`useBias: false` drops the restitution target ONLY — the speculative limit survives it.**
   The original sentence said it drops both. That is wrong here and the reason is specific to
   ADR-002's choice of a pseudo-position pass: because the position pass writes no velocity, the
   only velocity biases that exist are restitution and speculation. Dropping speculation in the
   relax sweeps lets a fast body pass through the surface it was meant to stop at; dropping
   restitution is the whole point of relaxing.
4. **The cone invariant is now exact and needs no qualification**: `|jt| <= friction * jn` after
   every iteration, including after `applyRestitution`. Measured 0 excursion over 400 seeded
   scenes, against 22.29 relative under the old friction-first order.

## Ownership

- `src/core/solver/**`
- `test/core/solver/**`

## Dependencies

- `factory/contracts/foundation.md`
- `factory/contracts/bodies.md`
- `factory/contracts/collide.md`
- `factory/contracts/islands.md`
- `factory/contracts/joints.md`

## Out of scope

- Deciding which bodies are awake or which island a contact belongs to
  (`factory/contracts/islands.md`); the solver is handed a contact range and solves it.
- Joint equations (`factory/contracts/joints.md`). The solver *calls* the joint solve functions
  inside its iteration loop; it does not contain them.
- Sensor contacts. The solver must never receive one; if it does, that is a pipeline defect in
  `factory/contracts/world.md` and the solver should not defend against it.
- Conveyor surfaces and one-way platforms (stretch). Hooks: a per-constraint `tangentSpeed`
  added to the tangent bias, and a normal-direction filter applied in `prepareContacts`.
