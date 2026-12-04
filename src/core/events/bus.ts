/**
 * The event bus. Queue during a sub-step, dispatch once at the end of it.
 *
 * Two properties are contract rather than convenience:
 *
 *  - **Callbacks run only inside `flush()`**, never mid-solve, so a callback that mutates the
 *    world cannot invalidate an index the solver, the islands or the contact list are holding.
 *    The world calls `flush()` as the last statement of a sub-step (`world.md` step 17).
 *  - **A callback that throws is caught**, reported through the optional error sink, and the
 *    remaining callbacks still run: §7.3 requires that nothing escapes `step()` and that nothing
 *    reaches the console. One broken listener must not stop the simulation or silence its peers.
 *
 * Dispatch order is queue order within a sub-step, subscribers in subscription order (ADR-004).
 * Subscribers are stored in an array and iterated by index, never through a `Set` or `Map`, so
 * the order is the one the contract names and not an implementation detail.
 *
 * `flush()` detaches the queue before dispatching, so an event queued *by* a callback lands in
 * the next flush rather than extending the one in progress — otherwise a listener that queues in
 * response to its own event loops forever inside one sub-step.
 */
import type { EventName, SimEvent } from '../types'

export interface EventBus {
  /** Subscribes; the returned unsubscribe is idempotent and safe to call during a dispatch. */
  on(event: EventName, cb: (e: SimEvent) => void): () => void
  queue(e: SimEvent): void
  flush(): void
  clear(): void
}

interface Subscription {
  event: EventName
  cb: (e: SimEvent) => void
  live: boolean
}

/**
 * `onError` is how a thrown callback reaches `diagnostics()` without this module knowing what a
 * diagnostic is. The parameter is optional, so the contract's `createEventBus(): EventBus`
 * signature still describes it.
 */
export function createEventBus(onError?: (err: unknown, e: SimEvent) => void): EventBus {
  const subs: Subscription[] = []
  let queued: SimEvent[] = []
  /** Set while dispatching, so an unsubscribe inside a callback defers the array compaction. */
  let dispatching = false

  const compact = (): void => {
    for (let i = subs.length - 1; i >= 0; i--) if (!subs[i].live) subs.splice(i, 1)
  }

  return {
    on(event: EventName, cb: (e: SimEvent) => void): () => void {
      const sub: Subscription = { event, cb, live: true }
      subs.push(sub)
      return () => {
        // Idempotent: flipping a flag that is already false does nothing, and the array is only
        // compacted outside a dispatch so a live iteration cannot skip a subscriber.
        if (!sub.live) return
        sub.live = false
        if (!dispatching) compact()
      }
    },

    queue(e: SimEvent): void {
      queued.push(e)
    },

    flush(): void {
      if (queued.length === 0) return
      const batch = queued
      queued = []
      dispatching = true
      for (let i = 0; i < batch.length; i++) {
        const e = batch[i]
        for (let k = 0; k < subs.length; k++) {
          const sub = subs[k]
          if (!sub.live || sub.event !== e.type) continue
          try {
            sub.cb(e)
          } catch (err) {
            if (onError !== undefined) onError(err, e)
          }
        }
      }
      dispatching = false
      compact()
    },

    clear(): void {
      queued = []
    },
  }
}
