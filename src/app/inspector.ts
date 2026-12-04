/**
 * The inspector: read and edit every property §5 lists — position, velocity, angle, mass or
 * density, restitution, friction, the static flag, the sensor flag and tags.
 *
 * Writes go through `Sim.editBody`, which is `WorldInternal.editBody`, which validates per field
 * and **wakes the body and everything touching it** (D007). That matters more than it sounds: an
 * inspector that sets the velocity of a sleeping body without waking it stores a velocity that is
 * never integrated, and the body sits there ignoring you, which reads as broken physics rather
 * than as a missing wake.
 *
 * Two details are worth stating:
 *
 *  - **`inspector-mass` edits mass, not density.** §5 says "mass or density" and §7.2 names the
 *    id `inspector-mass`, so the box takes kilograms and the density the core actually stores is
 *    derived as `mass / area` with the area formula from `geom.ts`. The density is shown beside
 *    it, read-only, so nothing is hidden. A script that sets `inspector-mass` to 5 and reads
 *    `world.getBody(id).mass` back gets 5.
 *  - **Angle is edited in degrees** and stored in radians. Radians in a text box is a worse
 *    experience than one conversion in one place.
 *
 * Values are refreshed from the world rather than remembered, and `setNumber` never overwrites a
 * focused input, so a running simulation does not fight a user mid-edit.
 */
import type { BodyState } from '../core'
import { bindNumber, button, checkbox, dim, el, numberInput, row, select, setNumber, setOptions,
         trim } from './dom'
import { shapeArea } from './geom'
import type { Preset } from './materials'
import { findPreset, materialFields } from './materials'
import type { Sim } from './sim'
import { parseTags } from './tools'

const DEG = 180 / Math.PI

export interface InspectorHooks {
  /** Called before a mutation so the caller can take a history snapshot. */
  beforeEdit(label: string): void
  afterEdit(): void
  onDelete(): void
  onDuplicate(): void
  palette(): Preset[]
}

export class Inspector {
  private id: string | null = null

  private readonly header = el('div', { class: 'note mono', text: 'nothing selected' })
  private readonly shapeNote = el('div', { class: 'note' })
  private readonly px = numberInput({ title: 'x position, metres' })
  private readonly py = numberInput({ title: 'y position, metres (+Y is up)' })
  private readonly angle = numberInput({ title: 'angle, degrees, counter-clockwise' })
  private readonly vx = numberInput({ title: 'x velocity, m/s' })
  private readonly vy = numberInput({ title: 'y velocity, m/s' })
  private readonly w = numberInput({ title: 'angular velocity, rad/s' })
  private readonly mass = numberInput({ testid: 'inspector-mass', min: 0, title: 'mass, kg — stored as density = mass / area' })
  private readonly density = el('span', { class: 'mono note' })
  private readonly restitution = numberInput({ testid: 'inspector-restitution', min: 0, max: 1, step: 0.05, title: 'restitution, 0..1' })
  private readonly friction = numberInput({ testid: 'inspector-friction', min: 0, step: 0.05, title: 'friction, >= 0' })
  private readonly isStatic = checkbox({ testid: 'inspector-static', title: 'static bodies never move' })
  private readonly isSensor = checkbox({ title: 'sensors detect but never collide' })
  private readonly tags = el('input', { attrs: { type: 'text', placeholder: 'ball, target' },
                                        title: 'comma or space separated' })
  private readonly materialSelect = select([], { title: 'apply a material to this body' })
  private readonly sleepNote = el('span', { class: 'mono note' })

  constructor(private sim: Sim, private hooks: InspectorHooks, body: HTMLElement) {
    const deleteButton = button('Delete', { title: 'Delete this body (Del)' })
    const duplicateButton = button('Duplicate', { title: 'Duplicate this body (D)' })
    deleteButton.addEventListener('click', () => this.hooks.onDelete())
    duplicateButton.addEventListener('click', () => this.hooks.onDuplicate())

    body.replaceChildren(
      this.header,
      this.shapeNote,
      row('Position', pair(this.px, this.py), 'metres, +Y up'),
      row('Angle °', this.angle),
      row('Velocity', pair(this.vx, this.vy), 'm/s'),
      row('Angular vel.', this.w, 'rad/s'),
      row('Mass (kg)', this.mass, 'stored as density = mass / area'),
      row('Density', this.density, 'kg/m², derived from mass and area'),
      row('Restitution', this.restitution),
      row('Friction', this.friction),
      row('Static', this.isStatic),
      row('Sensor', this.isSensor),
      row('Tags', this.tags),
      row('Material', this.materialSelect),
      row('Sleep', this.sleepNote),
      el('div', { class: 'actions', children: [duplicateButton, deleteButton] }),
    )

    this.bind()
  }

  private bind(): void {
    const edit = (label: string, apply: (id: string) => void): void => {
      const id = this.id
      if (id === null) {
        // Nothing selected. The write is a silent no-op — §7.2 forbids `disabled` on four of
        // these inputs (D035), so a script or a user may commit into them in any state — but the
        // panel is pulled back into line, because a value typed into a greyed box or a ticked
        // `inspector-static` would otherwise stand as a claim about a selection that does not
        // exist. `refresh(true)` with a null id blanks every input.
        this.refresh(true)
        return
      }
      this.hooks.beforeEdit(label)
      apply(id)
      this.hooks.afterEdit()
      this.refresh(true)
    }

    // Position and velocity commit as a pair, because `editBody` takes a whole `Vec2` and
    // reading the other component out of the input rather than out of the world is what makes
    // typing into one box not reset the other to a stale value.
    const positionEdit = (): void => edit('move body', id => {
      this.sim.editBody(id, { position: { x: numberOf(this.px), y: numberOf(this.py) } })
    })
    bindNumber(this.px, positionEdit)
    bindNumber(this.py, positionEdit)

    const velocityEdit = (): void => edit('set velocity', id => {
      this.sim.editBody(id, { velocity: { x: numberOf(this.vx), y: numberOf(this.vy) } })
    })
    bindNumber(this.vx, velocityEdit)
    bindNumber(this.vy, velocityEdit)

    bindNumber(this.angle, deg => edit('rotate body', id => {
      this.sim.editBody(id, { angle: deg / DEG })
    }))
    bindNumber(this.w, value => edit('set angular velocity', id => {
      this.sim.editBody(id, { angularVelocity: value })
    }))

    bindNumber(this.mass, kg => edit('set mass', id => {
      const shape = this.sim.shapeOf(id)
      if (shape === undefined) return
      const area = shapeArea(shape)
      // `recomputeMass` throws `RangeError` on a non-positive density, caught into
      // `diagnostics()` — so a zero or negative mass is refused here instead, where the user can
      // see why. §2's density is kg/m², so this is the whole conversion.
      if (!(area > 0) || !(kg > 0)) return
      this.sim.editBody(id, { density: kg / area })
    }))
    bindNumber(this.restitution, value => edit('set restitution', id => {
      this.sim.editBody(id, { restitution: value })
    }))
    bindNumber(this.friction, value => edit('set friction', id => {
      this.sim.editBody(id, { friction: value })
    }))

    this.isStatic.addEventListener('change', () => edit('toggle static', id => {
      this.sim.editBody(id, { static: this.isStatic.checked })
    }))
    this.isSensor.addEventListener('change', () => edit('toggle sensor', id => {
      this.sim.editBody(id, { sensor: this.isSensor.checked })
    }))
    this.tags.addEventListener('change', () => edit('set tags', id => {
      this.sim.editBody(id, { tags: parseTags(this.tags.value) })
    }))
    this.materialSelect.addEventListener('change', () => {
      const name = this.materialSelect.value
      if (name === '') return
      const preset = findPreset(this.hooks.palette(), name)
      edit(`apply ${name}`, id => {
        // Both the name *and* the numbers, which needs explaining.
        //
        // `resolveMaterial` is per field with the **body override first**, and `BodyEdit` has no
        // way to *clear* an override — `editBody` reads `edit.density !== undefined`, so passing
        // `undefined` means "leave it alone", not "remove it". A body that already carries an
        // explicit `friction` would therefore ignore a name-only material change entirely.
        //
        // So the name is written for provenance (and so a `setMaterial` rule has something to
        // address on a body that has no overrides) and the numbers are written so the edit
        // actually takes effect. The consequence, stated rather than hidden: a `setMaterial` rule
        // cannot change a body whose material was re-applied here. See `## Requests` in the T015
        // handoff — a `null` in `BodyEdit` meaning "clear this override" would remove the need.
        this.sim.editBody(id, {
          ...materialFields(preset),
          density: preset.density,
          restitution: preset.restitution,
          friction: preset.friction,
        })
      })
      this.materialSelect.value = ''
    })
  }

  /** Repopulates the material list after a scene load, so scene materials become selectable. */
  setPalette(palette: Preset[]): void {
    setOptions(this.materialSelect, [
      { value: '', label: 'apply material…' },
      ...palette.map(p => ({ value: p.name, label: p.name })),
    ])
    this.materialSelect.value = ''
  }

  select(id: string | null): void {
    this.id = id
    this.refresh(true)
  }

  get selected(): string | null { return this.id }

  /**
   * Pulls the selection's current state into the inputs.
   *
   * `force` is for a selection change or a just-committed edit; without it this is the
   * low-frequency poll from the frame loop, which exists so that watching a body fall shows its
   * velocity changing. Writing ten inputs at 60 Hz would be pointless churn, so `app.ts` calls
   * it at a tenth of that.
   */
  refresh(force = false): void {
    const id = this.id
    if (id === null) {
      if (force) {
        this.header.textContent = 'nothing selected'
        this.shapeNote.textContent = 'Select a body with the Select tool, or click one in the viewport.'
        this.setEnabled(false)
      }
      return
    }
    const b = this.sim.world.getBody(id)
    if (b === undefined) {
      this.header.textContent = `${id} (removed)`
      this.setEnabled(false)
      return
    }
    this.setEnabled(true)
    this.header.textContent = id
    this.shapeNote.textContent = describeShape(this.sim, id)

    setNumber(this.px, b.position.x)
    setNumber(this.py, b.position.y)
    setNumber(this.angle, b.angle * DEG, 2)
    setNumber(this.vx, b.velocity.x)
    setNumber(this.vy, b.velocity.y)
    setNumber(this.w, b.angularVelocity)

    const shape = this.sim.shapeOf(id)
    const area = shape === undefined ? 0 : shapeArea(shape)
    // A static body's §2 mass is `Infinity`, which is not an editable number — the useful figure
    // is the mass it would have, so the box shows `density * area` and the static flag is what
    // the user toggles to make it matter.
    const material = this.sim.materialOf(id)
    const effectiveMass = Number.isFinite(b.mass)
      ? b.mass
      : material === null ? NaN : material.density * area
    setNumber(this.mass, effectiveMass)
    this.density.textContent = material === null
      ? '—'
      : `${trim(material.density)} kg/m² · area ${trim(area)} m²`
    if (material !== null) {
      setNumber(this.restitution, material.restitution)
      setNumber(this.friction, material.friction)
    }
    this.isStatic.checked = !Number.isFinite(b.mass)
    this.isSensor.checked = this.sim.isSensor(id)
    if (document.activeElement !== this.tags) this.tags.value = b.tags.join(', ')
    this.sleepNote.textContent = Number.isFinite(b.mass)
      ? 'static'
      : b.asleep ? 'asleep' : 'awake'
  }

  /**
   * Greys the whole panel out with `dim`, never with the `disabled` property (D035).
   *
   * Four of these inputs — `inspector-mass`, `inspector-restitution`, `inspector-friction`,
   * `inspector-static` — are §7.2 ids, and no §7.2 control may be `disabled`: a driving script
   * that types into one without first checking would get nothing, and a harness that waits for
   * it to become enabled would hang. With nothing selected a write is a silent no-op (see
   * `bind`), so the only thing `disabled` was buying was the greying, which CSS does instead.
   *
   * The nine non-§7.2 inputs are treated the same way for consistency: a panel where four boxes
   * accept keystrokes and nine refuse them, all looking identical, is worse than one where all
   * thirteen are inert on commit.
   */
  private setEnabled(enabled: boolean): void {
    for (const node of [this.px, this.py, this.angle, this.vx, this.vy, this.w, this.mass,
                        this.restitution, this.friction, this.isStatic, this.isSensor,
                        this.tags, this.materialSelect]) {
      dim(node, !enabled)
    }
    if (!enabled) {
      for (const node of [this.px, this.py, this.angle, this.vx, this.vy, this.w, this.mass,
                          this.restitution, this.friction]) {
        node.value = ''
      }
      this.density.textContent = '—'
      this.sleepNote.textContent = '—'
      this.tags.value = ''
      this.isStatic.checked = false
      this.isSensor.checked = false
    }
  }
}

const pair = (a: HTMLElement, b: HTMLElement): HTMLElement =>
  el('div', { class: 'pair', children: [a, b] })

const numberOf = (input: HTMLInputElement): number => {
  const value = Number.parseFloat(input.value)
  return Number.isFinite(value) ? value : 0
}

function describeShape(sim: Sim, id: string): string {
  const shape = sim.shapeOf(id)
  if (shape === undefined) return 'shape unknown'
  if (shape.kind === 'circle') return `circle r=${trim(shape.radius)} m`
  if (shape.kind === 'box') return `box ${trim(shape.width)} × ${trim(shape.height)} m`
  return `polygon, ${shape.points.length} points`
}

/** How often `app.ts` polls a live selection, in milliseconds. */
export const REFRESH_INTERVAL_MS = 100

/** Exposed for the test: the inspector's view of a body, without any DOM. */
export function massOf(b: BodyState): number {
  return b.mass
}
