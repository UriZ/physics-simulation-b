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

## Gate — attempt 1 — 2026-12-04T00:19:18Z

**Verdict**: PASS

**Scripts**: `node factory/gates/gate.mjs core-unit --task T003`

```
GATE_RESULT PASS :: boundaries:PASS constraints:PASS unit:PASS
[PASS] boundaries (40ms) — 16 file(s) in boundary, 0 unowned, 0 forbidden
[PASS] constraints (8ms) — clean: 23 core files, no banned deps, no DOM/entropy in core
[PASS] unit (4434ms) — typecheck: PASS, tests: PASS, 24 files, 257 passed | 1 skipped
```

The tree is quiet (`git status` clean at `7f667e7`, all four wave-2 tasks handed off), so nothing
here is unattributable. `boundaries` lists 17 files "claimed by another task" — all wave-2 peers'
committed work, none of it reachable from `src/core/collide/**`.

| # | Acceptance item | Result | Evidence |
|---|---|---|---|
| 1 | gate exits 0 | PASS | `GATE_RESULT PASS` above; re-run by me, not pasted from the handoff |
| 2 | all contracted exports with exact signatures | PASS | `test/core/collide/exports.test.ts:13-34` pins the three modules' key sets and every arity (7/8/8/9/4). The surface is 4 pair functions + `collidePair` + `createManifold`/`resetManifold`/`COLLIDE`, which is what `collide.md` declares — see finding 5 on the brief's "five plus `collidePair`" |
| 3 | ≥1 hand-computed-literal test per shape pair, cases named in the handoff | PASS | 9 cases claimed; I re-derived all 9 from the vertex/normal layout independently and every literal in the tests matches my arithmetic. Details in finding 1 |
| 4 | `\|n\| = 1` and A→B for every pair type | PASS | `collide-pair.test.ts:107-108` two-sided `\|hypot-1\| < 1e-9` across all four pair types; `:88-92` fixes the direction per type. Also `circle-polygon.test.ts:137,191`, `polygon-polygon.test.ts:223,245`. See finding 3 for a weak duplicate |
| 5 | `fid` stable across steps, distinct within a 2-point manifold | PASS | `polygon-polygon.test.ts:88-98` (three "steps" of a settling box, `toEqual` on both ids); `:77-86` distinctness + `< 1<<13`; `:232` distinctness over 100+ swept configs. Weakened — see finding 2 |
| 6 | `false`, not NaN, for each degenerate case | PASS | concentric: `circle-circle.test.ts:73-80`, plus the 1e-300 sqrt-underflow case `:90-97`; centre exactly on a vertex: `circle-polygon.test.ts:117-124`; zero-length edge normal is unconstructible here — `makeShape` throws `RangeError` first (`src/core/shapes/shape.ts:122`, asserted at `test/core/foundation/shape.test.ts:139`), which is what `collide.md` specifies ("rejected at `makeShape` time") |
| 7 | swapped `collidePair` is the same geometry with a flipped normal | PASS | `collide-pair.test.ts:87-122`, all four pair types, comparing sorted `(px, py, sep)` triples at 9 decimals and `rev.n ≈ -fwd.n` |

**Residue findings**

1. **The hand-derived cases are genuinely hand-derived.** I re-derived each from the box vertex
   order `v0(-0.5,-0.5) v1(0.5,-0.5) v2(0.5,0.5) v3(-0.5,0.5)` and normals `n0(0,-1) n1(1,0)
   n2(0,1) n3(-1,0)` without reading the implementation's output:
   - circle–circle `(0,0)/(1.5,0)`, r=1: `sep = -0.5`, `t = 1 - 0.25 = 0.75`, point `(0.75,0)`,
     `n = (1,0)`. Matches `circle-circle.test.ts:22-27`.
   - circle–polygon face, c=(0,0.9) r=0.5: argmax is edge 2 at `s = 0.4`; `u1 = u2 = 0.5 > 0` so
     face region; `half = 0.45`; point `(0,0.45)`; `fid = (2<<6)|0 = 128`. Matches `:40-46`.
   - circle–polygon vertex, c=(0.75,0.75): edges 1 and 2 tie at `0.25`, `>` keeps `e=1`;
     `u2 = -0.25 ≤ 0` so vertex region on `j=2`; `dist = 0.25√2`; `sep = -0.1464466`;
     point `0.448223` — and the test writes that as `(0.5 + (0.75 - √½·0.5))/2`, i.e. the
     mid-point of the vertex and the circle's surface, which is an *independent* formulation of
     the point rather than a restatement of the code's `lx - nlx*half`. Matches `:66-74`.
   - circle–polygon region boundary, c=(0.5,0.9): `u1` is exactly `0`, so `u1 <= 0` takes the
     vertex branch on `v2`, and the vertex direction there *is* `(0,1)` — identical `sep` and
     point to the face case, only the tag differs (`fid = 129`). The continuity claim is real and
     the test asserts it. Matches `:90-96`.
   - circle–polygon centre inside, c=(0.1,0) r=0.2: separations `-0.4 / -0.6 / -0.5 / -0.5`,
     argmax edge 1, `sep = -0.6`, point `(0.2,0)`, `fid = 64`. Matches `:106-112`.
   - polygon–polygon face–face, A(0,0) B(0,0.8): `sepA = sepB = 0.3 - 0.5` *bit-exactly*; bias
     keeps A; ref edge 2, incident edge 0; neither endpoint clips (`d1 = 0` and `d0 = 0` on the
     two side planes, both inclusive); points `(∓0.5, 0.4)`, `fid` 128/129. Matches `:52-60,81-82`.
   - polygon–polygon 45° corner, `cy = 0.4 + √½`: B's bottom vertex is `v0` at world `(0,0.4)`;
     `sepA = -0.1`, `sepB = -0.42426` (I get `-0.4242641`, the handoff's `-0.4243`); A is the
     reference; `p1` clips at `f = 0.29289` to exactly `(0.5, 0.9)`, whose `s = 0.4 > 0.04` and is
     dropped; `count = 1` at `(0,0.45)`, `fid = 128`. Matches `:105-115`.
   - polygon–polygon clip, WIDE(2x1) + BOX at (0.8,0.9): incident span `[0.3,1.3]` clips to
     `[0.3,1.0]` at `f = 0.3`, both `sep = -0.1` at `y = 0.45`. Matches `:124-132`.
   - polygon–polygon triangle: centroid `(0,1/3)`, base at local `y = -1/3`, so world base
     `y = 0.45`, `sep = -0.05`, points `(±0.5, 0.475)`. Matches `:138-148`.

   No literal in any of the nine was copied from implementation output — several are expressed in
   a form the code does not compute (the vertex-region mid-point, the `0.4·θ²` bias band).

2. **Mutation sweep: 32 valid single-point defects, 25 killed, 7 survived.** Scratch copy at
   `…/scratchpad/mut`, verified byte-identical to `src/` by `diff -r` before and after; only
   `test/core/collide/**` was run. Two of my first-batch mutants were harness artifacts, not
   results: `M11` patched the `fid` formula inside a doc comment rather than the code (re-run
   correctly as `M11b`: KILLED, 9 failures) and `M22` failed to match on indentation (re-run as
   `M22b`: KILLED). Killed, with the first failing test named:

   | | mutant | killed by |
   |---|---|---|
   | M01 | circle–circle normal flipped B→A | `two unit circles 1.5 apart` (6 fail) |
   | M02 | `sep` sign flipped (penetration positive) | same (8 fail) |
   | M03 | contact point on A's surface, not mid-way | same (4 fail) |
   | M04 | concentric guard removed | `returns false for exactly concentric circles` |
   | M05 | circle–circle margin early-out removed | `returns false just past the margin` |
   | M06 | **`REF_BIAS = 0`** | `keeps A as the reference while B leads by less than 0.1 * linearSlop` |
   | M07 | bias flipped towards B | `has distinct feature ids…` (4 fail) |
   | M08 | polygon–polygon normal flipped | `is a 2-point manifold with n = (0,1)…` (8 fail) |
   | M10 | `fid` `refIsB` bit dropped | `describes the same geometry with the normal flipped and refIsB set` |
   | M11b | `fid` shift 6→5 | `circle above a box face` (9 fail) |
   | M13 | per-point margin filter removed | `is a 1-point manifold: the second clipped point is past the margin` |
   | M14 | circle–polygon vertex region removed | `circle off a box corner` (4 fail) |
   | M15 | on-vertex degenerate guard removed | `returns false with the centre exactly on a vertex` |
   | M16 | circle–polygon `refIsB` flip removed | `circle/polygon: the circle is A…` (4 fail) |
   | M17 | circle–polygon point on polygon surface | `circle above a box face` (6 fail) |
   | M18 | face/vertex tag dropped from `fid` | `circle off a box corner` (2 fail) |
   | M20 | incident face most parallel, not anti-parallel | 13 fail |
   | M21 | SAT support max instead of min | 13 fail |
   | M22b | polygon point left on the incident surface | `reads the angle columns…` (6 fail) |
   | M25 | circle–circle `fid` constant 1 | `two unit circles 1.5 apart` |
   | M26 | `fid` `refEdge` → constant 0 | `has distinct feature ids…` |
   | M28 | circle–polygon `refFeature` → constant 0 | `circle above a box face` (6 fail) |
   | M29 | reference edge direction `t` flipped | 13 fail |
   | M31 | `sep` stored negated | 9 fail |
   | M32 | `collidePair` reject always fires | 9 fail |

   The four defects the brief named specifically — flipped normal, bias disabled, broken `fid`
   packing, margin early-out removed — are all caught, except as noted in finding 2a below.

   **2a. The one survivor that matters: `M09` — the incident half of `fid` built from array order
   instead of the vertex index survives all 53 tests.** This is precisely what the contract
   forbids ("never from a counter, a hash of floats, or array order"). Replacing
   `packFid(refIsB, refEdge, ie)` / `(…, ie2)` at `src/core/collide/narrowphase.ts:334,341` with
   `packFid(refIsB, refEdge, c)` — the output slot counter — is invisible, because every
   `fid`-asserting test is a configuration where `ie = 0, ie2 = 1`, which the counter reproduces
   exactly (`:81-82`, `:115`, `:148`). The implementation is correct; the tests cannot tell.
   It is not an equivalent mutant — I found concrete counterexamples by sweep (400 A-angles ×
   40 B-angles × 30 offsets, unit boxes, `by = 0.85`), all 1-point manifolds whose surviving
   point is the *second* incident endpoint:

   ```
   aang=0.00000 bang=0.31416 b=(0.890,0.85)  fid=4290 = (1<<12)|(2<<6)|2   incident vertex 2
   aang=0.00000 bang=0.47124 b=(-1.000,0.85) fid=4099 = (1<<12)|(3<<6)|3   incident vertex 3
   ```

   A counter would report incident `0` for both. The failure mode is the exact one `fid` exists to
   prevent: as a rocking box drops from a 2-point to a 1-point manifold, the id of the surviving
   point would change and warm starting would reset. Not blocking — the shipped code is right —
   but the regression test for the engine's most load-bearing packing rule is missing, and a
   future "simplification" to `c` would pass the suite. **A test at one of the configurations
   above, asserting `m.fid[0] & 63` equals the incident vertex index, closes it.**

   **2b. `M19` — `collidePair`'s bounding-circle reject losing `+ MARGIN` survives**
   (`narrowphase.ts:366`). Verified behaviourally different, not equivalent: two r=0.5 circles at
   `(0,0)` and `(1.02,0)` give `collidePair = true, sep = 0.02` today and `false` with the margin
   dropped, because `reach` falls from 1.04 to 1.00. Every `collidePair` test is either deeply
   overlapping or 40 m apart, so the pair-level speculative band is untested — and ADR-010's
   anti-tunnelling rests on that band existing. One assertion closes it.

   **2c. `M24` — removing `m.count = 0` from `collidePair`'s reject path survives**
   (`narrowphase.ts:368`). The handoff claims "every `false` path sets `m.count = 0` … so a caller
   that ignores the return value cannot read a stale manifold as live". The claim is true of the
   code but untested: `collide-pair.test.ts:31-34` asserts `m.count === 0` on a *fresh* manifold,
   where the assertion is vacuous. Low severity (the contract's callers check the return value).

   **2d. `M27` — removing the "both endpoints outside the side plane" rejection survives**
   (`narrowphase.ts:296`). Without it the clip extrapolates (`f` outside `[0,1]`) and emits points
   off the end of the incident edge, undetected. Reachability measured over 1,115,904
   box/box, box/thin and thin/thin configurations whose independent SAT separation is within the
   margin on every axis: the rejection fires 216 times (104 on the first side plane, 112 on the
   second). See finding 4 for the behavioural consequence.

   **Survivors I classify as equivalent, not coverage gaps:**
   - `M12` (polygon–polygon `sepA > MARGIN` early-out removed, `:236`) is **provably
     performance-only**. For any clipped point, `s ≥ sepA`, because a clipped endpoint is a convex
     combination of two incident vertices and `sepA` is the minimum projection over all of them;
     so `sepA > MARGIN` implies both per-point filters reject and `c = 0`. And `refIsB` would
     require `sepB > sepA > MARGIN`, which the still-present second early-out catches. The
     early-out cannot change a result, only the work done.
   - `M23` (circle–polygon face argmax tie resolving to the higher index, `:107`) is equivalent
     on the tie that matters: in a vertex region the two tying edges collapse onto the same vertex
     feature, which is what `## Traps` claims and what I confirmed for c=(0.75,0.75) — `e` becomes
     2, `u1 = -0.25 ≤ 0`, `first = true`, `feature = 2`, identical output. It differs only for a
     circle centred exactly at a box's centre, where the answer is arbitrary either way.
   - `M30` (the `maxSep < 0` centre-inside branch disabled, `:115`) is a defensive guard. Over 451
     interior sample points across a box, a 3x0.1 plank, a flat triangle and a flat trapezoid,
     **zero** project outside the argmax face's span, so the `else` branch's face sub-case
     reproduces the result exactly. Keep the guard (if it were ever reached, the vertex branch
     would return an inward normal), but it is not testable with convex 2D shapes I could find.

3. **`circle-circle.test.ts:46` is a one-sided unit-length assertion.**
   `expect(Math.hypot(m.nx, m.ny) - 1).toBeLessThan(1e-9)` passes for *any* normal shorter than
   unit, including `(0,0)`. The missing `Math.abs` is present everywhere else
   (`circle-polygon.test.ts:137,191`, `polygon-polygon.test.ts:223`, `collide-pair.test.ts:107`).
   Not blocking: `collide-pair.test.ts:107-108` covers circle–circle two-sidedly through the
   dispatch, and `:22-23` pins `nx` to exactly 1 in the hand case. Advisory.

4. **Contract fidelity — one deviation worth recording, not blocking.** `collide.md` says the
   function "returns `false` when every candidate separation exceeds the margin"; the clip-based
   implementation can also return `false` for a pair whose SAT separation is *within* the margin
   on every axis, when the incident edge lies entirely off the end of the reference face's span
   (finding 2d: 216 of 1,115,904 in-margin configurations). I checked whether this can drop a real
   overlap: over **1,057,433 genuinely penetrating configurations** (`max(sepA, sepB) < 0`),
   **zero** returned `false`. So the deviation is confined to speculative, corner-glancing
   contacts — a small weakening of ADR-010's margin, never a missed touch. It is inherent to
   clip-based manifold generation (Box2D behaves the same) and the handoff does not claim
   otherwise, but it is also not mentioned anywhere, and a later agent debugging "why did this
   speculative contact not appear" would have to rediscover it.

5. **The acceptance list's item 2 is wrong, and that is the orchestrator's cost, not the
   specialist's.** The brief says "All five exported collide functions plus `collidePair`" = six;
   `collide.md` declares four pair functions plus `collidePair` = five. The handoff flagged this
   under `## Factory feedback` and built to the contract, which is the right call. Item 2 is
   marked PASS against the contract. A specialist who had believed the brief would have invented a
   sixth function to satisfy an unfalsifiable item.

6. **Handoff honesty: verified, no overclaims found.** Spot-checked claims against the code and my
   own measurements: the exact `sepA == sepB` bit-tie on axis-aligned boxes (confirmed), the
   `-0.4243` figure for B's best face in the 45° case (I get `-0.4242641`), `0.04` not being a
   representable double so "exactly at the margin" is untestable (confirmed —
   `1.04 - 1 = 0.040000000000000036`), `fid` packing as stated, zero allocation after module load
   (two module `Float64Array(64)` scratch buffers at `:185-186`, sized to `makeShape`'s real cap
   of 64 at `src/core/shapes/shape.ts:27`, and two module scalars). `## What is not done` is
   accurate and the three omissions are all contract-sanctioned (`raycast.ts` is MAY tier, no
   `index.ts` is declared, angular tunnelling is ADR-010's). The `## Traps` section is the most
   valuable artefact on this task file.

**Blocking**: none.

**Advisory**

- **Promote to `factory/state/TRAPS.md`** (the invariant-engineer and `solver-surgeon` both need
  these and they will otherwise die here): the `-0`-on-axis-aligned-normals consequence for
  `toEqual(0)`; contact points are **mid-way between the two surfaces, not on A's surface** (a
  solver assuming A's surface is off by `sep/2`); `findMaxSeparation` is non-reentrant through
  module scalars; the circle's `fid` half is a region tag and the polygon's half is an edge index
  in a face region but a **vertex** index in a vertex region; a `false` return means the pair is
  not solved at all for that sub-step.
- **Close the three coverage gaps (2a, 2b, 2c) in a follow-up**, ideally as oracle work rather
  than by re-opening T003: an incident-vertex-index assertion at one of the `M09` configurations
  above, a `collidePair` speculative-band assertion at `(0,0)/(1.02,0)`, and a stale-manifold
  assertion that pre-loads `m.count = 2` before the reject. 2a is the one worth doing — it is the
  regression test for the contract's most load-bearing rule.
- Add `Math.abs` to `circle-circle.test.ts:46` (finding 3).
- `circle-polygon.test.ts:168` is named "the highest legal feature index" but a 64-gon at angle 0
  puts its top face at edge 15 or 16, not 63. The 13-bit budget assertion is still valid; the name
  overclaims. Rotating the n-gon so edge 63 is the contact face would make it do what it says.
- Record finding 4 in `STATUS.md` alongside the angular-tunnelling limitation, since both are
  stated weakenings of ADR-010 rather than silent ones.
