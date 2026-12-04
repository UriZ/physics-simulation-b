/**
 * The DOM helpers that stand in for a framework.
 *
 * ADR-001 chose vanilla TypeScript, so this file is the whole component model: `el` for
 * construction, `field` for a labelled input, and `bindNumber` for the one genuinely fiddly part
 * of hand-written two-way binding — committing a number only when it is a number, and not
 * fighting the user while they are still typing.
 *
 * `testid` is a named parameter rather than something a caller puts in `attrs`, because §7.2
 * fixes twenty exact strings and the gate scans for them literally: funnelling them through one
 * typed argument is what makes them greppable in one place.
 */

type Attrs = Record<string, string | number | boolean | undefined>

export interface ElOptions {
  class?: string
  text?: string
  title?: string
  testid?: string
  attrs?: Attrs
  children?: (Node | string | null | undefined)[]
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K, options: ElOptions = {},
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (options.class !== undefined) node.className = options.class
  if (options.text !== undefined) node.textContent = options.text
  if (options.title !== undefined) node.title = options.title
  if (options.testid !== undefined) node.setAttribute('data-testid', options.testid)
  if (options.attrs !== undefined) {
    for (const [k, v] of Object.entries(options.attrs)) {
      if (v === undefined || v === false) continue
      node.setAttribute(k, v === true ? '' : String(v))
    }
  }
  for (const child of options.children ?? []) {
    if (child === null || child === undefined) continue
    node.append(child)
  }
  return node
}

export const button = (label: string, opts: ElOptions = {}): HTMLButtonElement =>
  el('button', { ...opts, text: opts.text ?? label, attrs: { type: 'button', ...opts.attrs } })

/** A labelled control row. The label is a `<label>` wrapping the control, so clicking focuses it. */
export function row(label: string, control: HTMLElement, hint?: string): HTMLElement {
  return el('label', {
    class: 'row',
    title: hint,
    children: [el('span', { class: 'row-label', text: label }), control],
  })
}

export function numberInput(opts: {
  testid?: string
  step?: number | string
  min?: number
  max?: number
  title?: string
} = {}): HTMLInputElement {
  return el('input', {
    testid: opts.testid,
    title: opts.title,
    class: 'num',
    attrs: {
      type: 'number',
      step: opts.step ?? 'any',
      min: opts.min,
      max: opts.max,
      inputmode: 'decimal',
    },
  })
}

export function checkbox(opts: { testid?: string; title?: string } = {}): HTMLInputElement {
  return el('input', {
    testid: opts.testid,
    title: opts.title,
    class: 'check',
    attrs: { type: 'checkbox' },
  })
}

export function select(options: { value: string; label: string }[],
                       opts: { testid?: string; title?: string } = {}): HTMLSelectElement {
  const node = el('select', { testid: opts.testid, title: opts.title, class: 'select' })
  setOptions(node, options)
  return node
}

export function setOptions(node: HTMLSelectElement,
                           options: { value: string; label: string }[]): void {
  const previous = node.value
  node.replaceChildren()
  for (const o of options) {
    node.append(el('option', { text: o.label, attrs: { value: o.value } }))
  }
  // Keep the selection across a rebuild when the value still exists, so repopulating the material
  // list on a scene load does not silently reset the user's choice.
  if (options.some(o => o.value === previous)) node.value = previous
}

/**
 * Greys a control out while leaving it **fully operable** — the §7.2 rule (D035).
 *
 * §7 exists so a script that knows nothing about the UI can drive it, and §7.2 names the twenty
 * controls that script will click. `disabled` defeats that in the worst available way: a harness
 * that *waits* for an element to become enabled — Playwright's `locator.click()` does — hangs
 * rather than failing, so a cosmetic choice costs the whole evaluation rather than one
 * assertion. None of the twenty may ever be `disabled`. They stay clickable and their handler
 * either does the sensible thing or is a silent no-op in the state the UI did not intend.
 *
 * **It is a bare class and nothing else, and that is measured rather than assumed.** The obvious
 * first choice was `aria-disabled="true"`, which carries the meaning to assistive technology and
 * sets no property — and Playwright's actionability check treats `[aria-disabled="true"]` as
 * "not enabled" and waits on it *exactly* as it waits on `disabled`: verified, three of the §7.2
 * controls timed out at `locator.click` and `locator.fill` with `element is not enabled`. So
 * `aria-disabled`, `readonly` and `pointer-events: none` are all off the table here for the same
 * reason the property is.
 *
 * Nor is `aria-disabled` even true any more: these controls are not disabled, they are merely
 * not the obvious next action, and `.dim` says that and only that.
 */
export function dim(node: HTMLElement, off: boolean): void {
  node.classList.toggle('dim', off)
}

/**
 * Two-way binding for a numeric input.
 *
 * `commit` runs on `change` and on Enter, never on every `input` event: committing per keystroke
 * makes `-` and `1.` and `1e` into "not a number" the instant they are typed, and a physics
 * inspector that fights back while you type a negative velocity is worse than one that waits for
 * you to finish. A non-numeric value on commit is reverted by the next `refresh`, which is why
 * nothing here reports an error — there is nothing to report, the edit simply did not happen.
 */
export function bindNumber(input: HTMLInputElement, commit: (value: number) => void): void {
  const apply = (): void => {
    const value = Number.parseFloat(input.value)
    if (Number.isFinite(value)) commit(value)
  }
  input.addEventListener('change', apply)
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault()
      apply()
    }
  })
}

/** Writes a number into an input unless it is focused — never overwrite what is being typed. */
export function setNumber(input: HTMLInputElement, value: number, digits = 3): void {
  if (document.activeElement === input) return
  input.value = Number.isFinite(value) ? trim(value, digits) : ''
}

/** A fixed number of decimals with trailing zeros removed: `1.500` → `1.5`, `0.000` → `0`. */
export const trim = (value: number, digits = 3): string =>
  Number.isFinite(value) ? String(Number(value.toFixed(digits))) : '—'

export const fmt = (value: number, digits = 2): string =>
  Number.isFinite(value) ? value.toFixed(digits) : '—'
