/**
 * The keyboard map.
 *
 * §5 makes shortcuts a MUST *and* requires them to be discoverable from inside the app, so the
 * two properties worth testing are that every chord resolves to what it claims and that the help
 * overlay cannot drift out of date — the overlay is generated from `BINDINGS`, so the second is
 * checked by asserting that every binding has a label and a group and that `helpGroups()` loses
 * none of them.
 *
 * The ambiguity this file exists to pin down is the shift layer: `C` is the circle tool and
 * `⇧ C` toggles the contacts overlay, so a binding that tolerated shift would shadow the other.
 */
import { describe, expect, it } from 'vitest'
import type { Action, KeyChord } from '../../src/app/shortcuts'
import { BINDINGS, helpGroups, match, normaliseKey } from '../../src/app/shortcuts'

const chord = (key: string, mods: Partial<KeyChord> = {}): KeyChord => ({ key, ...mods })

describe('match', () => {
  it('maps the simulation controls', () => {
    expect(match(chord(' '))).toBe('play-pause')
    expect(match(chord('.'))).toBe('step')
    expect(match(chord('ArrowRight'))).toBe('step')
    expect(match(chord('r'))).toBe('reset')
    expect(match(chord('R'))).toBe('reset')
  })

  it('maps every tool to both its letter and its digit', () => {
    const pairs: [string, string, Action][] = [
      ['v', '1', 'tool-select'],
      ['c', '2', 'tool-circle'],
      ['b', '3', 'tool-box'],
      ['p', '4', 'tool-polygon'],
      ['f', '5', 'tool-field'],
      ['j', '6', 'tool-joint'],
    ]
    for (const [letter, digit, action] of pairs) {
      expect(match(chord(letter)), letter).toBe(action)
      expect(match(chord(digit)), digit).toBe(action)
    }
  })

  it('keeps the shift layer separate from the unshifted letters', () => {
    // This is the whole point of the `shift` flag: `c` is a tool, `⇧ C` is a debug layer.
    expect(match(chord('c'))).toBe('tool-circle')
    expect(match(chord('c', { shiftKey: true }))).toBe('toggle-contacts')
    expect(match(chord('v'))).toBe('tool-select')
    expect(match(chord('v', { shiftKey: true }))).toBe('toggle-velocity')
    expect(match(chord('j'))).toBe('tool-joint')
    expect(match(chord('j', { shiftKey: true }))).toBe('toggle-joints')
    expect(match(chord('a', { shiftKey: true }))).toBe('toggle-aabb')
    expect(match(chord('s', { shiftKey: true }))).toBe('toggle-sleep')
  })

  it('does not bind a bare key that only exists on the shift layer', () => {
    // `a` alone is nothing — the AABB layer needs shift. A binding that ignored the modifier
    // would make the letter unusable for anything else later.
    expect(match(chord('a'))).toBeNull()
  })

  it('requires the command modifier where it is declared, and refuses it where it is not', () => {
    expect(match(chord('s', { ctrlKey: true }))).toBe('save')
    expect(match(chord('s', { metaKey: true }))).toBe('save')
    expect(match(chord('o', { metaKey: true }))).toBe('open')
    expect(match(chord('z', { metaKey: true }))).toBe('undo')
    // `Ctrl R` is the browser's reload; the app must not steal it.
    expect(match(chord('r', { ctrlKey: true }))).toBeNull()
    expect(match(chord('b', { metaKey: true }))).toBeNull()
  })

  it('does not let undo shadow redo', () => {
    // The table lists `Ctrl Z` before `Ctrl ⇧ Z`, so the shift guard is what separates them.
    expect(match(chord('z', { metaKey: true }))).toBe('undo')
    expect(match(chord('z', { metaKey: true, shiftKey: true }))).toBe('redo')
    expect(match(chord('z', { ctrlKey: true, shiftKey: true }))).toBe('redo')
    expect(match(chord('y', { ctrlKey: true }))).toBe('redo')
  })

  it('matches a key that can only be typed with shift held', () => {
    // `?` and `+` cannot be produced without shift on most layouts, so a shift-less binding has
    // to tolerate it for those glyphs specifically.
    expect(match(chord('?', { shiftKey: true }))).toBe('help')
    expect(match(chord('?'))).toBe('help')
    expect(match(chord('/'))).toBe('help')
    expect(match(chord('+', { shiftKey: true }))).toBe('zoom-in')
    expect(match(chord('='))).toBe('zoom-in')
    expect(match(chord('-'))).toBe('zoom-out')
    expect(match(chord('_', { shiftKey: true }))).toBe('zoom-out')
  })

  it('maps the edit and view actions', () => {
    expect(match(chord('Delete'))).toBe('delete')
    expect(match(chord('Backspace'))).toBe('delete')
    expect(match(chord('d'))).toBe('duplicate')
    expect(match(chord('0'))).toBe('frame-all')
    expect(match(chord('g'))).toBe('toggle-grid')
    expect(match(chord('h'))).toBe('toggle-hud')
    expect(match(chord('Escape'))).toBe('cancel')
  })

  it('leaves the whole Alt layer to the browser', () => {
    for (const key of [' ', 'r', 'c', 'z', 'Delete']) {
      expect(match(chord(key, { altKey: true })), key).toBeNull()
    }
  })

  it('returns null rather than throwing for junk', () => {
    expect(match(chord(''))).toBeNull()
    expect(match({ key: undefined as unknown as string })).toBeNull()
    expect(match(chord('F7'))).toBeNull()
    expect(match(chord('Tab'))).toBeNull()
  })

  it('is case-insensitive', () => {
    for (const b of BINDINGS) {
      for (const key of b.keys) {
        const upper = key.toUpperCase()
        const mods: Partial<KeyChord> = {}
        if (b.mod === true) mods.ctrlKey = true
        if (b.shift === true) mods.shiftKey = true
        expect(match(chord(upper, mods)), `${upper} ${JSON.stringify(mods)}`).not.toBeNull()
      }
    }
  })
})

describe('no chord is bound twice', () => {
  it('has a unique (keys, mod, shift) signature per binding, except deliberate aliases', () => {
    const seen = new Map<string, Action>()
    for (const b of BINDINGS) {
      for (const key of b.keys) {
        const signature = `${key}|${b.mod === true}|${b.shift === true}`
        const existing = seen.get(signature)
        // Two bindings may share a signature only if they are the same action (an alias such as
        // `Ctrl Y` and `Ctrl ⇧ Z` both meaning redo live on *different* signatures, so in
        // practice this must never collide at all).
        expect(existing === undefined || existing === b.action,
               `${signature} is bound to both ${existing} and ${b.action}`).toBe(true)
        seen.set(signature, b.action)
      }
    }
  })
})

describe('the help overlay cannot drift', () => {
  it('shows every binding exactly once', () => {
    const shown = helpGroups().flatMap(g => g.items)
    expect(shown).toHaveLength(BINDINGS.length)
    for (const b of BINDINGS) expect(shown).toContain(b)
  })

  it('gives every binding a human label and a display string', () => {
    for (const b of BINDINGS) {
      expect(b.label.length, `${b.action} has no label`).toBeGreaterThan(2)
      expect((b.display ?? b.keys[0]).length, `${b.action} has no display`).toBeGreaterThan(0)
      expect(b.group).toBeTruthy()
    }
  })

  it('covers every action the app can run', () => {
    // A new `Action` with no binding would be unreachable from the keyboard and absent from the
    // help panel; this is what makes the two lists one list.
    const actions = new Set(BINDINGS.map(b => b.action))
    const expected: Action[] = [
      'play-pause', 'step', 'reset',
      'tool-select', 'tool-circle', 'tool-box', 'tool-polygon', 'tool-field', 'tool-joint',
      'delete', 'duplicate', 'save', 'open', 'undo', 'redo',
      'toggle-contacts', 'toggle-aabb', 'toggle-velocity', 'toggle-sleep', 'toggle-joints',
      'toggle-grid', 'toggle-hud', 'zoom-in', 'zoom-out', 'frame-all', 'help', 'cancel',
    ]
    for (const action of expected) expect(actions.has(action), action).toBe(true)
    expect(actions.size).toBe(expected.length)
  })

  it('groups in a stable order with nothing orphaned', () => {
    expect(helpGroups().map(g => g.group))
      .toEqual(['Simulation', 'Tools', 'Edit', 'View', 'Debug layers'])
    for (const g of helpGroups()) expect(g.items.length).toBeGreaterThan(0)
  })
})

describe('normaliseKey', () => {
  it('lower-cases printable and named keys alike', () => {
    expect(normaliseKey('A')).toBe('a')
    expect(normaliseKey('Delete')).toBe('delete')
    expect(normaliseKey('ArrowRight')).toBe('arrowright')
    expect(normaliseKey(' ')).toBe(' ')
    expect(normaliseKey(undefined as unknown as string)).toBe('')
  })
})
