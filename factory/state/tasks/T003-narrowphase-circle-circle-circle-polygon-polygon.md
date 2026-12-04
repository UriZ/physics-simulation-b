---
id: T003
title: Narrowphase: circle-circle, circle-polygon, polygon-polygon SAT, manifolds
stage: core-unit
owner: physics-dev
status: gated
attempt: 1
base: 34c2b7cb097cbfcc57983368af6b1d89315ddca0
budget: 3
allowed:
  - src/core/collide/**
  - test/core/collide/**
forbidden: []
depends_on:
  - T002
contracts:
  - factory/contracts/collide.md
---

## Brief

Implement `factory/contracts/collide.md`: the narrowphase. Pure geometry — shapes and transforms
in, a `Manifold` out, no world state read or written. That purity is deliberate and it is what
lets the `invariant-engineer` test all three shape pairs standalone, so do not reach for the
`BodyStore` for anything except in `collidePair`.

This is the highest-risk module in the engine. A manifold with a slightly wrong normal produces
motion that looks entirely plausible and is wrong, and nothing downstream will tell you.

### Do this before you trust any of it

Verify each pair function against a case you worked out by hand, and put those cases in the
tests with the hand-computed numbers as literals, not as whatever the code produced:

- two unit circles at `(0,0)` and `(1.5,0)` → `n = (1,0)`, `sep = -0.5`, point at `(0.75, 0)`
- a circle against a box **face**, against a box **vertex**, and exactly on the **boundary**
  between the two regions
- two axis-aligned unit boxes overlapping by 0.2 in Y → a 2-point manifold, both `sep = -0.2`,
  `n = (0,1)` or `(0,-1)` depending on which is A
- a box rotated 45° resting on a box corner → 1-point manifold
- the separations at and just past `speculativeMargin`, confirming `false` past it

### Specifics that matter

- `(nx, ny)` points **from A to B** and that is the direction §2 `SimEvent.normal` reports, so
  nothing downstream flips it. Assert `|n| - 1 < 1e-9` in a test, not just by inspection.
- **`sep` is signed and negative when overlapping.** There is no second field anywhere with the
  opposite sign; "penetration depth" means `-sep`. Keep it that way.
- **The reference-face bias is contract, not polish** (`0.1 * linearSlop` towards keeping A's
  face). Without it a stack jitters for a reason nobody will trace back to here. See
  `factory/state/TRAPS.md`.
- **Feature ids**: `fid = (refIsB ? 1 << 12 : 0) | ((refFeature & 63) << 6) | (incidentFeature & 63)`.
  Build it from feature *indices* only — never a counter, never a hash of floats, never array
  order — because warm starting matches on it across steps and the solver packs it into a key.
  Test that `fid` is stable across two steps of a box resting on a box, and distinct for the two
  points of a 2-point manifold.
- Degenerate inputs return `false`, never `NaN`: exactly concentric circles (foundation's
  `normalize` returns `{0,0}` rather than NaN — rely on it), a contact point exactly on a vertex,
  a zero-length edge normal.
- Allocate nothing on the hot path; all output goes into the caller's `Manifold`.

## Acceptance

- [ ] `node factory/gates/gate.mjs core-unit --task T003` exits 0
- [ ] All five exported collide functions plus `collidePair`, `createManifold`, `resetManifold`
      and the `COLLIDE` tuning object exist with the contract's exact signatures
- [ ] Each of the three shape pairs has at least one test with hand-computed expected numbers as
      literals; state in your handoff which cases you hand-derived
- [ ] A test asserts `|n| = 1` and the A→B direction for every pair type
- [ ] A test asserts `fid` stability across steps and distinctness within a 2-point manifold
- [ ] A test asserts `false` (not a manifold, not NaN) for each degenerate case listed above
- [ ] `collidePair(s, ia, ib, m)` and the swapped call describe the same geometry with a flipped
      normal — tested

## Handoff — physics-dev — 2026-12-04T00:07:43Z

**Result**: DONE

**Gates**: `GATE_RESULT PASS :: boundaries:PASS constraints:PASS unit:PASS`

`boundaries`: 16 files in boundary, 0 unowned, 0 forbidden. `unit`: `typecheck: PASS`,
`tests: PASS` — 23 test files, 255 passing, 1 skipped, of which 53 are mine across 6 files in
`test/core/collide/`.

Two transient reds along the way, both from other tasks in flight, both since cleared — recorded
because the next agent will probably hit the same two:

- `boundaries:FAIL — UNOWNED: .claude/agents/gatekeeper.md`. Last modified in `22392e2`, an
  orchestrator commit after this task's `base: 34c2b7cb`, so the diff-from-base picked it up and
  no task's `allowed:` list claimed it. Cleared by the orchestrator's in-flight rewrite of
  `factory/gates/boundaries.mjs`. I did not touch the gate (PREAMBLE rule 2).
- `unit:FAIL` on two `test/core/joints/revolute.test.ts` motor assertions, from T005's then-
  uncommitted `src/core/joints/solve.ts`. Nothing in `src/core/joints` or `test/core/joints`
  references `collide`; T005 fixed it mid-flight. My 53 collide tests passed in every run.

**Files touched**:
- `src/core/collide/tuning.ts`
- `src/core/collide/manifold.ts`
- `src/core/collide/narrowphase.ts`
- `test/core/collide/exports.test.ts`
- `test/core/collide/manifold.test.ts`
- `test/core/collide/circle-circle.test.ts`
- `test/core/collide/circle-polygon.test.ts`
- `test/core/collide/polygon-polygon.test.ts`
- `test/core/collide/collide-pair.test.ts`

**What I did**:

- `collideCircleCircle`: distance, signed `sep = d - ra - rb`, normal `d/|d|`, contact point
  `ca + n*(ra + sep/2)` — on A's surface then half the separation along the normal, which is the
  mid-point between the two surfaces. `fid = 0` (neither shape has a feature index).
- One implementation, `polygonCircle`, behind both circle–polygon entry points. The circle centre
  goes into the polygon's local frame, argmax over the edge normals picks the candidate face, then
  three branches: centre inside the polygon (deepest face), face region, vertex region
  (vertex-to-centre direction). `collideCirclePolygon` calls it with the polygon as the reference
  and `refIsB = true`, which flips the normal and sets bit 12 of `fid`; points and `sep` are
  identical between the two orders, asserted by `Object.is`-grade equality in the tests.
- `collidePolygonPolygon`: SAT over both bodies' edge normals (`findMaxSeparation`, incident
  vertices transformed once into the reference's local frame by a *relative* rotation), reference
  face chosen by greatest separation with the `0.1 * linearSlop` bias towards A, incident face
  chosen as the most anti-parallel, then the incident edge is clipped against the reference face's
  two side planes and each surviving point is kept only if its `sep <= speculativeMargin`.
- `collidePair` fills `m.a`/`m.b` first (even on a `false` return), does a conservative
  bounding-circle reject against `boundingRadius + boundingRadius + margin`, then dispatches on
  `Shape.kind`. It reads only `shape`, `cx`, `cy`, `angle` from the store.
- Zero allocation after module load: two `Float64Array(64)` scratch buffers for the SAT and two
  module scalars (`msEdge`, `msSep`) so `findMaxSeparation` returns two numbers without an
  object. A test asserts the caller's four buffers are the same objects after 50 calls.
- Every `false` path sets `m.count = 0` before returning, so a caller that ignores the return
  value cannot read a stale manifold as live.

**Hand-derived cases** (computed on paper first, then written into the tests as literals; the
derivations are in each test file's header comment):

1. circle–circle: unit circles at `(0,0)`/`(1.5,0)` → `n=(1,0)`, `sep=-0.5`, point `(0.75,0)`.
2. circle–polygon **face**: 1x1 box at origin, r=0.5 circle at `(0,0.9)` → `n=(0,1)`,
   `sep=-0.1`, point `(0,0.45)`, `fid=128` = `(edge 2 << 6) | face`.
3. circle–polygon **vertex**: same box, circle at `(0.75,0.75)` → `n=(1,1)/sqrt(2)`,
   `sep=0.25*sqrt(2)-0.5=-0.146447`, point `(0.448223,0.448223)`, `fid=129` = `(v2<<6)|vertex`.
4. circle–polygon **region boundary**: circle at `(0.5,0.9)`, exactly on the face/vertex divide →
   the vertex direction *is* `(0,1)` there, so the numbers are identical to case 2 (`sep=-0.1`,
   point `(0.5,0.45)`); only the `fid` tag differs. That continuity is the assertion.
5. circle–polygon **centre inside**: r=0.2 circle at `(0.1,0)` → shallowest face is the right one,
   `n=(1,0)`, `sep=-0.6`, point `(0.2,0)`. No NaN.
6. polygon–polygon **face–face**: two 1x1 boxes, A at `(0,0)`, B at `(0,0.8)` → 2 points
   `(-0.5,0.4)` and `(0.5,0.4)`, both `sep=-0.2`, `n=(0,1)`, `fid` 128 and 129.
7. polygon–polygon **1-point**: 1x1 box at 45° with its bottom vertex 0.1 inside a 1x1 box's top
   face (`cy = 0.4 + sqrt(0.5)`) → clipping yields `sep=-0.1` at `(0,0.4)` and `sep=+0.4` at
   `(0.5,0.9)`; the second is past the margin, so `count = 1`, point `(0,0.45)`, `fid=128`.
8. polygon–polygon **clipping**: 2x1 box at origin, 1x1 box at `(0.8,0.9)` → incident span
   `[0.3,1.3]` clipped to `[0.3,1.0]`, both `sep=-0.1` at `y=0.45`.
9. polygon–polygon **non-box**: triangle `(-0.5,0) (0.5,0) (0,1)` base-down 0.05 into a box →
   2 points at `(±0.5, 0.475)`, both `sep=-0.05`.

**What is not done**:

- `src/core/collide/raycast.ts` — MAY tier, explicitly out of scope in the contract. Not created.
- No `src/core/collide/index.ts`. The contract does not declare one; `world.md`'s implementer
  imports `./collide/narrowphase` and `./collide/manifold` directly.
- Angular tunnelling is still uncovered, per ADR-010. Nothing here changes that.

**Numbers**:

- `fid` packing, as built: `(refIsB ? 1<<12 : 0) | ((refFeature & 63) << 6) | (incidentFeature & 63)`.
  - circle–circle: `0`.
  - circle–polygon: `refFeature` is the polygon's **edge** index in a face region and its
    **vertex** index in a vertex region; the circle has no features, so `incidentFeature` is the
    region tag, `0 = face`, `1 = vertex`. This is deliberate — see `## Traps`.
  - polygon–polygon: `refFeature` is the reference **edge** index, `incidentFeature` is the
    incident **vertex** index of the end of the incident edge each point came from, clipped or
    not. `ie != ie+1` for any polygon, so the two points of a 2-point manifold are *always*
    distinct, and clipping never changes an id.
- Reference-face bias band, measured: tilting A by `theta` in the two-stacked-boxes configuration
  makes `sepB` exceed `sepA` by about `0.4 * theta^2`. A keeps the reference face up to
  `theta = 0.03` rad and B takes it at `theta = 0.05` rad, i.e. the crossing is at
  `theta ~ 0.035` rad, exactly where `0.4*theta^2 = 0.1*linearSlop = 5e-4`. Both ends of that
  band are asserted; the test fails if the bias is removed.
- Exact tie: two axis-aligned boxes overlapping in Y give `sepA == sepB` *bit-exactly*, so the
  tie-break is load-bearing on the most common configuration in the engine, not an edge case.
- Degenerate-point floor, measured over 480k box–box configurations (A at 400 angles, B at 40
  angles x 30 offsets): the minimum distance between the two points of a 2-point manifold is
  **0.080 m**. The clip does not collapse to a duplicate point in practice, so I added no
  dedupe tolerance. Deepest penetration produced in that sweep: 0.448 m.
- `COLLIDE.speculativeMargin = 0.04` is not a representable double, so "exactly at the margin" is
  not a testable state: a 1.04-unit gap computes as `0.040000000000000036` and is already
  rejected. The tests bracket it at `margin ± 1e-7` instead.
- Cost: `findMaxSeparation` is O(nR * nI) and runs twice, so a box–box pair is 32 dot products
  plus the clip. No early-out inside the loops (an early-out would make the result depend on
  vertex order, which ADR-004 forbids reasoning about loosely); the bounding-circle reject in
  `collidePair` is where distant pairs die.

**Requests**:

- **To the orchestrator**: resolved while I was running, so this is a confirmation rather than a
  request — `.claude/**` needs to stay orchestrator-owned in `boundaries.mjs`. No specialist can
  own a role definition, so any task whose `base` predates a `.claude/` commit goes red on a file
  no agent could have written.
- **To `solver-surgeon` / whoever implements `world.md` step 14**: a speculative contact has
  `sep > 0` and `count >= 1`. Manifold existence is not a touch (ADR-010). Nothing in this module
  tries to tell you which is which beyond the sign of `sep`.
- **To `solver-surgeon`**: the `0.1 * linearSlop` bias is implemented as
  `refIsB = sepB > sepA + 0.1 * COLLIDE.linearSlop`, i.e. strictly one-sided towards A. If you
  retune `linearSlop` you move the hysteresis band with it; the band width is what stops the
  reference face flapping, so shrinking `linearSlop` without re-measuring the band is how stack
  jitter comes back.

**Traps**:

- **`sep` is the only signed quantity and it is negative when overlapping.** If you catch yourself
  writing `depth` or `penetration` as a positive number, write `-m.sep[k]` at the point of use and
  do not store it. ADR-010's whole failure mode is two modules disagreeing about this sign.
- **The circle's half of `fid` is a region tag, not a feature index** (`0` face, `1` vertex), and
  the polygon's half is an **edge** index in a face region but a **vertex** index in a vertex
  region. Those two index spaces collide numerically, which is exactly why the tag exists. Do not
  "simplify" it to the winning edge index: two edges share a vertex, the argmax between them flips
  at the bisector as a circle rolls over the corner, and the `fid` would change on every frame of
  a ball rolling across a flat floor made of boxes. Keyed on the vertex, it does not.
- **Two edges tie for the argmax whenever a circle is in a vertex region**, exactly, in binary.
  Both ties resolve to the lower index and then collapse onto the same vertex feature, so the
  answer is stable — but if you add an early-out or reorder the loop you will break that and the
  only symptom will be warm starting quietly resetting.
- **`m.nx`/`m.ny` can be `-0`** on an axis-aligned normal: `refIsB` negates, and `-ex/len` with
  `ex === 0` already produces `-0` in `makeShape` (T002's trap, still live). `toEqual(0)` and
  `Object.is(x, 0)` fail against it. Use `toBeCloseTo`.
- **`findMaxSeparation` is not reentrant.** It returns through the module scalars `msEdge`/`msSep`
  and uses the module scratch `incX`/`incY`, both to keep the hot path allocation-free. Read both
  scalars into locals immediately, before the second call. Any future worker/parallel narrowphase
  needs per-context scratch — and ADR-004 rules out parallelism anyway.
- **`sqrt(dx*dx + dy*dy)` underflows to exactly 0 for separations below ~1e-154**, so two circles
  1e-300 apart take the concentric branch and return `false`. That is the right answer here, but
  the same pattern elsewhere in the engine would silently turn a tiny distance into a division by
  zero. Tested.
- **Degenerate inputs return `false`, which means the pair is not solved at all.** A circle whose
  centre lands exactly on a polygon vertex passes straight through for that sub-step. That is the
  contract's choice (an undefined normal is worse), but it is a behaviour, not an absence of one,
  and it is only exactly reachable at `angle === 0` — rotating the vertex to world space and
  unrotating it inside the function does not round-trip bit-exactly, so at any other angle the
  local distance is ~1e-17 and you get a unit normal in an arbitrary direction instead. Same
  family as T002's `originOf`/`setOrigin` ULP trap.
- **Contact points are mid-way between the two surfaces, not on A's surface.** The contract's
  prose says both ("lie on the surface of A, mid-way along the normal between the two surfaces");
  the brief's hand-checked literal `(0.75, 0)` for unit circles 1.5 apart is unambiguously the
  mid-point, so mid-point is what every pair function produces. A solver that assumes the point
  is on A will be off by `sep/2` along the normal.
- **The incident-face tie on a 45° corner contact is real**: both of the lower faces of a
  45°-rotated box are equally anti-parallel to a horizontal reference face, and `Math.cos(PI/4)`
  and `Math.sin(PI/4)` differ by one ULP, so which one wins is decided by rounding. It does not
  matter here only because both faces share the contacting vertex and the `fid` is keyed on that
  vertex. A `fid` scheme keyed on the incident *edge* would have flapped. Worth knowing before
  anyone changes the packing.

**Factory feedback**:

- The brief's acceptance list says "all five exported collide functions plus `collidePair`", but
  `collide.md` declares four pair functions and `collidePair` — five in total. I built to the
  contract and added `test/core/collide/exports.test.ts` to pin the surface and the arities, but
  a count that disagrees with the contract it points at costs an agent a read of both documents
  to work out which is authoritative, and in the worst case invents a sixth function.
