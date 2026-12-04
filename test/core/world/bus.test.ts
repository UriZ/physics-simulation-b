/**
 * The event bus on its own: dispatch order, unsubscription, and the two properties §7.3 depends
 * on — a throwing listener neither escapes nor silences its peers, and an event queued *by* a
 * listener lands in the next flush rather than extending the one in progress.
 */
import { describe, expect, it, vi } from 'vitest'
import { createEventBus } from '../../../src/core/events/bus'
import type { SimEvent } from '../../../src/core/types'

const ev = (name: string): SimEvent => ({ type: 'emit', name })

describe('createEventBus', () => {
  it('dispatches in queue order, subscribers in subscription order', () => {
    const seen: string[] = []
    const bus = createEventBus()
    bus.on('emit', (e) => { seen.push(`first:${e.name}`) })
    bus.on('emit', (e) => { seen.push(`second:${e.name}`) })
    bus.queue(ev('a'))
    bus.queue(ev('b'))
    expect(seen).toEqual([])          // nothing runs until flush
    bus.flush()
    expect(seen).toEqual(['first:a', 'second:a', 'first:b', 'second:b'])
  })

  it('only delivers to subscribers of the event name', () => {
    const bus = createEventBus()
    const begin = vi.fn()
    const end = vi.fn()
    bus.on('contactBegin', begin)
    bus.on('contactEnd', end)
    bus.queue({ type: 'contactBegin', a: 'x', b: 'y' })
    bus.flush()
    expect(begin).toHaveBeenCalledTimes(1)
    expect(end).not.toHaveBeenCalled()
  })

  it('clears the queue after a flush, so no event is delivered twice', () => {
    const bus = createEventBus()
    const cb = vi.fn()
    bus.on('emit', cb)
    bus.queue(ev('once'))
    bus.flush()
    bus.flush()
    expect(cb).toHaveBeenCalledTimes(1)
  })

  it('returns an idempotent unsubscribe', () => {
    const bus = createEventBus()
    const cb = vi.fn()
    const off = bus.on('emit', cb)
    off()
    off()
    off()
    bus.queue(ev('x'))
    bus.flush()
    expect(cb).not.toHaveBeenCalled()
  })

  it('honours an unsubscribe issued from inside a dispatch without skipping a peer', () => {
    const seen: string[] = []
    const bus = createEventBus()
    let offSecond = (): void => {}
    bus.on('emit', () => { seen.push('first'); offSecond() })
    offSecond = bus.on('emit', () => { seen.push('second') })
    bus.on('emit', () => { seen.push('third') })
    bus.queue(ev('a'))
    bus.queue(ev('b'))
    bus.flush()
    // The compaction is deferred to the end of the dispatch, so 'third' is not skipped by an
    // array that shrank underneath the loop; 'second' is gone from the second event on.
    expect(seen).toEqual(['first', 'third', 'first', 'third'])
  })

  it('catches a throwing listener, reports it, and still runs the rest', () => {
    const errors: string[] = []
    const bus = createEventBus((err) => { errors.push((err as Error).message) })
    const after = vi.fn()
    bus.on('emit', () => { throw new Error('listener exploded') })
    bus.on('emit', after)
    bus.queue(ev('x'))
    expect(() => bus.flush()).not.toThrow()
    expect(after).toHaveBeenCalledTimes(1)
    expect(errors).toEqual(['listener exploded'])
  })

  it('defers an event queued by a listener to the next flush', () => {
    const seen: string[] = []
    const bus = createEventBus()
    bus.on('emit', (e) => {
      seen.push(e.name ?? '')
      if (e.name === 'first') bus.queue(ev('second'))
    })
    bus.queue(ev('first'))
    bus.flush()
    expect(seen).toEqual(['first'])
    bus.flush()
    expect(seen).toEqual(['first', 'second'])
  })

  it('clear() drops queued events without dispatching them', () => {
    const bus = createEventBus()
    const cb = vi.fn()
    bus.on('emit', cb)
    bus.queue(ev('x'))
    bus.clear()
    bus.flush()
    expect(cb).not.toHaveBeenCalled()
  })
})
