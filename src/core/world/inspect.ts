/**
 * `contacts()`: the live contact set, read off the solver's constraint array for the §5 debug
 * overlay's "contact points and normals". Not §2 — the same precedent as `diagnostics()` and
 * `editBody()` on `WorldInternal`.
 *
 * It exists because the §2 surface exposes only `stats().contactCount`, and the event bus carries
 * `point`/`normal` on `contactBegin` alone. A UI built on events can therefore only draw each
 * pair's **first-touch** position for as long as the pair stays in the touching set, which looks
 * right for a settled stack and is visibly stale for a rolling circle or a sliding box.
 *
 * Three conventions, all inherited rather than invented here, because a second module with the
 * opposite sign is how two halves of an engine come to disagree (`collide.md` Conventions):
 *
 *  - **`normal` points from `a` to `b`**, matching §2 `SimEvent.normal` and `ContactConstraint`.
 *  - **`separation` is signed and negative when overlapping.** There is deliberately no
 *    positive-depth companion field; the engine stores separation and only separation.
 *  - **`a`/`b` are §2 body ids**, not store indices: indices shift on `removeBodyAt` and the app
 *    never sees them. They are resolved through the uid snapshot `prune()` takes (see
 *    `WorldState.contactUidA`), so a body destroyed by a rule in the same sub-step drops its
 *    contacts rather than renaming them.
 *
 * Two things a reader must know about *when* this data is from, both consequences of the pipeline
 * rather than of this function:
 *
 *  - The point, normal and separation are the geometry `prepareContacts` captured at step 8 — so
 *    they describe the pose *before* `integratePositions` (step 10), up to one sub-step of motion
 *    behind the bodies an overlay draws beside them. That is the only contact geometry the engine
 *    computes; re-running the narrowphase to refresh it would cost a second narrowphase per frame.
 *  - **A sleeping island has no contacts at all.** The pipeline drops a pair with no
 *    awake-and-dynamic side (step 5), so a settled pile produces no constraints and its markers
 *    vanish. Correct behaviour, not a bug — the touching *set* is carried forward across sleep
 *    (`carryFrozen`) but the constraints it came from are gone.
 *
 * One entry per contact **point**, not per pair: a box resting on the ground has two, and both
 * are wanted. `impulse` is accordingly that point's accumulated normal impulse (`ContactPoint.jn`);
 * summing a pair's entries reproduces the `SimEvent.impulse` that `contactBegin` reports for the
 * whole manifold. Allocating is fine — this is called at debug rate, and only when the overlay is
 * on.
 */
import type { Vec2 } from '../types'
import type { WorldState } from './state'
import { indexOfUid } from './state'

export interface ContactView {
  /** §2 body id. `normal` points from here towards `b`. */
  a: string
  b: string
  point: Vec2
  normal: Vec2
  /** Signed; negative when the two shapes overlap. */
  separation: number
  /** This point's accumulated normal impulse, in N·s. */
  impulse: number
}

export function readContacts(st: WorldState): ContactView[] {
  const s = st.s
  const out: ContactView[] = []
  for (let i = 0; i < st.contacts.count; i++) {
    const c = st.contacts.items[i]
    const ia = indexOfUid(st, st.contactUidA[i])
    const ib = indexOfUid(st, st.contactUidB[i])
    // A body the destroy queue removed at step 16. Its contacts were real last sub-step and are
    // meaningless now; `bodyRemoved` is the event that says so.
    if (ia < 0 || ib < 0) continue
    const a = s.id[ia], b = s.id[ib]
    for (let p = 0; p < c.count; p++) {
      const cp = c.points[p]
      out.push({
        a,
        b,
        point: { x: cp.px, y: cp.py },
        normal: { x: c.nx, y: c.ny },
        separation: cp.sep,
        impulse: cp.jn,
      })
    }
  }
  return out
}
