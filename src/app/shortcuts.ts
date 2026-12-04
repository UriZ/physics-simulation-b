/**
 * The keyboard map, as data.
 *
 * §5 makes shortcuts a MUST *and* requires them to be discoverable from inside the app, so this
 * table is the single source for both the dispatcher and the `?` help overlay — a shortcut cannot
 * exist without a label, and the help panel cannot drift out of date, because there is nowhere
 * else to add a binding.
 *
 * DOM-free: `match` takes the four modifier booleans and the key, so `test/app/shortcuts.test.ts`
 * can assert the whole mapping without a browser, including that nothing is bound twice.
 */

export type Action =
  | 'play-pause' | 'step' | 'reset'
  | 'tool-select' | 'tool-circle' | 'tool-box' | 'tool-polygon' | 'tool-field' | 'tool-joint'
  | 'delete' | 'duplicate'
  | 'save' | 'open' | 'undo' | 'redo'
  | 'toggle-contacts' | 'toggle-aabb' | 'toggle-velocity' | 'toggle-sleep' | 'toggle-joints'
  | 'toggle-grid' | 'toggle-hud'
  | 'zoom-in' | 'zoom-out' | 'frame-all'
  | 'help' | 'cancel'

export interface Binding {
  /** Lower-cased `KeyboardEvent.key`, or a `Key…` name for the non-printing ones. */
  keys: string[]
  action: Action
  /** True when the binding requires the platform's command modifier (Ctrl, or Cmd on a Mac). */
  mod?: boolean
  shift?: boolean
  label: string
  group: 'Simulation' | 'Tools' | 'Edit' | 'View' | 'Debug layers'
  /** What the help panel shows. Defaults to the first key, title-cased. */
  display?: string
}

export const BINDINGS: Binding[] = [
  { keys: [' '], action: 'play-pause', label: 'Run / pause', group: 'Simulation', display: 'Space' },
  { keys: ['.', 'arrowright'], action: 'step', label: 'Single step', group: 'Simulation', display: '. or →' },
  { keys: ['r'], action: 'reset', label: 'Reset scene', group: 'Simulation', display: 'R' },

  { keys: ['v', '1'], action: 'tool-select', label: 'Select tool', group: 'Tools', display: 'V or 1' },
  { keys: ['c', '2'], action: 'tool-circle', label: 'Circle tool', group: 'Tools', display: 'C or 2' },
  { keys: ['b', '3'], action: 'tool-box', label: 'Box tool', group: 'Tools', display: 'B or 3' },
  { keys: ['p', '4'], action: 'tool-polygon', label: 'Polygon tool', group: 'Tools', display: 'P or 4' },
  { keys: ['f', '5'], action: 'tool-field', label: 'Field tool', group: 'Tools', display: 'F or 5' },
  { keys: ['j', '6'], action: 'tool-joint', label: 'Joint tool', group: 'Tools', display: 'J or 6' },

  { keys: ['delete', 'backspace'], action: 'delete', label: 'Delete selection', group: 'Edit', display: 'Del' },
  { keys: ['d'], action: 'duplicate', label: 'Duplicate selection', group: 'Edit', display: 'D' },
  { keys: ['s'], action: 'save', mod: true, label: 'Save scene to file', group: 'Edit', display: 'Ctrl/⌘ S' },
  { keys: ['o'], action: 'open', mod: true, label: 'Open a scene file', group: 'Edit', display: 'Ctrl/⌘ O' },
  { keys: ['z'], action: 'undo', mod: true, label: 'Undo', group: 'Edit', display: 'Ctrl/⌘ Z' },
  { keys: ['z'], action: 'redo', mod: true, shift: true, label: 'Redo', group: 'Edit', display: 'Ctrl/⌘ ⇧ Z' },
  { keys: ['y'], action: 'redo', mod: true, label: 'Redo', group: 'Edit', display: 'Ctrl/⌘ Y' },

  { keys: ['=', '+'], action: 'zoom-in', label: 'Zoom in', group: 'View', display: '+' },
  { keys: ['-', '_'], action: 'zoom-out', label: 'Zoom out', group: 'View', display: '-' },
  { keys: ['0'], action: 'frame-all', label: 'Fit the scene to the view', group: 'View', display: '0' },
  { keys: ['g'], action: 'toggle-grid', label: 'Grid', group: 'View', display: 'G' },
  { keys: ['h'], action: 'toggle-hud', label: 'Debug HUD', group: 'View', display: 'H' },
  { keys: ['?', '/'], action: 'help', label: 'This help panel', group: 'View', display: '?' },
  { keys: ['escape'], action: 'cancel', label: 'Cancel drag / deselect', group: 'View', display: 'Esc' },

  { keys: ['c'], action: 'toggle-contacts', shift: true, label: 'Contact points & normals', group: 'Debug layers', display: '⇧ C' },
  { keys: ['a'], action: 'toggle-aabb', shift: true, label: 'AABBs', group: 'Debug layers', display: '⇧ A' },
  { keys: ['v'], action: 'toggle-velocity', shift: true, label: 'Velocity vectors', group: 'Debug layers', display: '⇧ V' },
  { keys: ['s'], action: 'toggle-sleep', shift: true, label: 'Sleep state', group: 'Debug layers', display: '⇧ S' },
  { keys: ['j'], action: 'toggle-joints', shift: true, label: 'Joints & fields', group: 'Debug layers', display: '⇧ J' },
]

export interface KeyChord {
  key: string
  ctrlKey?: boolean
  metaKey?: boolean
  shiftKey?: boolean
  altKey?: boolean
}

/**
 * The action a chord triggers, or `null`.
 *
 * Bindings are scanned in table order and the first match wins, with the more specific one listed
 * first — `Ctrl ⇧ Z` precedes `Ctrl Z`, so redo is not shadowed by undo. `alt` is never part of a
 * binding and an `alt` chord matches nothing, which leaves the whole Alt layer to the browser.
 */
export function match(chord: KeyChord): Action | null {
  if (chord.altKey === true) return null
  const key = normaliseKey(chord.key)
  if (key === '') return null
  const mod = chord.ctrlKey === true || chord.metaKey === true
  const shift = chord.shiftKey === true

  for (const b of BINDINGS) {
    if (!b.keys.includes(key)) continue
    if ((b.mod === true) !== mod) continue
    // A binding that does not ask for shift tolerates it only when the key itself needs shift to
    // be typed at all (`?`, `+`, `_`), which is why this compares against the declared flag
    // rather than requiring equality on every binding.
    if ((b.shift === true) && !shift) continue
    if (b.shift !== true && shift && !SHIFTED_GLYPHS.includes(key)) continue
    return b.action
  }
  return null
}

/** `KeyboardEvent.key` reduced to the form the table uses. */
export const normaliseKey = (key: string): string =>
  typeof key === 'string' ? (key.length === 1 ? key.toLowerCase() : key.toLowerCase()) : ''

/** Keys that can only be typed with shift held, so a shift-less binding must still match them. */
const SHIFTED_GLYPHS = ['?', '+', '_']

/** The help panel's content: the table, grouped, in declaration order. */
export function helpGroups(): { group: Binding['group']; items: Binding[] }[] {
  const order: Binding['group'][] = ['Simulation', 'Tools', 'Edit', 'View', 'Debug layers']
  return order.map(group => ({ group, items: BINDINGS.filter(b => b.group === group) }))
}
