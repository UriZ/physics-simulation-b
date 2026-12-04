/**
 * The application: everything stitched together, and the only module that knows about both the
 * DOM and the simulation.
 *
 * It owns the camera, the frame loop, the pointer and keyboard handling, scene IO and the status
 * line. The pieces it drives are each testable on their own — `camera.ts`, `tools.ts`,
 * `scene-io.ts`, `shortcuts.ts` and `geom.ts` are DOM-free — so what is left here is wiring, and
 * wiring is what `browser-qa` exercises.
 *
 * Three things in here are easy to get wrong and are therefore stated:
 *
 *  - **The viewport size is measured once per resize, in CSS pixels, from the canvas's own
 *    bounding rectangle**, and the same numbers feed the render transform, `worldToScreen` and
 *    the pointer conversion. §7.1 defines screen space relative to the canvas element's top-left
 *    corner, so a script putting the mouse on a body depends on those three agreeing exactly.
 *  - **The frame loop advances the simulation with real elapsed time and renders unconditionally**
 *    — including while paused, so a paused drag, the overlays and the inspector stay live.
 *  - **`serialize()` is never called per frame.** The field and joint lists the renderer draws
 *    are cached and invalidated on an actual change; the inspector's material read is on
 *    selection and on a 10 Hz poll. The only per-frame core call is `bodies()`.
 */
import type { FieldDesc, Scene, SceneJoint, SimEvent, Vec2 } from '../core'
import type { Camera, Viewport } from './camera'
import {
  createCamera, frameRect, panByScreen, screenToWorld, screenToWorldLength, worldToScreen, zoomAt,
} from './camera'
import { dim, fmt, setOptions, trim } from './dom'
import { shapeArea } from './geom'
import { History } from './history'
import { Inspector, REFRESH_INTERVAL_MS } from './inspector'
import { fieldHandle, renderItems } from './items-ui'
import type { Preset } from './materials'
import { findPreset, paletteFor } from './materials'
import { defaultFlags, Renderer } from './render'
import type { DebugFlags } from './render'
import { RuleEditor } from './rules-ui'
import {
  downloadScene, loadBundledScene, loadSceneFile, loadSceneParam, pickSceneFile, sceneParam,
} from './scene-files'
import { SCENE_STEMS, saveSceneJson } from './scene-io'
import type { LoadResult } from './scene-files'
import { Sim } from './sim'
import type { Action } from './shortcuts'
import { match } from './shortcuts'
import type { Gesture, ToolId, ToolSettings } from './tools'
import { CLICK_SLOP_PX, commitGesture, defaultSettings } from './tools'
import type { Shell, ToggleKey } from './ui'
import { updateScale } from './ui'

/** How far, in CSS pixels, a click may miss a body and still hit it. */
const PICK_SLOP_PX = 4
/** Wheel sensitivity: one notch is about 10%. */
const ZOOM_PER_WHEEL = 0.0015

type PanState = { lastX: number; lastY: number } | null

export class App {
  readonly camera: Camera = createCamera()
  readonly sim: Sim
  private readonly renderer = new Renderer()
  private readonly history = new History()
  private readonly inspector: Inspector
  private readonly rules: RuleEditor

  private vp: Viewport = { width: 1, height: 1 }
  private dpr = 1
  private ctx: CanvasRenderingContext2D | null

  private tool: ToolId = 'select'
  private settings: ToolSettings = defaultSettings()
  private flags: DebugFlags = defaultFlags()
  private gesture: Gesture | null = null
  private pan: PanState = null
  private selectedId: string | null = null
  private palette: Preset[] = paletteFor(undefined)

  /** Cached `serialize()` projections; see the file comment on why these are not read per frame. */
  private fields: FieldDesc[] = []
  private joints: SceneJoint[] = []

  /**
   * The scene-load request counter — "last request wins", for every path with an `await` in it.
   *
   * The bundled scenes are lazy per-scene chunks (`scene-files.ts`), so two `scene-menu` changes
   * in quick succession resolve in *completion* order rather than request order, and both used to
   * apply: the slower chunk landed last and the user's last choice was silently gone, with the
   * title, the body count and the menu's own value all agreeing on the wrong scene (D036). A
   * scene menu is a request queue of depth one, so each async path claims a token before its
   * `await` and drops its result if anything has claimed one since.
   *
   * Synchronous scene replacement claims a token too — `applyScene`, `resetScene`, undo and redo
   * — so a chunk still in flight cannot clobber a §7.1 `loadScene()` or a reset that came after
   * it. That is the same bug seen from the other side.
   */
  private loadToken = 0

  private lastFrameTime = 0
  private lastInspectorPoll = 0
  private statusTimer = 0
  private eventLines: string[] = []
  private eventsDirty = false
  private running = false

  constructor(readonly shell: Shell) {
    this.ctx = shell.canvas.getContext('2d', { alpha: false })
    this.sim = new Sim({
      onDiagnostics: messages => this.onDiagnostics(messages),
      onWorldChanged: () => this.refreshWorldItems(),
      onEvent: e => this.logEvent(e),
    })

    this.inspector = new Inspector(this.sim, {
      beforeEdit: label => this.snapshot(label),
      afterEdit: () => this.refreshWorldItems(),
      onDelete: () => this.deleteSelection(),
      onDuplicate: () => this.duplicateSelection(),
      palette: () => this.palette,
    }, shell.inspectorBody)

    this.rules = new RuleEditor({
      addRule: desc => {
        this.snapshot('add rule')
        return this.sim.addRule(desc)
      },
      removeRule: id => {
        this.snapshot('remove rule')
        this.sim.removeHandle(id)
        this.refreshWorldItems()
      },
      rules: () => this.sim.world.serialize().rules ?? [],
      materials: () => this.sim.world.serialize().materials,
      status: (message, kind) => this.status(message, kind),
    }, shell.rulesPanel)

    this.attachToolbar()
    this.attachPointer()
    this.attachKeyboard()
    this.attachDrop()

    this.setTool('select')
    // The boot state used to be the one state in which nothing was greyed, because `setPaused`
    // and `select` were only ever called in response to something: `step` was clickable at boot
    // and refused while running, which is two different stories about the same button (D035).
    this.setPaused(this.sim.isPaused())
    this.select(null)
    this.applyFlagsToUi()
    this.setPalette(undefined)
    this.resize()
    this.refreshWorldItems()
    this.frameView()
    this.updateHint()
  }

  // --- lifecycle ---------------------------------------------------------------------------

  start(): void {
    if (this.running) return
    this.running = true
    this.lastFrameTime = performance.now()
    requestAnimationFrame(this.frame)
  }

  /** Loads whatever `?scene=` names, or leaves the default sandbox scene in place. */
  async loadFromUrl(): Promise<void> {
    const param = sceneParam(window.location.search)
    if (param === null) return
    const token = this.claimLoad()
    const result = await loadSceneParam(param, window.location.origin)
    // `main.ts` does not await this, so a user who picks a scene from the menu while a slow
    // `?scene=` fetch is still open has asked for the menu's scene, not the URL's.
    if (this.isCurrentLoad(token)) this.applyLoad(result)
  }

  /** Takes the next scene-load request token. See `loadToken`. */
  private claimLoad(): number {
    return ++this.loadToken
  }

  /** True while `token` is still the newest scene-load request. */
  private isCurrentLoad(token: number): boolean {
    return token === this.loadToken
  }

  private frame = (time: number): void => {
    const elapsed = Math.max(0, (time - this.lastFrameTime) / 1000)
    this.lastFrameTime = time

    this.sim.advance(elapsed)
    this.render()
    this.updateHud()

    if (time - this.lastInspectorPoll > REFRESH_INTERVAL_MS) {
      this.lastInspectorPoll = time
      this.inspector.refresh()
      this.flushEvents()
      // The hint quotes the selection's live marker lag, so it is refreshed with the inspector
      // rather than only when a tool or a layer changes.
      if (this.flags.contacts && this.selectedId !== null) this.updateHint()
    }
    requestAnimationFrame(this.frame)
  }

  private render(): void {
    const ctx = this.ctx
    if (ctx === null) return
    this.renderer.draw(ctx, {
      sim: this.sim,
      cam: this.camera,
      vp: this.vp,
      dpr: this.dpr,
      flags: this.flags,
      selected: this.selectedId,
      gesture: this.gesture,
      settings: this.settings,
      fields: this.fields,
      joints: this.joints,
    })
    updateScale(this.shell, this.camera)
  }

  // --- viewport ----------------------------------------------------------------------------

  /** The canvas's CSS size — what §7.1's screen space is measured in. */
  viewportSize(): Viewport {
    return this.vp
  }

  private resize(): void {
    const rect = this.shell.canvas.getBoundingClientRect()
    const width = Math.max(1, rect.width)
    const height = Math.max(1, rect.height)
    this.dpr = Math.min(window.devicePixelRatio || 1, 2)
    this.vp = { width, height }
    const bw = Math.round(width * this.dpr)
    const bh = Math.round(height * this.dpr)
    // Assigning `width`/`height` clears the canvas and resets its state, so it is guarded: a
    // ResizeObserver fires on every layout pass, not only on a real size change.
    if (this.shell.canvas.width !== bw) this.shell.canvas.width = bw
    if (this.shell.canvas.height !== bh) this.shell.canvas.height = bh
  }

  observeResize(): void {
    const observer = new ResizeObserver(() => this.resize())
    observer.observe(this.shell.viewport)
    window.addEventListener('resize', () => this.resize())
  }

  private frameView(): void {
    frameRect(this.camera, this.vp, this.sim.contentRect())
  }

  /** CSS pixels relative to the canvas's top-left corner — the §7.1 convention, from an event. */
  private eventToScreen(e: { clientX: number; clientY: number }): Vec2 {
    const rect = this.shell.canvas.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }

  private eventToWorld(e: { clientX: number; clientY: number }): Vec2 {
    return screenToWorld(this.camera, this.vp, this.eventToScreen(e))
  }

  // --- toolbar -----------------------------------------------------------------------------

  private attachToolbar(): void {
    const s = this.shell
    s.play.addEventListener('click', () => this.setPaused(false))
    s.pause.addEventListener('click', () => this.setPaused(true))
    s.step.addEventListener('click', () => this.stepOnce())
    s.reset.addEventListener('click', () => this.resetScene())
    s.save.addEventListener('click', () => this.saveScene())
    s.open.addEventListener('click', () => void this.openScene())
    s.undo.addEventListener('click', () => this.undo())
    s.redo.addEventListener('click', () => this.redo())
    s.help.addEventListener('click', () => this.toggleHelp())
    s.delete.addEventListener('click', () => this.deleteSelection())

    for (const id of Object.keys(s.tools) as ToolId[]) {
      s.tools[id].addEventListener('click', () => this.setTool(id))
    }

    s.sceneMenu.addEventListener('change', () => {
      const stem = s.sceneMenu.value
      if (stem === '') return
      void this.loadStem(stem)
    })

    // Tool settings. Each one writes straight into `settings`, which the pure builders in
    // `tools.ts` read — there is no second copy of any of this.
    s.material.addEventListener('change', () => { this.settings.material = s.material.value })
    s.polygonSides.addEventListener('change', () => {
      this.settings.polygonSides = clampInt(s.polygonSides.value, 3, 12, 5)
      s.polygonSides.value = String(this.settings.polygonSides)
    })
    s.createStatic.addEventListener('change', () => { this.settings.createStatic = s.createStatic.checked })
    s.createSensor.addEventListener('change', () => { this.settings.createSensor = s.createSensor.checked })
    s.createTags.addEventListener('change', () => { this.settings.tags = s.createTags.value })

    s.fieldKind.addEventListener('change', () => {
      this.settings.fieldKind = s.fieldKind.value as ToolSettings['fieldKind']
    })
    s.fieldRegion.addEventListener('change', () => {
      this.settings.fieldRegion = s.fieldRegion.value as ToolSettings['fieldRegion']
    })
    s.fieldStrength.addEventListener('change', () => {
      this.settings.fieldStrength = numberOr(s.fieldStrength.value, this.settings.fieldStrength)
    })
    s.fieldFalloff.addEventListener('change', () => {
      this.settings.fieldFalloff = s.fieldFalloff.value as ToolSettings['fieldFalloff']
    })

    s.jointKind.addEventListener('change', () => {
      this.settings.jointKind = s.jointKind.value as ToolSettings['jointKind']
    })
    s.jointStiffness.addEventListener('change', () => {
      this.settings.jointStiffness = Math.max(0, numberOr(s.jointStiffness.value, 0))
    })
    s.jointDamping.addEventListener('change', () => {
      this.settings.jointDamping = Math.max(0, numberOr(s.jointDamping.value, 0.5))
    })
    s.jointMotorSpeed.addEventListener('change', () => {
      this.settings.jointMotorSpeed = numberOr(s.jointMotorSpeed.value, 0)
    })
    s.jointMaxMotorTorque.addEventListener('change', () => {
      this.settings.jointMaxMotorTorque = Math.max(0, numberOr(s.jointMaxMotorTorque.value, 0))
    })

    for (const key of Object.keys(s.toggles) as ToggleKey[]) {
      s.toggles[key].addEventListener('change', () => {
        this.flags[key] = s.toggles[key].checked
        this.updateHint()
      })
    }
  }

  private applyFlagsToUi(): void {
    for (const key of Object.keys(this.shell.toggles) as ToggleKey[]) {
      this.shell.toggles[key].checked = this.flags[key]
    }
  }

  setTool(tool: ToolId): void {
    this.tool = tool
    for (const id of Object.keys(this.shell.tools) as ToolId[]) {
      this.shell.tools[id].setAttribute('aria-pressed', id === tool ? 'true' : 'false')
    }
    this.shell.canvas.className = tool === 'select' ? 'tool-select' : ''
    this.gesture = null
    this.updateHint()
  }

  // --- pointer -----------------------------------------------------------------------------

  private attachPointer(): void {
    const canvas = this.shell.canvas

    // Right-drag pans, so the context menu has to go. Middle-drag also pans and needs no
    // suppression beyond `preventDefault` on the down event.
    canvas.addEventListener('contextmenu', e => e.preventDefault())

    canvas.addEventListener('pointerdown', e => {
      canvas.setPointerCapture(e.pointerId)
      const world = this.eventToWorld(e)

      if (e.button === 1 || e.button === 2 || e.altKey) {
        e.preventDefault()
        this.pan = { lastX: e.clientX, lastY: e.clientY }
        return
      }
      if (e.button !== 0) return

      const slop = screenToWorldLength(this.camera, PICK_SLOP_PX)
      const hit = this.sim.pick(world, slop)

      if (this.tool === 'select') {
        this.select(hit)
        if (hit !== null) {
          // §5 MUST: the grab is a physical constraint, built in `Sim.beginDrag`. Nothing here
          // ever writes a position.
          this.sim.beginDrag(hit, world)
          canvas.classList.add('grabbing')
        } else {
          // Empty space with the select tool pans, which is what every canvas editor does.
          this.pan = { lastX: e.clientX, lastY: e.clientY }
        }
        return
      }

      this.gesture = {
        tool: this.tool,
        start: world,
        current: world,
        pick: hit,
        travelPx: 0,
      }
      if (this.tool === 'joint' && hit === null) {
        this.gesture = null
        this.status('start a joint on a body', 'warn')
      }
    })

    canvas.addEventListener('pointermove', e => {
      if (this.pan !== null) {
        panByScreen(this.camera, e.clientX - this.pan.lastX, e.clientY - this.pan.lastY)
        this.pan = { lastX: e.clientX, lastY: e.clientY }
        return
      }
      const world = this.eventToWorld(e)
      if (this.sim.dragging !== null) {
        this.sim.moveDrag(world)
        return
      }
      if (this.gesture !== null) {
        const before = worldToScreen(this.camera, this.vp, this.gesture.start)
        const screen = this.eventToScreen(e)
        this.gesture.current = world
        this.gesture.travelPx = Math.hypot(screen.x - before.x, screen.y - before.y)
      }
    })

    const release = (e: PointerEvent): void => {
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId)
      this.pan = null
      canvas.classList.remove('grabbing')
      if (this.sim.dragging !== null) {
        const travel = this.sim.dragTravel()
        this.sim.releaseDrag()
        if (travel > 0.001) this.status(`released after ${trim(travel)} m of constrained travel`)
        return
      }
      const g = this.gesture
      this.gesture = null
      if (g === null) return
      this.commit(g, e)
    }
    canvas.addEventListener('pointerup', release)
    canvas.addEventListener('pointercancel', release)

    canvas.addEventListener('wheel', e => {
      e.preventDefault()
      const factor = Math.exp(-e.deltaY * ZOOM_PER_WHEEL)
      zoomAt(this.camera, this.vp, this.eventToScreen(e), factor)
    }, { passive: false })
  }

  /** Turns a released gesture into a §2 call. The builders are pure; this is the side effect. */
  private commit(g: Gesture, e: PointerEvent): void {
    const bPick = g.tool === 'joint'
      ? this.sim.pick(this.eventToWorld(e), screenToWorldLength(this.camera, PICK_SLOP_PX))
      : null
    const preset = findPreset(this.palette, this.settings.material)
    const result = commitGesture(g, this.settings, preset, bPick)

    if (result.kind === 'none') {
      if (result.reason !== null && g.travelPx > CLICK_SLOP_PX) this.status(result.reason, 'warn')
      return
    }

    this.snapshot(`add ${result.kind}`)

    if (result.kind === 'body') {
      const id = this.sim.addBody(result.desc)
      if (id === '') {
        this.status('the world rejected that body — see the Events panel', 'error')
        return
      }
      this.select(id)
      const area = shapeArea(result.desc.shape)
      this.status(`added ${result.desc.shape.kind} ${id} · ${trim(area)} m² · ` +
                  `${trim((result.desc.density ?? 1) * area)} kg`)
    } else if (result.kind === 'field') {
      const id = this.sim.addField(result.desc)
      if (id === '') {
        this.status('the world rejected that field — see the Events panel', 'error')
        return
      }
      this.status(`added ${result.desc.kind} field ${id}`)
    } else {
      const id = this.sim.addJoint(result.desc)
      if (id === '') {
        this.status('the world rejected that joint — see the Events panel', 'error')
        return
      }
      this.status(`added ${result.desc.kind} joint ${id}`)
    }
    this.refreshWorldItems()
    this.sim.baseline()
  }

  // --- keyboard ----------------------------------------------------------------------------

  private attachKeyboard(): void {
    window.addEventListener('keydown', e => {
      // A shortcut must never steal a keystroke aimed at an input. `Escape` is the exception, so
      // that it still blurs out of the inspector.
      const target = e.target
      const typing = target instanceof HTMLElement &&
        (target.tagName === 'INPUT' || target.tagName === 'SELECT' ||
         target.tagName === 'TEXTAREA' || target.isContentEditable)
      if (typing && e.key !== 'Escape') return

      const action = match(e)
      if (action === null) return
      e.preventDefault()
      this.runAction(action)
    })
  }

  runAction(action: Action): void {
    switch (action) {
      case 'play-pause': this.setPaused(!this.sim.isPaused()); break
      case 'step': this.stepOnce(); break
      case 'reset': this.resetScene(); break
      case 'tool-select': this.setTool('select'); break
      case 'tool-circle': this.setTool('circle'); break
      case 'tool-box': this.setTool('box'); break
      case 'tool-polygon': this.setTool('polygon'); break
      case 'tool-field': this.setTool('field'); break
      case 'tool-joint': this.setTool('joint'); break
      case 'delete': this.deleteSelection(); break
      case 'duplicate': this.duplicateSelection(); break
      case 'save': this.saveScene(); break
      case 'open': void this.openScene(); break
      case 'undo': this.undo(); break
      case 'redo': this.redo(); break
      case 'toggle-contacts': this.toggleFlag('contacts'); break
      case 'toggle-aabb': this.toggleFlag('aabb'); break
      case 'toggle-velocity': this.toggleFlag('velocity'); break
      case 'toggle-sleep': this.toggleFlag('sleep'); break
      case 'toggle-joints': this.toggleFlag('joints'); break
      case 'toggle-grid': this.toggleFlag('grid'); break
      case 'toggle-hud': this.shell.hud.style.display = this.shell.hud.style.display === 'none' ? '' : 'none'; break
      case 'zoom-in': zoomAt(this.camera, this.vp, centreOf(this.vp), 1.2); break
      case 'zoom-out': zoomAt(this.camera, this.vp, centreOf(this.vp), 1 / 1.2); break
      case 'frame-all': this.frameView(); this.status('framed the scene'); break
      case 'help': this.toggleHelp(); break
      case 'cancel': this.cancel(); break
    }
  }

  private toggleFlag(key: ToggleKey): void {
    this.flags[key] = !this.flags[key]
    this.applyFlagsToUi()
    this.status(`${key}: ${this.flags[key] ? 'on' : 'off'}`)
    this.updateHint()
  }

  private cancel(): void {
    this.gesture = null
    this.pan = null
    this.sim.releaseDrag()
    if (!this.shell.helpOverlay.hidden) {
      this.shell.helpOverlay.hidden = true
      return
    }
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    this.select(null)
  }

  private toggleHelp(): void {
    this.shell.helpOverlay.hidden = !this.shell.helpOverlay.hidden
  }

  // --- simulation controls -----------------------------------------------------------------

  /**
   * `play` and `pause` are greyed by `dim`, never by `disabled` (D035).
   *
   * Clicking the one that is already in effect is a no-op because `sim.play()`/`sim.pause()` are
   * idempotent, which is the behaviour §7.2 needs: a driving script clicks `play` on a running
   * simulation without checking anything first, and the only wrong answer is to not respond at
   * all. `step` carries no greying of its own — see `stepOnce`, it is meaningful in both states.
   */
  setPaused(paused: boolean): void {
    if (paused) this.sim.pause()
    else this.sim.play()
    dim(this.shell.play, !paused)
    dim(this.shell.pause, paused)
  }

  /**
   * §7.1 `stepOnce`: "advance exactly one fixed step **while paused**". So a `step` click while
   * running pauses first and then advances one step — the only reading under which the button
   * and the hook agree, and the one a user means. `sim.stepOnce()` is `world.step()` with no
   * argument, which runs exactly one sub-step and does not touch the accumulator, so
   * `stats().steps` rises by exactly 1 however much real time had piled up.
   */
  stepOnce(): void {
    this.setPaused(true)
    this.sim.stepOnce()
    this.inspector.refresh(true)
  }

  resetScene(): void {
    this.claimLoad()
    this.sim.reset()
    this.afterSceneChange()
    this.status('reset to the scene\'s initial state')
  }

  // --- selection and editing ---------------------------------------------------------------

  get selected(): string | null { return this.selectedId }

  select(id: string | null): void {
    this.selectedId = id !== null && this.sim.world.getBody(id) !== undefined ? id : null
    this.inspector.select(this.selectedId)
    dim(this.shell.delete, this.selectedId === null)
  }

  /**
   * `delete` with nothing selected is a no-op (D035): the control is never `disabled`, so a
   * driving script may click it in any state. The status line says why — that is the UI
   * answering, not the console, which §7.3 forbids.
   */
  private deleteSelection(): void {
    const id = this.selectedId
    if (id === null) {
      this.status('nothing selected', 'warn')
      return
    }
    this.snapshot(`delete ${id}`)
    this.sim.removeBody(id)
    this.select(null)
    this.refreshWorldItems()
    this.sim.baseline()
    this.status(`deleted ${id}`)
  }

  /** Duplicates the selection, offset by a little, so building a row of anything is one key. */
  private duplicateSelection(): void {
    const id = this.selectedId
    if (id === null) return
    const scene = this.sim.world.serialize()
    const desc = (scene.bodies ?? []).find(b => b.id === id)
    if (desc === undefined) return
    this.snapshot(`duplicate ${id}`)
    const copy = { ...desc }
    delete copy.id
    copy.position = { x: desc.position.x + 0.3, y: desc.position.y + 0.3 }
    const made = this.sim.addBody(copy)
    if (made === '') {
      this.status('the world rejected that copy', 'error')
      return
    }
    this.select(made)
    this.refreshWorldItems()
    this.sim.baseline()
    this.status(`duplicated ${id} as ${made}`)
  }

  // --- history -----------------------------------------------------------------------------

  /** Takes the pre-edit snapshot. Every mutating path calls this exactly once, before mutating. */
  private snapshot(label: string): void {
    this.history.push(this.sim.snapshot(), label)
    this.updateHistoryButtons()
  }

  private undo(): void {
    const entry = this.history.undo(this.sim.snapshot())
    if (entry === null) {
      this.status('nothing to undo', 'warn')
      return
    }
    this.claimLoad()
    this.sim.loadScene(entry.scene)
    this.afterSceneChange()
    this.status(`undid: ${entry.label}`)
  }

  private redo(): void {
    const entry = this.history.redo(this.sim.snapshot())
    if (entry === null) {
      this.status('nothing to redo', 'warn')
      return
    }
    this.claimLoad()
    this.sim.loadScene(entry.scene)
    this.afterSceneChange()
    this.status(`redid: ${entry.label}`)
  }

  private updateHistoryButtons(): void {
    this.shell.undo.disabled = !this.history.canUndo
    this.shell.redo.disabled = !this.history.canRedo
    this.shell.undo.title = this.history.canUndo
      ? `Undo ${this.history.undoLabel} (Ctrl/⌘ Z)` : 'Nothing to undo'
    this.shell.redo.title = this.history.canRedo
      ? `Redo ${this.history.redoLabel} (Ctrl/⌘ ⇧ Z)` : 'Nothing to redo'
  }

  // --- scenes ------------------------------------------------------------------------------

  private attachDrop(): void {
    const zone = this.shell.viewport
    const show = (on: boolean): void => { zone.classList.toggle('drop-target', on) }

    // Both handlers must `preventDefault`, or the browser navigates to the dropped file and the
    // app is simply gone.
    for (const type of ['dragenter', 'dragover'] as const) {
      zone.addEventListener(type, e => {
        e.preventDefault()
        if (e.dataTransfer !== null) e.dataTransfer.dropEffect = 'copy'
        show(true)
      })
    }
    zone.addEventListener('dragleave', e => {
      if (e.target === zone) show(false)
    })
    zone.addEventListener('drop', e => {
      e.preventDefault()
      show(false)
      const file = e.dataTransfer?.files?.[0]
      if (file === undefined) {
        this.status('that drop contained no file', 'warn')
        return
      }
      const token = this.claimLoad()
      void loadSceneFile(file).then(result => {
        if (this.isCurrentLoad(token)) this.applyLoad(result)
      })
    })
  }

  private async loadStem(stem: string): Promise<void> {
    const token = this.claimLoad()
    const result = await loadBundledScene(stem)
    if (this.isCurrentLoad(token)) this.applyLoad(result)
  }

  private async openScene(): Promise<void> {
    // The token is claimed *after* the picker resolves, not before it: opening the dialog is not
    // itself a load request, and claiming early would make a cancelled dialog discard whatever
    // the user had asked for before clicking Open.
    const file = await pickSceneFile()
    if (file === null) return
    const token = this.claimLoad()
    const result = await loadSceneFile(file)
    if (this.isCurrentLoad(token)) this.applyLoad(result)
  }

  /**
   * The single funnel for every scene source: menu, drop, picker, `?scene=` and the hook.
   *
   * Warnings and errors go to the Events panel as well as the status line, because the status
   * line holds one message: a file with four warnings would otherwise show only the last one for
   * three seconds and then nothing at all.
   *
   * The confirmation reports **what the world actually holds**, not what the file offered. The
   * core skips an unusable body into `diagnostics()` rather than throwing (§7.3), so a file with
   * five junk bodies parses to "5 bodies" and loads to zero — reporting the file's count would
   * be a cheerful lie about a scene that is empty on screen.
   */
  private applyLoad(result: LoadResult): void {
    for (const w of result.warnings) this.pushEventLine(`! ${result.source}: ${w}`)
    if (result.scene === null) {
      // §7.3: a malformed file is a message in the UI, never a console error.
      for (const e of result.errors) this.pushEventLine(`! ${result.source}: ${e}`)
      this.flushEvents()
      this.status(`${result.source}: ${result.errors.join('; ')}`, 'error')
      return
    }
    this.applyScene(result.scene, result.scene.name ?? result.source)

    const got = this.sim.world.serialize()
    const asked = result.counts
    const loaded = {
      bodies: got.bodies?.length ?? 0, fields: got.fields?.length ?? 0,
      joints: got.joints?.length ?? 0, rules: got.rules?.length ?? 0,
    }
    const skipped = (Object.keys(loaded) as (keyof typeof loaded)[])
      .filter(k => loaded[k] < asked[k])
      .map(k => `${asked[k] - loaded[k]} ${k}`)
    const summary = `loaded ${result.source} — ${loaded.bodies} bodies, ${loaded.fields} fields, ` +
                    `${loaded.joints} joints, ${loaded.rules} rules`
    if (skipped.length > 0) {
      this.status(`${summary}; skipped ${skipped.join(', ')} — see the Events panel`, 'warn')
    } else if (result.warnings.length > 0) {
      this.status(`${summary} (${result.warnings.length} warning(s) in the Events panel)`, 'warn')
    } else {
      this.status(summary)
    }
    this.flushEvents()
  }

  applyScene(scene: Scene, name: string): void {
    // §7.1 `loadScene()` reaches this directly, so this is where a synchronous replacement
    // outranks a lazy chunk that has not landed yet. See `loadToken`.
    this.claimLoad()
    this.sim.loadScene(scene)
    this.sim.sceneName = scene.name ?? name
    this.history.clear()
    this.afterSceneChange()
    this.frameView()
    const stem = SCENE_STEMS.find(s => s === name)
    this.shell.sceneMenu.value = stem ?? ''
    document.title = `${this.sim.sceneName} — 2D Physics Sandbox`
  }

  private afterSceneChange(): void {
    this.select(null)
    this.setPalette(this.sim.world.serialize().materials)
    this.refreshWorldItems()
    this.updateHistoryButtons()
    this.inspector.refresh(true)
  }

  private saveScene(): void {
    const scene = this.sim.snapshot()
    const name = this.sim.sceneName ?? 'scene'
    const filename = downloadScene(scene, name)
    // The byte count is the useful confirmation: "saved" alone does not distinguish a real save
    // from one that wrote an empty scene.
    const bytes = saveSceneJson(scene, { name }).length
    this.status(`saved ${filename} — ${bytes} bytes, ${scene.bodies?.length ?? 0} bodies`)
  }

  private setPalette(table: Scene['materials']): void {
    this.palette = paletteFor(table)
    setOptions(this.shell.material, this.palette.map(p => ({
      value: p.name,
      label: `${p.name} · ρ${trim(p.density)} e${trim(p.restitution)} μ${trim(p.friction)}`,
    })))
    if (!this.palette.some(p => p.name === this.settings.material)) {
      this.settings.material = this.palette[0]?.name ?? 'default'
    }
    this.shell.material.value = this.settings.material
    this.inspector.setPalette(this.palette)
  }

  /** Re-reads the field, joint and rule projections. Called on a change, never per frame. */
  private refreshWorldItems(): void {
    const scene = this.sim.world.serialize()
    this.fields = scene.fields ?? []
    this.joints = scene.joints ?? []
    renderItems(this.shell.itemsPanel, this.fields, this.joints, {
      remove: id => {
        this.snapshot(`remove ${id}`)
        this.sim.removeHandle(id)
        this.refreshWorldItems()
        this.status(`removed ${id}`)
      },
      focus: (x, y) => {
        this.camera.cx = x
        this.camera.cy = y
      },
    })
    this.rules.refresh()
    if (this.selectedId !== null && this.sim.world.getBody(this.selectedId) === undefined) {
      this.select(null)
    }
  }

  // --- HUD, status, events -----------------------------------------------------------------

  private updateHud(): void {
    const s = this.sim.stats()
    const v = this.shell.hudValues
    let awake = 0
    for (const b of this.sim.bodies()) if (Number.isFinite(b.mass) && !b.asleep) awake++

    set(v.fps, fmt(s.fps, 1))
    set(v.frame, fmt(s.frameMs, 2))
    set(v.stepTime, fmt(s.stepTimeMs, 3))
    set(v.substeps, String(s.subSteps))
    set(v.bodies, String(s.bodyCount))
    set(v.awake, String(awake))
    set(v.contacts, String(s.contactCount))
    set(v.steps, String(s.steps))
    set(v.score, String(this.sim.world.score()))
    set(v.zoom, fmt(this.camera.zoom, 1))
    v.fps.classList.toggle('warn', s.fps > 0 && s.fps < 55)
  }

  status(message: string, kind: 'info' | 'warn' | 'error' = 'info'): void {
    const node = this.shell.status
    node.textContent = message
    node.className = `overlay status show${kind === 'info' ? '' : ' ' + kind}`
    window.clearTimeout(this.statusTimer)
    this.statusTimer = window.setTimeout(() => {
      node.className = 'overlay status'
    }, kind === 'error' ? 7000 : 3200)
  }

  /**
   * Core diagnostics go to the status line and the Events panel.
   *
   * This is the §7.3 mechanism: the core never writes to the console, it records complaints, and
   * the app is responsible for showing them. An unresolved material or a rejected scene entry
   * surfaces here rather than nowhere.
   */
  private onDiagnostics(messages: string[]): void {
    for (const m of messages) this.pushEventLine(`! ${m}`)
    const first = messages[0]
    if (first !== undefined) this.status(first, 'warn')
  }

  private logEvent(e: SimEvent): void {
    // Contact events in a 300-body pile would be thousands a second, so the log keeps the kinds
    // a user is actually watching for and counts the rest out of the way.
    if (e.type === 'contactBegin' || e.type === 'contactEnd') return
    const parts: string[] = [e.type]
    if (e.a !== undefined) parts.push(e.a)
    if (e.b !== undefined) parts.push(e.b)
    if (e.name !== undefined) parts.push(`"${e.name}"`)
    if (e.ruleId !== undefined) parts.push(`by ${e.ruleId}`)
    this.pushEventLine(parts.join(' '))
  }

  private pushEventLine(line: string): void {
    this.eventLines.push(line)
    if (this.eventLines.length > 60) this.eventLines.shift()
    this.eventsDirty = true
  }

  /** The events panel is rewritten at the inspector's poll rate, not per event. */
  private flushEvents(): void {
    if (!this.eventsDirty) return
    this.eventsDirty = false
    this.shell.eventsLog.textContent = this.eventLines.length === 0
      ? 'no events yet'
      : this.eventLines.slice(-30).reverse().join('\n')
    this.shell.eventsLog.style.whiteSpace = 'pre-wrap'
  }

  /** The marker lag for the selected body, in centimetres, when it is moving enough to notice. */
  private laggedBy(): string {
    const id = this.selectedId
    if (id === null) return ''
    const b = this.sim.world.getBody(id)
    if (b === undefined) return ''
    const speed = Math.hypot(b.velocity.x, b.velocity.y)
    const cm = speed * this.sim.timeStep * 100
    return cm < 0.5 ? '' : ` (${trim(cm, 1)} cm for ${id})`
  }

  private updateHint(): void {
    const hints: Record<ToolId, string> = {
      select: 'Drag a body to grab it with a soft constraint · drag empty space to pan · wheel to zoom',
      circle: 'Drag from the centre to set the radius',
      box: 'Drag corner to corner',
      polygon: `Drag to set the circumradius of a regular ${this.settings.polygonSides}-gon`,
      field: 'Drag to place the field region',
      joint: 'Drag from one body to another, or to empty space for a world anchor',
    }
    const layers = (Object.keys(this.flags) as (keyof DebugFlags)[]).filter(k => this.flags[k])
    // The contacts layer needs a caveat either way, and which caveat depends on whether the core
    // offers an exact reader — a settled pile showing no contact markers would otherwise read as
    // a broken overlay rather than as a sleeping island with no constraints.
    // The contacts layer's two caveats belong in the UI, not only in a comment: the solver's
    // contact geometry is captured before the position pass, so a marker trails a moving body by
    // exactly `speed * timestep`; and a sleeping island has no constraints at all. Both look like
    // bugs and neither is one. The lag is quoted at the selection's own speed when there is one,
    // because "10 cm behind" is a far more useful thing to read than "one sub-step".
    const contactNote = this.flags.contacts
      ? (this.sim.contactsAreLive
          ? `\ncontacts: solver geometry, markers trail by speed x ${trim(this.sim.timeStep, 4)} s` +
            `${this.laggedBy()}` +
            '\ndim markers = touching but asleep (no constraint)'
          : '\ncontacts: from contact events, point as of first touch')
      : ''
    this.shell.hint.textContent =
      `${hints[this.tool]}\nlayers: ${layers.length === 0 ? 'none' : layers.join(' · ')}` +
      contactNote
    this.shell.hint.style.whiteSpace = 'pre-line'
  }
}

const set = (node: HTMLElement, text: string): void => {
  // Guarded because writing `textContent` invalidates layout even when the value is unchanged,
  // and this runs ten times a frame.
  if (node.textContent !== text) node.textContent = text
}

const centreOf = (vp: Viewport): Vec2 => ({ x: vp.width / 2, y: vp.height / 2 })

const numberOr = (text: string, fallback: number): number => {
  const value = Number.parseFloat(text)
  return Number.isFinite(value) ? value : fallback
}

const clampInt = (text: string, lo: number, hi: number, fallback: number): number => {
  const value = Math.round(Number.parseFloat(text))
  if (!Number.isFinite(value)) return fallback
  return Math.min(hi, Math.max(lo, value))
}

/** Re-exported for `items-ui`'s field addressing convention, so there is one import site. */
export { fieldHandle }
