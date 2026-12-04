# Board

Derived from `factory/state/tasks/`. Regenerate with `node factory/bin/board.mjs` — never
hand-edit, because the task files are the source of truth and this would drift.

**23 tasks** — 1 ready, 22 done

| id | title | stage | owner | status | att | gates |
|---|---|---|---|---|---|---|
| T001 | Core decomposition and interface contracts | design | core-architect | ready | 1/2 | - |
| T002 | Foundation and bodies: types, math, PRNG, shapes, mass, store, integration | core-unit | physics-dev | done | 1/3 | - |
| T003 | Narrowphase: circle-circle, circle-polygon, polygon-polygon SAT, manifolds | core-unit | physics-dev | done | 1/3 | P |
| T004 | Broadphase: sort-and-sweep with swept AABBs and ordered pairs | core-unit | physics-dev | done | 1/3 | P |
| T005 | Joints: distance (rigid and soft) and revolute with motor and limits | core-unit | physics-dev | done | 1/3 | P |
| T006 | Islands, sleep policy and waking | core-unit | physics-dev | done | 1/3 | P |
| T007 | Fields: uniform, radial and drag, with region restriction | core-unit | physics-dev | done | 1/3 | P |
| T008 | Rules: declarative interactions and all six actions | core-unit | physics-dev | done | 1/3 | P |
| T009 | Contact solver: sequential impulses, friction, warm starting, position pass | core-unit | physics-dev | done | 1/3 | P |
| T010 | Fix D001 ghost body and D003 weak assertions in bodies | core-unit | physics-dev | done | 1/2 | P |
| T011 | Close coverage gaps D008-D012 in collide and broadphase tests | core-unit | invariant-engineer | done | 1/2 | P |
| T012 | World pipeline: public surface, event bus, sensors, serialize and loadScene | core-impl | physics-dev | done | 1/3 | P |
| T013 | Eight benchmark scenes with behavioural assertions | scenes | scene-author | done | 1/3 | - |
| T014 | Physics oracle suite: determinism, conservation, round-trip, settle, roll | oracle | invariant-engineer | done | 1/3 | - |
| T015 | Application: viewport, tools, inspector, debug overlay, scene IO, test hooks | app-impl | ui-dev | done | 1/3 | - |
| T016 | Stability pass: normal-then-friction, relax pass, iteration counts, stack settle | stability | solver-surgeon | done | 1/3 | P |
| T017 | WorldInternal contacts() accessor and field ids in serialize | core-impl | physics-dev | done | 1/2 | - |
| T018 | Fix D028 simultaneous elastic chain restitution; investigate D029 | stability | solver-surgeon | done | 1/3 | - |
| T019 | Close D031 world-pipeline coverage gaps | core-impl | invariant-engineer | done | 1/2 | - |
| T020 | Verify the SPEC §7 automation contract in a real browser | browser-qa | browser-qa | done | 1/3 | - |
| T021 | Fix D032 anti-tunnelling at the speeds §4 is about | stability | solver-surgeon | done | 1/3 | - |
| T022 | Fix D035 disabled §7 controls, D036 scene-menu race, D037 stepTimeMs zeroing | app-impl | ui-dev | done | 1/2 | - |
| T023 | STATUS.md: adversarially audit every MUST and SHOULD claim | report | spec-auditor | done | 1/2 | - |

Gates column: one character per gatekeeper verdict in order, P=PASS F=FAIL. `FP` means it was
sent back once and passed on the second attempt.
