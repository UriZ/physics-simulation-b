/**
 * The rule editor (§5 SHOULD, committed by ADR-001).
 *
 * §4 calls interaction rules "the main interactions-between-objects surface — treat them as a
 * first-class feature, not an afterthought", which is why building a `RuleDesc` through the UI is
 * in scope rather than leaving users to hand-edit JSON. The editor covers the whole §2 type: all
 * three `when` events and all six actions.
 *
 * Two constraints from the core shape the design:
 *
 *  - **`setMaterial` takes a *name*, not numbers**, and the name has to be a key in the scene's
 *    material table — which only `loadScene` can populate. So that action's control lists the
 *    current scene's material names and says so when the scene has none, rather than offering a
 *    preset that would resolve to nothing and push "names unknown material" into `diagnostics()`.
 *  - **A rule's `id` *is* its handle id** (ADR-008), so `remove()` works against it and the
 *    existing-rules list can be rebuilt from `serialize()`.
 *
 * Rules fire inside the core and `ruleFired` events land in the Events panel, so a rule that
 * never fires is visibly a rule that never fired rather than a rule that was never added.
 */
import type { BodyDesc, MaterialTable, RuleAction, RuleDesc } from '../core'
import { button, el, numberInput, row, select, setOptions } from './dom'
import { parseTags } from './tools'

type ActionKind = RuleAction['do']

const ACTION_LABELS: { value: ActionKind; label: string }[] = [
  { value: 'score', label: 'score' },
  { value: 'destroy', label: 'destroy' },
  { value: 'spawn', label: 'spawn' },
  { value: 'applyImpulse', label: 'apply impulse' },
  { value: 'setMaterial', label: 'set material' },
  { value: 'emit', label: 'emit' },
]

export interface RuleEditorHooks {
  addRule(desc: RuleDesc): string
  removeRule(id: string): void
  /** The live rules, read from `serialize()` by the caller so it is read once per change. */
  rules(): RuleDesc[]
  materials(): MaterialTable | undefined
  status(message: string, kind?: 'info' | 'error'): void
}

export class RuleEditor {
  private readonly event = select([
    { value: 'contact', label: 'on contact' },
    { value: 'sensor', label: 'on sensor overlap' },
    { value: 'interval', label: 'every N seconds' },
  ], { title: 'What makes the rule fire' })

  private readonly tagA = el('input', { attrs: { type: 'text', placeholder: 'ball' } })
  private readonly tagB = el('input', { attrs: { type: 'text', placeholder: 'target' } })
  private readonly everySeconds = numberInput({ min: 0, step: 0.1 })
  private readonly tagRowA: HTMLElement
  private readonly tagRowB: HTMLElement
  private readonly intervalRow: HTMLElement

  private readonly actionList = el('div', { class: 'panel-body' })
  private readonly existing = el('div', { class: 'panel-body' })
  private readonly actions: ActionRow[] = []

  constructor(private hooks: RuleEditorHooks, mount: HTMLElement) {
    this.everySeconds.value = '1'
    this.tagRowA = row('Tag A', this.tagA, 'matches BodyDesc.tags')
    this.tagRowB = row('Tag B', this.tagB, 'for a sensor rule, A is the sensor')
    this.intervalRow = row('Every (s)', this.everySeconds)

    const addAction = button('+ action', { title: 'Add an action to this rule' })
    addAction.addEventListener('click', () => this.addActionRow('score'))

    const addRule = button('Add rule', { title: 'Add this rule to the world' })
    addRule.addEventListener('click', () => this.commit())

    this.event.addEventListener('change', () => this.syncWhen())

    mount.replaceChildren(
      row('When', this.event),
      this.tagRowA,
      this.tagRowB,
      this.intervalRow,
      el('div', { class: 'note', text: 'Then:' }),
      this.actionList,
      el('div', { class: 'actions', children: [addAction, addRule] }),
      el('div', { class: 'note', text: 'Rules in the world:' }),
      this.existing,
    )

    this.addActionRow('score')
    this.syncWhen()
  }

  private syncWhen(): void {
    const kind = this.event.value
    this.tagRowA.hidden = kind === 'interval'
    this.tagRowB.hidden = kind === 'interval'
    this.intervalRow.hidden = kind !== 'interval'
    for (const a of this.actions) a.setMaterials(this.hooks.materials())
  }

  private addActionRow(kind: ActionKind): void {
    const r = new ActionRow(kind, () => this.removeActionRow(r))
    r.setMaterials(this.hooks.materials())
    this.actions.push(r)
    this.actionList.append(r.root)
  }

  private removeActionRow(r: ActionRow): void {
    const at = this.actions.indexOf(r)
    if (at < 0) return
    this.actions.splice(at, 1)
    r.root.remove()
    // A rule with no actions is legal in §2 and useless in practice; keeping one row means the
    // panel never looks broken.
    if (this.actions.length === 0) this.addActionRow('score')
  }

  /** Builds the `RuleDesc` and adds it, reporting anything that stopped it. */
  private commit(): void {
    const when = this.buildWhen()
    if (when === null) return
    const then: RuleAction[] = []
    for (const r of this.actions) {
      const action = r.build()
      if (action === null) {
        this.hooks.status(`that ${r.kind} action is incomplete`, 'error')
        return
      }
      then.push(action)
    }
    const id = this.hooks.addRule({ when, then })
    if (id === '') {
      // `addRule` returns `''` and reports through `diagnostics()` rather than throwing (§7.3),
      // so the status line is where the user finds out.
      this.hooks.status('the world rejected that rule — see the Events panel', 'error')
      return
    }
    this.hooks.status(`added rule ${id} with ${then.length} action(s)`)
    this.refresh()
  }

  private buildWhen(): RuleDesc['when'] | null {
    const kind = this.event.value
    if (kind === 'interval') {
      const seconds = Number.parseFloat(this.everySeconds.value)
      if (!Number.isFinite(seconds) || seconds <= 0) {
        this.hooks.status('an interval rule needs a positive period', 'error')
        return null
      }
      return { event: 'interval', everySeconds: seconds }
    }
    const a = parseTags(this.tagA.value)[0]
    const b = parseTags(this.tagB.value)[0]
    if (a === undefined || b === undefined) {
      this.hooks.status('a contact or sensor rule needs both tags', 'error')
      return null
    }
    return kind === 'sensor' ? { event: 'sensor', a, b } : { event: 'contact', a, b }
  }

  /** Rebuilds the "rules in the world" list. Called on any change to the world. */
  refresh(): void {
    const rules = this.hooks.rules()
    if (rules.length === 0) {
      this.existing.replaceChildren(el('div', { class: 'empty', text: 'no rules' }))
      return
    }
    this.existing.replaceChildren(...rules.map(rule => {
      const remove = button('✕', { title: 'Remove this rule' })
      const id = rule.id
      remove.addEventListener('click', () => {
        if (typeof id === 'string') this.hooks.removeRule(id)
      })
      return el('div', {
        class: 'item',
        children: [el('div', { class: 'label', text: describeRule(rule) }), remove],
      })
    }))
    for (const a of this.actions) a.setMaterials(this.hooks.materials())
  }
}

/** One row of the `then:` list. Each action kind shows only the fields §2 gives it. */
class ActionRow {
  readonly root: HTMLElement
  private readonly kindSelect = select(ACTION_LABELS)
  private readonly target = select([{ value: 'a', label: 'a' }, { value: 'b', label: 'b' }])
  private readonly amount = numberInput()
  private readonly ix = numberInput({ title: 'impulse x, N·s' })
  private readonly iy = numberInput({ title: 'impulse y, N·s' })
  private readonly name = el('input', { attrs: { type: 'text', placeholder: 'event name' } })
  private readonly materialSelect = select([])
  private readonly spawnShape = select([
    { value: 'circle', label: 'circle' },
    { value: 'box', label: 'box' },
  ])
  private readonly spawnSize = numberInput({ min: 0.01, step: 0.05, title: 'radius, or half-extent' })
  private readonly spawnAt = select([
    { value: 'contact', label: 'at contact' },
    { value: 'a', label: 'at a' },
    { value: 'b', label: 'at b' },
  ])
  private readonly spawnTags = el('input', { attrs: { type: 'text', placeholder: 'tags' } })

  private readonly rows: Record<string, HTMLElement>

  constructor(kind: ActionKind, onRemove: () => void) {
    this.kindSelect.value = kind
    this.amount.value = '1'
    this.ix.value = '0'
    this.iy.value = '5'
    this.spawnSize.value = '0.2'

    this.rows = {
      target: row('Target', this.target),
      amount: row('Amount', this.amount),
      impulse: row('Impulse', el('div', { class: 'pair', children: [this.ix, this.iy] })),
      name: row('Name', this.name),
      material: row('Material', this.materialSelect),
      spawnShape: row('Shape', this.spawnShape),
      spawnSize: row('Size', this.spawnSize),
      spawnAt: row('Where', this.spawnAt),
      spawnTags: row('Tags', this.spawnTags),
    }

    const remove = button('✕', { title: 'Remove this action' })
    remove.addEventListener('click', onRemove)

    this.root = el('div', {
      class: 'panel-body',
      children: [
        el('div', { class: 'item', children: [this.kindSelect, remove] }),
        ...Object.values(this.rows),
      ],
    })
    this.kindSelect.addEventListener('change', () => this.sync())
    this.sync()
  }

  get kind(): ActionKind { return this.kindSelect.value as ActionKind }

  /** Only the §2 fields of the selected action are shown; the rest are hidden, not disabled. */
  private sync(): void {
    const shown: Record<ActionKind, string[]> = {
      destroy: ['target'],
      spawn: ['spawnShape', 'spawnSize', 'spawnAt', 'spawnTags'],
      applyImpulse: ['target', 'impulse'],
      setMaterial: ['target', 'material'],
      score: ['amount'],
      emit: ['name'],
    }
    const keys = shown[this.kind] ?? []
    for (const [key, node] of Object.entries(this.rows)) node.hidden = !keys.includes(key)
  }

  setMaterials(table: MaterialTable | undefined): void {
    const names = table === null || table === undefined ? [] : Object.keys(table).sort()
    setOptions(this.materialSelect, names.length === 0
      ? [{ value: '', label: 'the scene defines no materials' }]
      : names.map(n => ({ value: n, label: n })))
  }

  build(): RuleAction | null {
    const target = this.target.value === 'b' ? 'b' : 'a'
    switch (this.kind) {
      case 'destroy':
        return { do: 'destroy', target }
      case 'score': {
        const amount = Number.parseFloat(this.amount.value)
        return Number.isFinite(amount) ? { do: 'score', amount } : null
      }
      case 'emit': {
        const name = this.name.value.trim()
        return name === '' ? null : { do: 'emit', name }
      }
      case 'applyImpulse': {
        const x = Number.parseFloat(this.ix.value), y = Number.parseFloat(this.iy.value)
        if (!Number.isFinite(x) || !Number.isFinite(y)) return null
        return { do: 'applyImpulse', target, impulse: { x, y } }
      }
      case 'setMaterial': {
        const material = this.materialSelect.value
        return material === '' ? null : { do: 'setMaterial', target, material }
      }
      case 'spawn': {
        const size = Number.parseFloat(this.spawnSize.value)
        if (!Number.isFinite(size) || size <= 0) return null
        const body: BodyDesc = {
          shape: this.spawnShape.value === 'box'
            ? { kind: 'box', width: size * 2, height: size * 2 }
            : { kind: 'circle', radius: size },
          // §2 puts the spawn location in `at`; the desc's own position is the fallback for
          // `at: undefined`, so it is given a value rather than left to default.
          position: { x: 0, y: 0 },
        }
        const tags = parseTags(this.spawnTags.value)
        if (tags.length > 0) body.tags = tags
        const at = this.spawnAt.value
        return { do: 'spawn', body, at: at === 'a' ? 'a' : at === 'b' ? 'b' : 'contact' }
      }
      default:
        return null
    }
  }
}

/** A one-line summary for the rules list, e.g. `r0: contact ball/target → score, destroy`. */
export function describeRule(rule: RuleDesc): string {
  const when = rule.when
  const trigger = when.event === 'interval'
    ? `every ${when.everySeconds}s`
    : `${when.event} ${when.a}/${when.b}`
  const then = (rule.then ?? []).map(a => a.do).join(', ')
  return `${rule.id ?? '?'}: ${trigger} → ${then === '' ? 'nothing' : then}`
}
