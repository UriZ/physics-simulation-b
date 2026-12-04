/**
 * The whole DOM: toolbar, viewport overlays, side panels, help overlay.
 *
 * `buildShell` constructs it once and hands back typed references; `app.ts` attaches behaviour.
 * Separating the two means the §7.2 `data-testid` strings all live in this file, which is what
 * makes "are all twenty present and spelled right" answerable by reading one screen of code
 * rather than by grepping a component tree.
 *
 * Two deliberate choices about the §7.2 ids:
 *
 *  - `play` and `pause` are **two separate buttons**, not one toggle carrying both ids. §7.2
 *    permits the combined control, but a driving script that clicks `play` on a running
 *    simulation then has no way to express "pause" — it would toggle. Two buttons make each id
 *    mean exactly one thing.
 *  - `debug-hud` is the overlay itself, so a script can read the counters out of its text, and
 *    the three `debug-toggle-*` ids are on the checkboxes rather than on their labels, so
 *    `click()` and `.checked` both do what a script expects.
 */
import type { Camera } from './camera'
import { formatMetres, gridSpacing } from './camera'
import { button, checkbox, el, numberInput, row, select } from './dom'
import { SCENE_STEMS, SCENE_TITLES } from './scene-io'
import { helpGroups } from './shortcuts'
import type { ToolId } from './tools'

export interface Shell {
  root: HTMLElement
  viewport: HTMLDivElement
  canvas: HTMLCanvasElement

  play: HTMLButtonElement
  pause: HTMLButtonElement
  step: HTMLButtonElement
  reset: HTMLButtonElement

  sceneMenu: HTMLSelectElement
  save: HTMLButtonElement
  open: HTMLButtonElement
  undo: HTMLButtonElement
  redo: HTMLButtonElement
  help: HTMLButtonElement

  tools: Record<ToolId, HTMLButtonElement>
  delete: HTMLButtonElement

  material: HTMLSelectElement
  polygonSides: HTMLInputElement
  createStatic: HTMLInputElement
  createSensor: HTMLInputElement
  createTags: HTMLInputElement

  fieldKind: HTMLSelectElement
  fieldRegion: HTMLSelectElement
  fieldStrength: HTMLInputElement
  fieldFalloff: HTMLSelectElement

  jointKind: HTMLSelectElement
  jointStiffness: HTMLInputElement
  jointDamping: HTMLInputElement
  jointMotorSpeed: HTMLInputElement
  jointMaxMotorTorque: HTMLInputElement

  hud: HTMLDivElement
  hudValues: Record<HudKey, HTMLElement>
  toggles: Record<ToggleKey, HTMLInputElement>

  scaleBar: HTMLDivElement
  scaleLabel: HTMLElement
  status: HTMLDivElement
  hint: HTMLDivElement

  inspector: HTMLDivElement
  inspectorBody: HTMLDivElement
  rulesPanel: HTMLDivElement
  itemsPanel: HTMLDivElement
  eventsLog: HTMLDivElement

  helpOverlay: HTMLDivElement
}

export type HudKey =
  | 'bodies' | 'contacts' | 'steps' | 'stepTime' | 'fps' | 'frame' | 'substeps'
  | 'awake' | 'score' | 'zoom'

export type ToggleKey = 'contacts' | 'aabb' | 'velocity' | 'sleep' | 'joints' | 'grid'

const HUD_ROWS: { key: HudKey; label: string }[] = [
  { key: 'fps', label: 'fps' },
  { key: 'frame', label: 'frame ms' },
  { key: 'stepTime', label: 'step ms' },
  { key: 'substeps', label: 'sub-steps' },
  { key: 'bodies', label: 'bodies' },
  { key: 'awake', label: 'awake' },
  { key: 'contacts', label: 'contacts' },
  { key: 'steps', label: 'steps' },
  { key: 'score', label: 'score' },
  { key: 'zoom', label: 'px / m' },
]

/** Label, §7.2 test id (where there is one), and the shortcut shown in the tooltip. */
const TOGGLE_ROWS: { key: ToggleKey; label: string; testid?: string; keyHint: string }[] = [
  { key: 'contacts', label: 'Contact points & normals', testid: 'debug-toggle-contacts', keyHint: '⇧ C' },
  { key: 'aabb', label: 'AABBs', testid: 'debug-toggle-aabb', keyHint: '⇧ A' },
  { key: 'velocity', label: 'Velocity vectors', testid: 'debug-toggle-velocity', keyHint: '⇧ V' },
  { key: 'sleep', label: 'Sleep state', keyHint: '⇧ S' },
  { key: 'joints', label: 'Joints & fields', keyHint: '⇧ J' },
  { key: 'grid', label: 'Grid', keyHint: 'G' },
]

const TOOL_ROWS: { id: ToolId; label: string; testid: string; keyHint: string }[] = [
  { id: 'select', label: 'Select', testid: 'tool-select', keyHint: 'V' },
  { id: 'circle', label: 'Circle', testid: 'tool-circle', keyHint: 'C' },
  { id: 'box', label: 'Box', testid: 'tool-box', keyHint: 'B' },
  { id: 'polygon', label: 'Polygon', testid: 'tool-polygon', keyHint: 'P' },
  { id: 'field', label: 'Field', testid: 'tool-field', keyHint: 'F' },
  { id: 'joint', label: 'Joint', testid: 'tool-joint', keyHint: 'J' },
]

export function buildShell(mount: HTMLElement): Shell {
  // --- toolbar ------------------------------------------------------------------------------
  const play = button('Run', { testid: 'play', title: 'Run the simulation (Space)' })
  const pause = button('Pause', { testid: 'pause', title: 'Pause the simulation (Space)' })
  const step = button('Step', { testid: 'step', title: 'Advance one fixed step (.)' })
  const reset = button('Reset', { testid: 'reset', title: 'Reload the scene from its initial state (R)' })

  const sceneMenu = select(
    [{ value: '', label: 'Scene…' },
     ...SCENE_STEMS.map(stem => ({ value: stem, label: `${stem} — ${SCENE_TITLES[stem]}` }))],
    { testid: 'scene-menu', title: 'Load one of the eight benchmark scenes' },
  )
  const save = button('Save', { testid: 'save-scene', title: 'Save the scene to a .json file (Ctrl/⌘ S)' })
  const open = button('Open…', { title: 'Open a scene .json file (Ctrl/⌘ O)' })
  const undo = button('Undo', { title: 'Undo (Ctrl/⌘ Z)' })
  const redo = button('Redo', { title: 'Redo (Ctrl/⌘ ⇧ Z)' })
  const help = button('?', { title: 'Keyboard shortcuts (?)' })

  const tools = {} as Record<ToolId, HTMLButtonElement>
  for (const t of TOOL_ROWS) {
    tools[t.id] = button(t.label, {
      testid: t.testid,
      title: `${t.label} tool (${t.keyHint})`,
      attrs: { 'aria-pressed': 'false' },
    })
  }
  const deleteButton = button('Delete', {
    testid: 'delete', title: 'Delete the selected body (Del)',
  })

  const bar = el('div', {
    class: 'bar',
    children: [
      el('span', { class: 'bar-title', text: '2D Physics Sandbox' }),
      el('div', { class: 'bar-group', children: [play, pause, step, reset] }),
      el('div', { class: 'bar-group', children: TOOL_ROWS.map(t => tools[t.id]) }),
      el('div', { class: 'bar-group', children: [deleteButton, undo, redo] }),
      el('div', { class: 'bar-group', children: [sceneMenu, open, save] }),
      el('div', { class: 'bar-group', children: [help] }),
    ],
  })

  // --- viewport -----------------------------------------------------------------------------
  const canvas = el('canvas', { class: 'tool-select' })
  const hudValues = {} as Record<HudKey, HTMLElement>
  const hudChildren: Node[] = []
  for (const r of HUD_ROWS) {
    const value = el('b', { text: '—' })
    hudValues[r.key] = value
    hudChildren.push(el('span', { text: r.label }), value)
  }
  // §7.2 `debug-hud`: the counters a driving script reads, and the §5 MUST overlay panel.
  const hud = el('div', { class: 'overlay hud', testid: 'debug-hud', children: hudChildren })

  const scaleBar = el('div', { class: 'scale-bar' })
  const scaleLabel = el('span', { text: '1 m' })
  const scale = el('div', { class: 'overlay scale', children: [scaleBar, scaleLabel] })
  const status = el('div', { class: 'overlay status' })
  const hint = el('div', { class: 'overlay hint' })

  const viewport = el('div', {
    attrs: { id: 'viewport' },
    children: [canvas, hud, scale, status, hint],
  })

  // --- side: inspector ----------------------------------------------------------------------
  const inspectorBody = el('div', { class: 'panel-body' })
  // §7.2 `inspector`: the panel. Its inputs carry their own ids and are built by `inspector.ts`.
  const inspector = el('div', { testid: 'inspector', children: [inspectorBody] })
  const inspectorPanel = panel('Inspector', inspector, true)

  // --- side: create settings ----------------------------------------------------------------
  const material = select([], { title: 'Material applied to new bodies, and to the selection' })
  const polygonSides = numberInput({ step: 1, min: 3, max: 12, title: 'Sides of a new regular polygon' })
  polygonSides.value = '5'
  const createStatic = checkbox({ title: 'Create new bodies as static' })
  const createSensor = checkbox({ title: 'Create new bodies as sensors' })
  const createTags = el('input', { attrs: { type: 'text', placeholder: 'ball, target' },
                                   title: 'Tags for new bodies — rules match on these' })

  const createPanel = panel('Create', el('div', {
    class: 'panel-body',
    children: [
      row('Material', material),
      row('Polygon sides', polygonSides),
      row('Static', createStatic),
      row('Sensor', createSensor),
      row('Tags', createTags),
      el('div', { class: 'note', text: 'Drag on the canvas to place and size a body.' }),
    ],
  }), true)

  // --- side: fields and joints --------------------------------------------------------------
  const fieldKind = select([
    { value: 'radial', label: 'radial' },
    { value: 'uniform', label: 'uniform' },
    { value: 'drag', label: 'drag' },
  ])
  const fieldRegion = select([
    { value: 'circle', label: 'circle' },
    { value: 'aabb', label: 'rectangle' },
    { value: 'all', label: 'whole world' },
  ])
  const fieldStrength = numberInput({ title: 'radial: +attracts · uniform: N/kg · drag: coefficient' })
  fieldStrength.value = '20'
  const fieldFalloff = select([
    { value: 'inverseSquare', label: 'inverse square' },
    { value: 'linear', label: 'linear' },
    { value: 'none', label: 'none' },
  ])
  const fieldPanel = panel('Field tool', el('div', {
    class: 'panel-body',
    children: [
      row('Kind', fieldKind),
      row('Region', fieldRegion),
      row('Strength', fieldStrength),
      row('Falloff', fieldFalloff),
      el('div', { class: 'note', text: 'Drag to place the region. A uniform field is aimed by the drag direction.' }),
    ],
  }))

  const jointKind = select([
    { value: 'distance', label: 'distance' },
    { value: 'revolute', label: 'revolute' },
  ])
  const jointStiffness = numberInput({ min: 0, title: 'Hz — 0 is a rigid joint' })
  jointStiffness.value = '0'
  const jointDamping = numberInput({ min: 0, title: 'Damping ratio — 1 is critical' })
  jointDamping.value = '0.5'
  const jointMotorSpeed = numberInput({ title: 'rad/s of a relative to b, counter-clockwise' })
  jointMotorSpeed.value = '0'
  const jointMaxMotorTorque = numberInput({ min: 0, title: 'N·m — 0 means the motor is off' })
  jointMaxMotorTorque.value = '0'
  const jointPanel = panel('Joint tool', el('div', {
    class: 'panel-body',
    children: [
      row('Kind', jointKind),
      row('Stiffness (Hz)', jointStiffness),
      row('Damping', jointDamping),
      row('Motor speed', jointMotorSpeed),
      row('Max torque', jointMaxMotorTorque),
      el('div', {
        class: 'note',
        text: 'Drag from one body to another, or to empty space for a world anchor. ' +
              'A motor needs both a speed and a max torque.',
      }),
    ],
  }))

  // --- side: debug layers -------------------------------------------------------------------
  const toggles = {} as Record<ToggleKey, HTMLInputElement>
  const toggleRows: Node[] = []
  for (const t of TOGGLE_ROWS) {
    const box = checkbox({ testid: t.testid, title: `${t.label} (${t.keyHint})` })
    toggles[t.key] = box
    toggleRows.push(el('label', {
      class: 'toggle-row',
      children: [box, el('span', { text: t.label }), el('kbd', { text: t.keyHint })],
    }))
  }
  const debugPanel = panel('Debug layers', el('div', {
    class: 'panel-body', children: toggleRows,
  }), true)

  // --- side: rules, items, events -----------------------------------------------------------
  const rulesPanel = el('div', { class: 'panel-body' })
  const itemsPanel = el('div', { class: 'panel-body' })
  const eventsLog = el('div', { class: 'panel-body note mono' })

  const side = el('div', {
    class: 'side',
    children: [
      inspectorPanel,
      createPanel,
      fieldPanel,
      jointPanel,
      debugPanel,
      panel('Rules', rulesPanel),
      panel('Fields, joints & rules', itemsPanel),
      panel('Events', eventsLog),
    ],
  })

  const helpOverlay = buildHelp()

  const root = el('div', { class: 'shell', children: [bar, viewport, side] })
  mount.replaceChildren(root, helpOverlay)

  return {
    root, viewport, canvas,
    play, pause, step, reset,
    sceneMenu, save, open, undo, redo, help,
    tools, delete: deleteButton,
    material, polygonSides, createStatic, createSensor, createTags,
    fieldKind, fieldRegion, fieldStrength, fieldFalloff,
    jointKind, jointStiffness, jointDamping, jointMotorSpeed, jointMaxMotorTorque,
    hud, hudValues, toggles,
    scaleBar, scaleLabel, status, hint,
    inspector, inspectorBody, rulesPanel, itemsPanel, eventsLog,
    helpOverlay,
  }
}

/** A collapsible side section. `<details>` rather than hand-rolled, so it works with no script. */
function panel(title: string, body: HTMLElement, open = false): HTMLDetailsElement {
  const summary = el('summary', { children: [el('span', { text: title })] })
  return el('details', {
    class: 'panel',
    attrs: { open },
    children: [summary, body],
  }) as HTMLDetailsElement
}

/**
 * The in-app shortcut reference — the §5 MUST "discoverable from inside the app". Generated from
 * `BINDINGS`, so a binding cannot exist without appearing here.
 */
function buildHelp(): HTMLDivElement {
  const sections: Node[] = []
  for (const g of helpGroups()) {
    sections.push(el('h3', { text: g.group }))
    const grid: Node[] = []
    for (const b of g.items) {
      grid.push(el('kbd', { text: b.display ?? b.keys[0] }), el('span', { text: b.label }))
    }
    sections.push(el('div', { class: 'help-grid', children: grid }))
  }

  const close = button('Close', { class: 'help-close' })
  const card = el('div', {
    class: 'help',
    children: [
      el('h2', { text: 'Keyboard & mouse' }),
      el('p', {
        text: 'Drag on empty space with the middle button or the space-less right button to pan; ' +
              'wheel to zoom. With the Select tool, drag a body to grab it — the grab is a soft ' +
              'constraint, so the body keeps colliding while you pull it.',
      }),
      ...sections,
      el('h3', { text: 'Scenes' }),
      el('p', {
        text: 'Drop a .json file anywhere on the viewport, pick one with Open, choose a benchmark ' +
              'scene from the Scene menu, or append ?scene=02-stack to the URL.',
      }),
      close,
    ],
  })

  const backdrop = el('div', { class: 'help-backdrop', attrs: { hidden: true } })
  backdrop.append(card)
  close.addEventListener('click', () => { backdrop.hidden = true })
  backdrop.addEventListener('click', e => { if (e.target === backdrop) backdrop.hidden = true })
  return backdrop
}

/**
 * The §5 MUST scale indicator: a bar whose on-screen width is one grid division, labelled with
 * that division in metres. Derived from the same `gridSpacing` the grid uses, so the bar always
 * spans exactly one visible square and the two can never disagree.
 */
export function updateScale(shell: Shell, cam: Camera): void {
  const metres = gridSpacing(cam.zoom)
  shell.scaleBar.style.width = `${(metres * cam.zoom).toFixed(1)}px`
  shell.scaleLabel.textContent = formatMetres(metres)
}
