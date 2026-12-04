# Board

Derived from `factory/state/tasks/`. Regenerate with `node factory/bin/board.mjs` — never
hand-edit, because the task files are the source of truth and this would drift.

**6 tasks** — 1 ready, 1 done, 4 gated

| id | title | stage | owner | status | att | gates |
|---|---|---|---|---|---|---|
| T001 | Core decomposition and interface contracts | design | core-architect | ready | 1/2 | - |
| T002 | Foundation and bodies: types, math, PRNG, shapes, mass, store, integration | core-unit | physics-dev | done | 1/3 | - |
| T003 | Narrowphase: circle-circle, circle-polygon, polygon-polygon SAT, manifolds | core-unit | physics-dev | gated | 1/3 | - |
| T004 | Broadphase: sort-and-sweep with swept AABBs and ordered pairs | core-unit | physics-dev | gated | 1/3 | - |
| T005 | Joints: distance (rigid and soft) and revolute with motor and limits | core-unit | physics-dev | gated | 1/3 | - |
| T006 | Islands, sleep policy and waking | core-unit | physics-dev | gated | 1/3 | - |

Gates column: one character per gatekeeper verdict in order, P=PASS F=FAIL. `FP` means it was
sent back once and passed on the second attempt.
