/**
 * The simulation host: the one owner of the live core world, the fixed-step clock, the body shape
 * cache, the contact mirror and the mouse drag constraint. Everything the UI knows about the
 * physics it learns through this object, and `window.__sim` (see `hook.ts`) is a thin projection
 * of it.
 *
 * Four things here are load-bearing:
 *
 *  1. **The clock is injected.** `clock: () => performance.now()` goes into every `loadScene`
 *     call — and there is no other way a world is made here, including the empty sandbox scene,
 *     precisely so the injection cannot be forgotten on one path. ADR-012 makes the core
 *     clock-free by design, so without this the §5 MUST step-time overlay renders a confident
 *     `0.00 ms` that looks like a fast frame rather than a missing injection.
 *  2. **Render rate is decoupled from the step rate.** `advance()` hands real elapsed time to
 *     `world.step(dt)`, which accumulates and runs whole fixed sub-steps (ADR-003) with its own
 *     cap of `WORLD.maxSubSteps`; a backgrounded tab drops the excess rather than simulating a
 *     four-second catch-up spike. The app additionally clamps the elapsed time it is willing to
 *     report, so the first frame after a stall is one frame, not a surprise.
 *  3. **The shape cache exists because §2 has no shape accessor.** `BodyState` carries no shape,
 *     so drawing and picking need a mirror. It is filled from `serialize()` on load and kept in
 *     step by the `bodyAdded`/`bodyRemoved` events; a body added by a rule's `spawn` action
 *     triggers at most one `serialize()` on the next frame, never one per body.
 *  4. **Every mutation goes through a method that wakes.** `editBody` and `addJoint` wake inside
 *     the core (D007), which covers the inspector and the drag; the ones that do not are called
 *     out at their call sites.
 */
import type {
  BodyDesc, BodyState, FieldDesc, JointDesc, RuleDesc, Scene, ShapeDesc, SimEvent, Vec2,
  WorldInternal, WorldStats,
} from '../core'
import { loadSceneImpl } from '../core'
import { toLocal, toWorld } from './vec'
import { boundingRadius, containsPoint, emptyRect, growRect, rectIsEmpty, worldAabb } from './geom'
import type { WorldRect } from './camera'

/** Longest real interval a single frame may hand the simulation, in seconds. */
const MAX_FRAME_DT = 0.1

/**
 * The mouse spring, in Hz and as a damping ratio. §2's `stiffness` is an oscillation frequency,
 * which makes the constraint **mass-independent**: the same numbers drag a foam box and a steel
 * one at the same rate, which is the whole reason the soft distance joint is the right primitive
 * here rather than a force proportional to displacement.
 */
export const DRAG_STIFFNESS_HZ = 7
export const DRAG_DAMPING = 1

/**
 * **The constraint's rest target is clamped to this many metres from the grab point**, and this
 * is the single most important number in the drag.
 *
 * A soft spring's impulse is proportional to its error, and §2's `distance` joint has no
 * `maxForce` — Box2D's mouse joint caps it at a multiple of the body's mass, and there is no
 * equivalent field to set here. So an uncapped spring to the cursor is a *catapult*: measured, a
 * cursor thrown 20 m away in one frame gave the body 4.85 m of displacement in a single 1/60 s
 * sub-step (≈ 290 m/s) and put it straight through a static wall. That is not a teleport in the
 * "assigned a position" sense, but it is indistinguishable from one and it breaks collision.
 *
 * Clamping the *target* instead of the impulse bounds the error, and therefore the speed, while
 * leaving the constraint entirely in the solver's hands — nothing writes a position, the body
 * still collides, and it still shoves what it runs into. The visible behaviour is a maximum drag
 * speed: a cursor moved faster than the body can follow is chased rather than snapped to, which
 * is exactly how a force-capped mouse joint behaves.
 *
 * Measured at 0.35 m and 7 Hz, pulling the bottom box out of a settled five-box stack with the
 * cursor thrown 20 m away: worst-case single-sub-step displacement **0.308 m (18.5 m/s)**, down
 * from 4.85 m uncapped. That is still a fast throw, deliberately — and it is inside what the
 * core's anti-tunnelling covers: the same gesture driven into a static wall stops dead at walls
 * 1 m, 0.3 m, 0.1 m **and 0.05 m** thick, with the box's centre landing within 0.01 m of the
 * contact position every time. Lowering the cap further would only make the drag feel sluggish.
 */
export const DRAG_MAX_PULL = 0.35

/**
 * A contact for the debug overlay.
 *
 * `live` distinguishes the two things the layer draws, and they mean genuinely different things:
 *
 *  - `live: true` — a constraint the solver is currently solving, from `WorldInternal.contacts()`.
 *  - `live: false` — a pair in the **touching set** with no constraint behind it, which is what a
 *    *sleeping* island looks like. The pipeline drops a pair with no awake dynamic side, so a
 *    settled pile has zero constraints while still being very much in contact. Drawing nothing
 *    there makes a correct engine look broken, so these are drawn dimmed instead, from the event
 *    mirror, with the point as of `contactBegin` — which for something that has been asleep for
 *    half a second is exactly where it still is.
 */
export interface AppContact {
  a: string
  b: string
  point: Vec2
  normal: Vec2
  live: boolean
}

/**
 * `WorldInternal.contacts()`, duck-typed rather than imported.
 *
 * It is a core extension added for this overlay (T017) and is not part of §2, so the app reads it
 * defensively: with it, the contacts layer is exact; without it, the event mirror below is the
 * fallback. Duck-typing rather than importing `ContactView` keeps the app compiling against a
 * core that does not have it, which is how this was built — and is a property worth keeping,
 * since nothing else in the app depends on a non-§2 member being present.
 */
interface ContactReader {
  contacts(): { a: string; b: string; point: Vec2; normal: Vec2 }[]
}

export interface SimCallbacks {
  /** Diagnostics drained from the core. §7.3 forbids the console, so these go to the UI. */
  onDiagnostics(messages: string[]): void
  /** A body was added or removed by anything other than a direct UI call. */
  onWorldChanged(): void
  onEvent(e: SimEvent): void
}

export class Sim {
  world: WorldInternal
  /** The scene `reset()` returns to. Re-baselined by `baseline()` — see its comment. */
  private initial: Scene
  private baselineSteps = 0
  private shapes = new Map<string, ShapeDesc>()
  private sensors = new Set<string>()
  private shapesDirty = false
  private unsubscribe: (() => void)[] = []
  private contactMirror = new Map<string, AppContact>()
  /**
   * The ids `loadScene` will replay a `bodyAdded` for (D030). See `logWorthy`.
   */
  private loadBacklog = new Set<string>()
  private h = 1 / 60
  private diagCursor = 0
  private paused = true
  private frameDtMs = 0
  private fpsEma = 0
  private lastSubSteps = 0
  private drag: DragHandle | null = null
  /** The scene's name, for the save filename and the title bar. */
  sceneName: string | undefined

  constructor(private cb: SimCallbacks, scene?: Scene) {
    const initial = scene ?? emptyScene()
    this.world = loadSceneImpl(initial, { clock: now })
    this.initial = initial
    this.sceneName = initial.name
    this.afterLoad()
  }

  // --- scene lifecycle ---------------------------------------------------------------------

  /** §7.1 `loadScene`: replaces the current scene, and with it the reset baseline. */
  loadScene(scene: Scene): void {
    this.releaseDrag()
    this.detach()
    this.world = loadSceneImpl(scene, { clock: now })
    this.initial = scene
    this.sceneName = scene.name
    this.afterLoad()
    this.cb.onWorldChanged()
  }

  /** §7.1 `reset`: the current scene from its initial state, velocities and all. */
  reset(): void {
    this.releaseDrag()
    this.detach()
    this.world = loadSceneImpl(this.initial, { clock: now })
    this.afterLoad()
    this.cb.onWorldChanged()
  }

  /**
   * Re-baselines what `reset()` returns to.
   *
   * Called after a user edit, and a no-op unless the simulation has not advanced since the
   * current baseline was taken. The effect is that building a scene while paused keeps the build
   * across a reset — otherwise the first press of `reset` would silently throw away everything
   * the user had placed — while an edit made after the simulation has run does not quietly
   * redefine "initial state" to mean "mid-flight".
   */
  baseline(): void {
    if (this.world.stats().steps !== this.baselineSteps) return
    this.initial = this.world.serialize()
    if (this.sceneName !== undefined) this.initial.name = this.sceneName
  }

  /** The scene for a save or a history snapshot. Exact, including the §3 `state` block. */
  snapshot(): Scene {
    const scene = this.world.serialize()
    if (this.sceneName !== undefined) scene.name = this.sceneName
    return scene
  }

  private afterLoad(): void {
    this.baselineSteps = this.world.stats().steps
    this.diagCursor = 0
    this.contactMirror.clear()
    this.resyncShapes()
    const h = this.world.serialize().world?.fixedTimeStep
    this.h = typeof h === 'number' && h > 0 ? h : 1 / 60
    // Recorded *after* the shape mirror is built, so it is exactly the set `populate` queued an
    // event for (D030). Each id is consumed by the first `bodyAdded` that names it, so a body
    // genuinely re-added under the same id later is still reported.
    this.loadBacklog = new Set(this.shapes.keys())
    this.attach()
    this.drainDiagnostics()
  }

  private attach(): void {
    const w = this.world
    this.unsubscribe = [
      w.on('bodyAdded', e => {
        // The id alone; §2's event carries no desc. An id the cache has not seen means a rule
        // spawned it, so the cache is marked stale and re-synced once on the next frame.
        if (e.a !== undefined && !this.shapes.has(e.a)) this.shapesDirty = true
        // D030: `loadScene` leaves a `bodyAdded` queued for every body it loaded, which the bus
        // delivers on the first step after the load. Those are the initial population, not
        // deltas — forwarding them would put 303 lines into the Events panel every time
        // `08-stress-300` is opened and flush everything useful out of it.
        if (e.a !== undefined && this.loadBacklog.delete(e.a)) return
        this.cb.onEvent(e)
      }),
      w.on('bodyRemoved', e => {
        if (e.a !== undefined) {
          this.shapes.delete(e.a)
          this.sensors.delete(e.a)
          this.forgetContacts(e.a)
        }
        this.cb.onEvent(e)
      }),
      w.on('contactBegin', e => { this.rememberContact(e); this.cb.onEvent(e) }),
      w.on('contactEnd', e => { this.forgetContact(e); this.cb.onEvent(e) }),
      w.on('sensorEnter', e => this.cb.onEvent(e)),
      w.on('sensorExit', e => this.cb.onEvent(e)),
      w.on('ruleFired', e => this.cb.onEvent(e)),
      w.on('emit', e => this.cb.onEvent(e)),
    ]
  }

  private detach(): void {
    for (const off of this.unsubscribe) off()
    this.unsubscribe = []
  }

  // --- the shape mirror --------------------------------------------------------------------

  /**
   * One `serialize()`, which is the only way to read a shape back out of the core — and the only
   * way to learn the sensor flag, which §2's `BodyState` does not report either.
   */
  private resyncShapes(): void {
    this.shapes.clear()
    this.sensors.clear()
    const scene = this.world.serialize()
    for (const desc of scene.bodies ?? []) {
      if (typeof desc.id !== 'string') continue
      this.shapes.set(desc.id, desc.shape)
      if (desc.sensor === true) this.sensors.add(desc.id)
    }
    this.shapesDirty = false
  }

  /** Records a shape the app itself created, so no `serialize()` is needed for the common case. */
  private noteShape(id: string, desc: BodyDesc): void {
    if (id === '') return
    this.shapes.set(id, desc.shape)
    if (desc.sensor === true) this.sensors.add(id)
    else this.sensors.delete(id)
  }

  shapeOf(id: string): ShapeDesc | undefined {
    return this.shapes.get(id)
  }

  /** §2 reports `mass`, `asleep` and `tags` on a body but not the sensor flag. This mirrors it. */
  isSensor(id: string): boolean {
    return this.sensors.has(id)
  }

  // --- the contact mirror ------------------------------------------------------------------

  private static pairKey = (a: string, b: string): string => `${a} ${b}`

  private rememberContact(e: SimEvent): void {
    if (e.a === undefined || e.b === undefined) return
    this.contactMirror.set(Sim.pairKey(e.a, e.b), {
      a: e.a,
      b: e.b,
      point: e.point ?? { x: 0, y: 0 },
      normal: e.normal ?? { x: 0, y: 1 },
      live: false,
    })
  }

  private forgetContact(e: SimEvent): void {
    if (e.a === undefined || e.b === undefined) return
    this.contactMirror.delete(Sim.pairKey(e.a, e.b))
  }

  private forgetContacts(id: string): void {
    for (const [key, c] of this.contactMirror) {
      if (c.a === id || c.b === id) this.contactMirror.delete(key)
    }
  }

  /**
   * The contacts for the `debug-toggle-contacts` layer.
   *
   * Prefers the core's `contacts()` — the live constraint array, one entry per contact *point*,
   * with the geometry `prepareContacts` captured this sub-step. Two consequences of that worth
   * knowing before reading the overlay as truth:
   *
   *  - it is up to one sub-step behind the bodies drawn beside it, because the geometry predates
   *    `integratePositions`; and
   *  - **a sleeping island reports no contacts at all**, because the pipeline drops a pair with
   *    no awake dynamic side. A settled pile's markers vanish, which is correct and is called out
   *    in the hint line so it does not read as a bug.
   *
   * Without that reader (§2 offers only `stats().contactCount`) this falls back to the event
   * mirror: every pair in the touching set, carrying its point and normal **as of
   * `contactBegin`** — right for a settled stack, visibly stale for a rolling circle. `exact`
   * carries which of the two a caller is looking at.
   */
  contacts(): AppContact[] {
    const reader = this.world as unknown as Partial<ContactReader>
    if (typeof reader.contacts !== 'function') {
      // No exact reader: the mirror is all there is, and none of it is live geometry.
      return [...this.contactMirror.values()]
    }
    const live = reader.contacts().map(c => ({ ...c, live: true }))

    // Add the touching pairs the solver is not solving — a sleeping island. Keyed both ways round
    // because the mirror is keyed by the `contactBegin` event's (a, b) and `contacts()` reports
    // the constraint's own ordering; there is no guarantee the two agree, and a pair drawn twice
    // (once bright, once dim) would be worse than the problem being solved.
    const seen = new Set<string>()
    for (const c of live) {
      seen.add(`${c.a} ${c.b}`)
      seen.add(`${c.b} ${c.a}`)
    }
    for (const c of this.contactMirror.values()) {
      if (!seen.has(`${c.a} ${c.b}`)) live.push(c)
    }
    return live
  }

  get contactsAreLive(): boolean {
    return typeof (this.world as unknown as Partial<ContactReader>).contacts === 'function'
  }

  // --- the clock --------------------------------------------------------------------------

  isPaused(): boolean { return this.paused }
  play(): void { this.paused = false }
  pause(): void { this.paused = true }
  togglePlay(): void { this.paused = !this.paused }

  /** §7.1 `stepOnce`: exactly one fixed sub-step. `step()` with no argument is that, by design. */
  stepOnce(): void {
    this.refreshDragConstraint()
    this.world.step()
    this.lastSubSteps = 1
    this.afterStep()
  }

  /**
   * One frame of real time. Returns the number of fixed sub-steps that ran, which is 0 while
   * paused — the render still happens, so the overlay and a paused drag stay live.
   */
  advance(elapsedSeconds: number): number {
    this.frameDtMs = elapsedSeconds * 1000
    // An exponential moving average rather than a per-frame reciprocal: an instantaneous FPS
    // readout from one frame interval is unreadable noise.
    const inst = elapsedSeconds > 0 ? 1 / elapsedSeconds : 0
    this.fpsEma = this.fpsEma === 0 ? inst : this.fpsEma * 0.9 + inst * 0.1

    this.refreshDragConstraint()
    if (this.paused) {
      this.lastSubSteps = 0
      this.drainDiagnostics()
      return 0
    }
    const before = this.world.stats().steps
    // Clamped before the core sees it: the core's own cap drops the excess and *reports* it,
    // which would fill the diagnostics list with one entry a frame for as long as a tab is
    // throttled. Clamping here means a stall costs one frame of simulated time, silently.
    this.world.step(Math.min(elapsedSeconds, MAX_FRAME_DT))
    this.lastSubSteps = this.world.stats().steps - before
    this.afterStep()
    return this.lastSubSteps
  }

  private afterStep(): void {
    if (this.shapesDirty) {
      this.resyncShapes()
      this.cb.onWorldChanged()
    }
    this.drainDiagnostics()
  }

  /**
   * Reports only diagnostics the UI has not seen.
   *
   * `diagnostics()` is a *cursorless* read — it returns the world's whole accumulated list every
   * time, by design, so that nothing can consume another reader's messages. Re-reporting all of
   * them on every frame would turn one bad scene entry into a status line that never stops
   * scrolling, so the cursor lives here. It resets with the world, because a new world starts a
   * new list.
   */
  private drainDiagnostics(): void {
    const all = this.world.diagnostics()
    if (all.length <= this.diagCursor) {
      // A shorter list than last time means a different world; re-read from the start.
      if (all.length < this.diagCursor) this.diagCursor = 0
      else return
    }
    const fresh = all.slice(this.diagCursor)
    this.diagCursor = all.length
    if (fresh.length > 0) this.cb.onDiagnostics(fresh)
  }

  /** §7.1 `stats()`: the core's `WorldStats` plus the app's measured frame rate. */
  stats(): WorldStats & { fps: number; frameMs: number; subSteps: number } {
    const s = this.world.stats()
    return {
      ...s,
      fps: this.fpsEma,
      frameMs: this.frameDtMs,
      subSteps: this.lastSubSteps,
    }
  }

  // --- queries ----------------------------------------------------------------------------

  bodies(): BodyState[] { return this.world.bodies() }

  /**
   * The world's fixed sub-step in seconds. Read from the scene rather than assumed to be 1/60,
   * because §3 lets a scene set it and the contact-marker lag is exactly `speed * this`.
   *
   * Cached at load: it cannot change without a new world, and the only way to read it is
   * `serialize()`, which the UI asks for ten times a second while the contacts layer is on.
   */
  get timeStep(): number { return this.h }

  /**
   * The topmost body containing a world point. Later bodies win, which puts the most recently
   * created one on top — the same order they are drawn in.
   *
   * **Two passes, and the order is the point.** An exact hit anywhere in the scene beats a
   * slopped hit everywhere, because the slop is a fixed number of screen pixels converted to
   * metres and at low zoom that is a large distance in world terms. Measured on `02-stack`
   * zoomed to fit (13.0 px/m, 4 px of slop = 0.31 m) with a single slopped pass: clicking the
   * exact centre of each 0.5 m box selected **the box above it**, every time, because the higher
   * box's slopped region reached down past the lower box's centre and the higher box is
   * topmost. The hook was reporting the right pixel and the pick was answering the wrong body.
   *
   * So: find an exact container first; fall back to the slop only when the click genuinely
   * missed everything, which is the case the slop exists for.
   */
  pick(p: Vec2, slopMetres = 0): string | null {
    const list = this.world.bodies()
    const scan = (slop: number): string | null => {
      for (let i = list.length - 1; i >= 0; i--) {
        const b = list[i]
        const shape = this.shapes.get(b.id)
        if (shape === undefined) continue
        if (containsPoint(shape, b.position, b.angle, p, slop)) return b.id
      }
      return null
    }
    return scan(0) ?? (slopMetres > 0 ? scan(slopMetres) : null)
  }

  /** The world rectangle covering every body, for "fit to view". */
  contentRect(): WorldRect {
    const r = emptyRect()
    for (const b of this.world.bodies()) {
      const shape = this.shapes.get(b.id)
      if (shape === undefined) continue
      growRect(r, worldAabb(shape, b.position, b.angle))
    }
    if (rectIsEmpty(r)) return { minX: -8, minY: -2, maxX: 8, maxY: 10 }
    return r
  }

  /** The resolved material numbers, which only the §3 `state` block carries. */
  materialOf(id: string): { density: number; restitution: number; friction: number } | null {
    const scene = this.world.serialize()
    const index = (scene.bodies ?? []).findIndex(d => d.id === id)
    const state = scene.state?.bodies?.[index]
    if (index < 0 || state === undefined) return null
    return { density: state.density, restitution: state.restitution, friction: state.friction }
  }

  // --- mutation ---------------------------------------------------------------------------

  /** Adds a body and mirrors its shape. Returns `''` when the core rejected the desc. */
  addBody(desc: BodyDesc): string {
    const id = this.world.addBody(desc)
    this.noteShape(id, desc)
    this.drainDiagnostics()
    return id
  }

  removeBody(id: string): void {
    if (this.drag?.id === id) this.releaseDrag()
    // `removeBody` wakes everything that was touching or jointed to it, inside the core (D007).
    this.world.removeBody(id)
    this.shapes.delete(id)
    this.sensors.delete(id)
    this.forgetContacts(id)
    this.drainDiagnostics()
  }

  addField(desc: FieldDesc): string {
    const id = this.world.addField(desc)
    this.drainDiagnostics()
    return id
  }

  addJoint(desc: JointDesc): string {
    const id = this.world.addJoint(desc)
    this.drainDiagnostics()
    return id
  }

  addRule(desc: RuleDesc): string {
    const id = this.world.addRule(desc)
    this.drainDiagnostics()
    return id
  }

  removeHandle(id: string): void {
    this.world.remove(id)
    this.drainDiagnostics()
  }

  /** The inspector's write path. Wakes the body and everything touching it, inside the core. */
  editBody(id: string, edit: Parameters<WorldInternal['editBody']>[1]): boolean {
    const ok = this.world.editBody(id, edit)
    // The sensor flag is app-mirrored (see `isSensor`), so an edit that changes it has to be
    // reflected here or the body keeps being drawn as solid.
    if (ok && edit.sensor !== undefined) {
      if (edit.sensor === true) this.sensors.add(id)
      else this.sensors.delete(id)
    }
    this.drainDiagnostics()
    return ok
  }

  // --- the mouse drag constraint (§5 MUST) -------------------------------------------------

  /**
   * Grabs a body at a world point.
   *
   * A **dynamic** body is held by a soft `distance` joint of rest length 0 between the grab point
   * on the body and the cursor: a real constraint solved by the solver, so the dragged body still
   * collides, still receives gravity and still shoves everything it runs into. Nothing anywhere
   * writes its position.
   *
   * A **static** body has no dynamics to constrain — zero inverse mass means a constraint impulse
   * does nothing at all — so it is repositioned directly through `editBody`, which wakes
   * everything resting on it. That is a teleport, deliberately and only for statics; it is the
   * difference between "the ground cannot be moved" and "moving the ground works".
   */
  beginDrag(id: string, p: Vec2): boolean {
    const body = this.world.getBody(id)
    if (body === undefined) return false
    this.releaseDrag()
    this.drag = {
      id,
      // Origin-relative, so the grab point tracks the body's pose. `toWorld` of this against the
      // current `position`/`angle` reproduces the world anchor §2 wants, and the core converts it
      // to its own centroid-relative frame itself.
      localGrab: toLocal(p, body.position, body.angle),
      target: { x: p.x, y: p.y },
      jointId: null,
      kinematic: !Number.isFinite(body.mass),
      startPosition: { x: body.position.x, y: body.position.y },
      grabOffset: { x: body.position.x - p.x, y: body.position.y - p.y },
    }
    this.refreshDragConstraint()
    return true
  }

  moveDrag(p: Vec2): void {
    if (this.drag === null) return
    this.drag.target = { x: p.x, y: p.y }
  }

  releaseDrag(): void {
    if (this.drag === null) return
    if (this.drag.jointId !== null) this.world.remove(this.drag.jointId)
    this.drag = null
  }

  get dragging(): DragInfo | null {
    if (this.drag === null) return null
    const body = this.world.getBody(this.drag.id)
    if (body === undefined) return null
    return {
      id: this.drag.id,
      target: this.drag.target,
      anchor: toWorld(this.drag.localGrab, body.position, body.angle),
      kinematic: this.drag.kinematic,
    }
  }

  /**
   * Re-points the drag constraint at the cursor, once per frame before the step.
   *
   * The joint is removed and re-added rather than edited, because §2 stores a `b: null` anchor as
   * a fixed world point at creation and offers no setter — "joint anchors are given in world
   * coordinates as of the moment the joint is created". What that costs is one sub-step of warm
   * starting per frame; a soft constraint derives its impulse from the current error through the
   * implicit solve, so the loss is not observable in the drag's behaviour, and the joint persists
   * across every sub-step *within* a frame, which is where warm starting earns its keep.
   *
   * `addJoint` wakes both ends inside the core (D007), so grabbing a sleeping body works without
   * anything here having to know about sleep.
   */
  private refreshDragConstraint(): void {
    const d = this.drag
    if (d === null) return
    const body = this.world.getBody(d.id)
    if (body === undefined) {
      // The body was destroyed mid-drag, by a rule or by a delete.
      this.drag = null
      return
    }
    if (d.jointId !== null) {
      this.world.remove(d.jointId)
      d.jointId = null
    }
    if (d.kinematic) {
      // A static body: move it, and let `editBody` wake whatever was resting on it.
      this.world.editBody(d.id, {
        position: { x: d.target.x + d.grabOffset.x, y: d.target.y + d.grabOffset.y },
      })
      return
    }
    const anchor = toWorld(d.localGrab, body.position, body.angle)
    // The clamp that turns a catapult into a drag — see `DRAG_MAX_PULL`.
    const dx = d.target.x - anchor.x, dy = d.target.y - anchor.y
    const reach = Math.hypot(dx, dy)
    const k = reach > DRAG_MAX_PULL ? DRAG_MAX_PULL / reach : 1
    const id = this.world.addJoint({
      kind: 'distance',
      a: d.id,
      b: null,
      anchorA: anchor,
      anchorB: { x: anchor.x + dx * k, y: anchor.y + dy * k },
      length: 0,
      stiffness: DRAG_STIFFNESS_HZ,
      damping: DRAG_DAMPING,
    })
    d.jointId = id === '' ? null : id
    if (id === '') this.drainDiagnostics()
  }

  /** The straight-line distance a dragged body has travelled, for the status line. */
  dragTravel(): number {
    if (this.drag === null) return 0
    const body = this.world.getBody(this.drag.id)
    if (body === undefined) return 0
    return Math.hypot(body.position.x - this.drag.startPosition.x,
                      body.position.y - this.drag.startPosition.y)
  }

  dispose(): void {
    this.releaseDrag()
    this.detach()
  }
}

interface DragHandle {
  id: string
  localGrab: Vec2
  target: Vec2
  jointId: string | null
  /** True for a static body, which is repositioned rather than constrained. */
  kinematic: boolean
  startPosition: Vec2
  grabOffset: Vec2
}

export interface DragInfo {
  id: string
  target: Vec2
  anchor: Vec2
  kinematic: boolean
}

/** ADR-012: the app is the caller that supplies a real clock, or `stepTimeMs` reads 0. */
const now = (): number => performance.now()

/** The scene the app opens with when no `?scene=` and no file: flat ground and nothing else. */
export function emptyScene(): Scene {
  return {
    version: 1,
    name: 'sandbox',
    world: { gravity: { x: 0, y: -9.81 }, fixedTimeStep: 1 / 60, seed: 0 },
    bodies: [
      {
        id: 'ground',
        shape: { kind: 'box', width: 40, height: 0.5 },
        position: { x: 0, y: -0.25 },
        static: true,
        friction: 0.6,
        restitution: 0,
        tags: ['ground'],
      },
    ],
    fields: [],
    joints: [],
    rules: [],
  }
}

/** Re-exported so callers do not need `geom` for the one thing they ask of it. */
export { boundingRadius }
