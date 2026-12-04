/**
 * Storage, the defensive copy, growth and order-preserving removal. Index order is evaluation
 * order (ADR-004), so removal shifting the tail down is a correctness requirement, not a style
 * choice: swap-with-last would silently reorder the rules that follow.
 */
import { describe, expect, it } from 'vitest'
import type { RuleDesc } from '../../../src/core/types'
import {
  createRuleStore, indexOfRule, pushRule, removeRuleAt,
} from '../../../src/core/rules/store'

const tick = (seconds: number): RuleDesc =>
  ({ when: { event: 'interval', everySeconds: seconds }, then: [{ do: 'score', amount: 1 }] })

describe('pushRule', () => {
  it('appends in order and starts the timer at zero', () => {
    const rs = createRuleStore()
    expect(pushRule(rs, tick(1), 'r0')).toBe(0)
    expect(pushRule(rs, tick(2), 'r1')).toBe(1)
    expect(rs.count).toBe(2)
    expect(rs.id).toEqual(['r0', 'r1'])
    expect(rs.timer[0]).toBe(0)
    expect(rs.timer[1]).toBe(0)
  })

  it('deep-copies the desc so a later mutation by the caller cannot change the world', () => {
    const rs = createRuleStore()
    const desc: RuleDesc = {
      id: 'given',
      when: { event: 'contact', a: 'ball', b: 'pad' },
      then: [{ do: 'spawn', at: 'contact', body: { shape: { kind: 'circle', radius: 1 }, position: { x: 1, y: 2 } } }],
    }
    pushRule(rs, desc, 'given')

    desc.id = 'mutated'
    ;(desc.when as { a: string }).a = 'mutated'
    desc.then.push({ do: 'score', amount: 99 })
    const spawn = desc.then[0] as { body: { position: { x: number } } }
    spawn.body.position.x = 99

    const stored = rs.desc[0]
    expect(stored.id).toBe('given')
    expect((stored.when as { a: string }).a).toBe('ball')
    expect(stored.then).toHaveLength(1)
    expect((stored.then[0] as { body: { position: { x: number } } }).body.position.x).toBe(1)
  })

  it('preserves fields it does not understand, so serialize() can re-emit verbatim', () => {
    const rs = createRuleStore()
    const desc = { ...tick(1), note: 'authored by hand', extras: [1, 2] } as unknown as RuleDesc
    pushRule(rs, desc, 'r0')
    expect(rs.desc[0]).toEqual(desc)
    expect(rs.desc[0]).not.toBe(desc)
  })

  it('never throws on a malformed desc — validation belongs to the UI (§7.3)', () => {
    const rs = createRuleStore()
    expect(() => pushRule(rs, {} as RuleDesc, 'r0')).not.toThrow()
    expect(() => pushRule(rs, { when: null, then: null } as unknown as RuleDesc, 'r1')).not.toThrow()
    expect(rs.count).toBe(2)
  })

  it('grows past the initial capacity without losing a timer', () => {
    const rs = createRuleStore()
    for (let k = 0; k < 40; k++) pushRule(rs, tick(k + 1), `r${k}`)
    for (let k = 0; k < 40; k++) rs.timer[k] = k * 0.25
    pushRule(rs, tick(99), 'r40')
    expect(rs.count).toBe(41)
    expect(rs.timer.length).toBeGreaterThanOrEqual(41)
    for (let k = 0; k < 40; k++) expect(rs.timer[k]).toBe(k * 0.25)
    expect(rs.timer[40]).toBe(0)
  })
})

describe('removeRuleAt', () => {
  it('shifts the tail down, keeping index order, and clears the vacated slot', () => {
    const rs = createRuleStore()
    for (let k = 0; k < 4; k++) pushRule(rs, tick(k + 1), `r${k}`)
    rs.timer[0] = 0.1
    rs.timer[1] = 0.2
    rs.timer[2] = 0.3
    rs.timer[3] = 0.4

    removeRuleAt(rs, 1)
    expect(rs.count).toBe(3)
    expect(rs.id).toEqual(['r0', 'r2', 'r3'])
    expect(Array.from(rs.timer.subarray(0, 4))).toEqual([0.1, 0.3, 0.4, 0])
    expect((rs.desc[1].when as { everySeconds: number }).everySeconds).toBe(3)
  })

  it('throws on an out-of-range index rather than corrupting the store', () => {
    const rs = createRuleStore()
    pushRule(rs, tick(1), 'r0')
    expect(() => removeRuleAt(rs, 1)).toThrow(RangeError)
    expect(() => removeRuleAt(rs, -1)).toThrow(RangeError)
    expect(() => removeRuleAt(rs, 0.5)).toThrow(RangeError)
    expect(rs.count).toBe(1)
  })
})

describe('indexOfRule', () => {
  it('finds a handle id and reports -1 for an unknown one', () => {
    const rs = createRuleStore()
    pushRule(rs, tick(1), 'a')
    pushRule(rs, tick(1), 'b')
    expect(indexOfRule(rs, 'b')).toBe(1)
    expect(indexOfRule(rs, 'nope')).toBe(-1)
    removeRuleAt(rs, 0)
    expect(indexOfRule(rs, 'b')).toBe(0)
  })
})
