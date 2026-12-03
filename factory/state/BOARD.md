# Board

Derived from `factory/state/tasks/`. Regenerate with `node factory/bin/board.mjs` — never
hand-edit, because the task files are the source of truth and this would drift.

**2 tasks** — 2 ready

| id | title | stage | owner | status | att | gates |
|---|---|---|---|---|---|---|
| T001 | Core decomposition and interface contracts | design | core-architect | ready | 1/2 | - |
| T002 | Foundation and bodies: types, math, PRNG, shapes, mass, store, integration | core-unit | physics-dev | ready | 1/3 | - |

Gates column: one character per gatekeeper verdict in order, P=PASS F=FAIL. `FP` means it was
sent back once and passed on the second attempt.
