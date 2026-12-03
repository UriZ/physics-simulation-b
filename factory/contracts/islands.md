# Contract — islands: connectivity, solve partitioning, sleep

An island is a maximal set of dynamic bodies connected by non-sensor contacts and joints. Two
reasons it exists: the solver converges better on small groups, and sleeping is only sound at
island granularity — a box resting on a box that is still moving must not sleep (ADR-006/007).

## Exports

```ts
// src/core/islands/build.ts
export interface IslandSet {
  count: number
  bodyStart: Int32Array      // index into `bodies` for island k
  bodyCount: Int32Array
  bodies: Int32Array         // body indices, grouped by island, ascending within an island
  contactStart: Int32Array   // index into `contacts` for island k
  contactCount: Int32Array
  contacts: Int32Array       // indices into the ContactArray, ascending within an island
  jointStart: Int32Array
  jointCount: Int32Array
  joints: Int32Array         // indices into the JointStore, ascending within an island
  islandOf: Int32Array       // per body index: island id, or -1 for static bodies
}
export function createIslandSet(capacity?: number): IslandSet
/** contactA/contactB are the body indices of each live contact, in ContactArray order.
 *  jointA/jointB likewise, with -1 for a world anchor. Static bodies are never unioned. */
export function buildIslands(s: BodyStore,
                             contactA: Int32Array, contactB: Int32Array, contactCount: number,
                             jointA: Int32Array, jointB: Int32Array, jointCount: number,
                             out: IslandSet): void

// src/core/islands/sleep.ts
export function updateSleep(s: BodyStore, islands: IslandSet, h: number): void
export function wakeBody(s: BodyStore, i: number): void      // clears Asleep, zeroes sleepTimer
export function wakeIsland(s: BodyStore, islands: IslandSet, island: number): void
export function sleepCandidate(s: BodyStore, i: number): boolean

// src/core/islands/tuning.ts — solver-surgeon owns these numbers.
export const SLEEP = {
  linearTolerance: 0.05,     // m/s
  angularTolerance: 0.05,    // rad/s
  timeToSleep: 0.5,          // seconds continuously below both tolerances
} as const
```

## Invariants

- Partition: every dynamic body appears in exactly one island; every static body appears in
  `islandOf` as `-1` and in no island's `bodies` list. A static body therefore never links two
  islands — ten boxes on one ground plane are ten separate islands when they are not touching
  each other.
- Every contact and joint whose dynamic endpoints are in island k is listed under island k
  exactly once. A contact between a dynamic body and a static body belongs to the dynamic
  body's island. A contact between two static bodies is never produced.
- **Island order**: islands are numbered in ascending order of their lowest member body index,
  so island 0 contains the lowest-indexed dynamic body. Members, contacts and joints are each
  ascending within an island. This is the solve order (ADR-004) and changing it changes results.
- An island sleeps only when *every* dynamic member satisfies `sleepCandidate` and has
  `sleepTimer >= SLEEP.timeToSleep`. Sleeping is all-or-nothing per island.
- On sleep: every member gets `BodyFlag.Asleep` set and `vx = vy = w = 0` exactly. On wake:
  the flag is cleared and `sleepTimer = 0`; velocities are left as they are.
- `buildIslands` is a pure function of its arguments. Union-find must iterate edges in the given
  array order and bodies in index order; the resulting partition is unique but the *numbering*
  is not, which is why the ordering rule above is mandatory rather than cosmetic.
- A sleeping body's state is bit-stable: after an island sleeps, its members' positions,
  angles and velocities must not change by a single bit until something wakes it.

## Conventions

- `sleepCandidate(s, i)` is `|v| < SLEEP.linearTolerance && |w| < SLEEP.angularTolerance` and
  `BodyFlag.NeverSleep` unset. It does not look at contacts. Static bodies return `false` and
  report `asleep: false` in §2 `BodyState` — "asleep" describes a dynamic body that stopped,
  and reporting a static body as asleep would make the UI's sleep overlay meaningless.
- `updateSleep` runs **after** the solve and position integration of a sub-step, so the timer
  measures post-solve velocity. Per dynamic body: candidate → `sleepTimer += h`, otherwise
  `sleepTimer = 0`. Then per island, sleep or do nothing.
- **What wakes a body** (this list is exhaustive and the pipeline must implement all of it):
  a new broadphase pair with an awake body; a contact or joint whose other end is awake;
  removal of a body it was touching; any §2 mutation aimed at it — `applyImpulse` from a rule,
  `setMaterial`, an inspector edit routed through the world, the mouse drag joint.
- **What does not wake a body**: gravity, any force field, a sensor overlap, a `score` or `emit`
  rule action, or `stats()`. Fields must not wake sleepers — a world-sized drag field would
  otherwise keep all 300 bodies awake forever and `08-stress-300` would never hold 60 fps.
- Sleeping bodies skip velocity and position integration and are skipped by the solver, but they
  keep their AABBs and stay in the broadphase (`factory/contracts/broadphase.md`).
- `sleepTimer` and the `Asleep` flag live in `BodyStore` and are serialised, because §3 requires
  sleep state to survive the round-trip exactly.

## Ownership

- `src/core/islands/**`
- `test/core/islands/**`

## Dependencies

- `factory/contracts/foundation.md`
- `factory/contracts/bodies.md`

## Out of scope

- Solving anything. This module partitions and decides wakefulness; `factory/contracts/solver.md`
  does the arithmetic.
- Persistent islands across steps. Islands are rebuilt every sub-step from scratch — a persistent
  structure would be state that `serialize()` has to round-trip for no gain at 300 bodies.
- Per-island sub-stepping or per-island iteration counts.
