/**
 * Canvas2D rendering. One function, called once a frame, allocating nothing per body.
 *
 * The §5 MUST is 60 fps with 200 interacting dynamic bodies, and Canvas2D reaches that only if
 * the draw loop is not fighting the context's state machine. Three rules hold throughout:
 *
 *  - **Batch by style, not by body.** Bodies are bucketed once into static / awake / asleep /
 *    sensor index lists, then each bucket is drawn as a *single* path with one `fill()` and one
 *    `stroke()`. A per-body `save`/`restore` pair plus a `fillStyle` write — the obvious way to
 *    write this — costs more than the geometry does.
 *  - **No `save`/`restore`/`translate`/`rotate` inside a loop.** Vertices are rotated by hand
 *    with a `cos`/`sin` pair per body. That is also what keeps `worldToScreen` honest: the canvas
 *    transform is set once per frame from `camera.canvasTransform` and never touched again.
 *  - **Allocate nothing per body per frame.** The four index buckets are owned by the `Renderer`
 *    and have their `length` reset rather than being rebuilt; vertices go straight into the path
 *    without an intermediate array. The only per-frame allocation proportional to body count is
 *    the `BodyState[]` that §2's `bodies()` returns, which the app cannot avoid — there is no
 *    zero-copy read in the public surface.
 *
 * The grid is drawn analytically from the visible world rectangle, so its cost depends on the
 * zoom and not at all on the number of bodies.
 *
 * **No text is drawn on the canvas.** The camera transform has a negative Y scale (that is the
 * one +Y-up → +Y-down flip in the application), so canvas text inside it would be mirrored, and
 * compensating locally is exactly the ad-hoc flip that would make the rendering and
 * `worldToScreen` disagree. Every label — the HUD, the scale indicator, the status line — is a
 * DOM element positioned over the canvas instead.
 */
import type { BodyState, FieldDesc, SceneJoint, ShapeDesc, Vec2 } from '../core'
import type { Camera, Viewport } from './camera'
import { canvasTransform, gridSpacing, visibleWorldRect } from './camera'
import { boxPoints, centroid, localPoints, worldAabb } from './geom'
import type { Sim } from './sim'
import type { Gesture, ToolSettings } from './tools'
import { regionFromDrag, shapeFromDrag } from './tools'

const TAU = Math.PI * 2

export interface DebugFlags {
  grid: boolean
  contacts: boolean
  aabb: boolean
  velocity: boolean
  sleep: boolean
  joints: boolean
}

export const defaultFlags = (): DebugFlags => ({
  grid: true, contacts: false, aabb: false, velocity: false, sleep: true, joints: true,
})

/** Everything a frame needs. Built fresh by the caller; the heavy state lives in `Renderer`. */
export interface Frame {
  sim: Sim
  cam: Camera
  vp: Viewport
  dpr: number
  flags: DebugFlags
  selected: string | null
  /** The in-progress gesture, for the create/field/joint preview. */
  gesture: Gesture | null
  settings: ToolSettings
  /** Cached from `serialize()`; see `app.ts` on why this is not read per frame. */
  fields: FieldDesc[]
  joints: SceneJoint[]
}

const C = {
  background: '#10131a',
  gridMinor: 'rgba(255,255,255,0.045)',
  gridMajor: 'rgba(255,255,255,0.10)',
  axisX: 'rgba(255,120,120,0.35)',
  axisY: 'rgba(120,220,140,0.35)',
  staticFill: '#2b3242',
  staticStroke: '#505d78',
  awakeFill: '#3d7fb8',
  awakeStroke: '#9ecbf0',
  asleepFill: '#2f4356',
  asleepStroke: '#5d7a92',
  sensorStroke: '#d8b24a',
  selected: '#ffd166',
  velocity: '#5ce1a6',
  contact: '#ff6b6b',
  /** A touching pair with no live constraint: a sleeping island. */
  contactDormant: 'rgba(255, 107, 107, 0.3)',
  aabb: 'rgba(130,200,255,0.45)',
  joint: '#c98bdb',
  field: 'rgba(120,230,210,0.55)',
  preview: '#ffd166',
  dragLine: '#ffd166',
} as const

export class Renderer {
  private staticIdx: number[] = []
  private awakeIdx: number[] = []
  private asleepIdx: number[] = []
  private sensorIdx: number[] = []
  /**
   * `bodies()` is read once and kept for the whole frame, because the §2 projection allocates a
   * `BodyState` per body per call and reading it twice would double that for nothing.
   */
  private frameBodies: BodyState[] = []

  draw(ctx: CanvasRenderingContext2D, f: Frame): void {
    const { cam, vp, dpr } = f

    // The one place the transform is established. `d` is negative — see the file comment.
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.fillStyle = C.background
    ctx.fillRect(0, 0, vp.width * dpr, vp.height * dpr)
    ctx.setTransform(...canvasTransform(cam, vp, dpr))
    ctx.lineJoin = 'round'
    ctx.lineCap = 'butt'

    // One CSS pixel, in metres. Every `lineWidth` below is a multiple of this, so stroke weights
    // stay constant on screen at any zoom.
    const px = 1 / cam.zoom

    if (f.flags.grid) this.drawGrid(ctx, cam, vp, px)
    this.drawAxes(ctx, cam, vp, px)

    this.frameBodies = f.sim.bodies()
    this.bucket(f.sim, this.frameBodies)

    if (f.flags.joints) {
      this.drawFields(ctx, f, px)
      this.drawJoints(ctx, f, px)
    }

    // Statics first, then sleepers, then awake bodies: the moving things end up on top, which is
    // also the order `pick` resolves ties in.
    this.drawBucket(ctx, f, this.staticIdx, C.staticFill, C.staticStroke, px * 1.25)
    if (f.flags.sleep) {
      this.drawBucket(ctx, f, this.asleepIdx, C.asleepFill, C.asleepStroke, px * 1.25)
    } else {
      this.drawBucket(ctx, f, this.asleepIdx, C.awakeFill, C.awakeStroke, px * 1.25)
    }
    this.drawBucket(ctx, f, this.awakeIdx, C.awakeFill, C.awakeStroke, px * 1.25)
    this.drawSensors(ctx, f, px)

    if (f.flags.aabb) this.drawAabbs(ctx, f, px)
    if (f.flags.velocity) this.drawVelocities(ctx, px)
    if (f.flags.contacts) this.drawContacts(ctx, f, px)

    this.drawSelection(ctx, f, px)
    this.drawDrag(ctx, f, px)
    this.drawPreview(ctx, f, px)

    // Leave the context in the identity transform: nothing else draws, but a stale world
    // transform is the kind of thing that only shows up once someone adds a two-line overlay.
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    this.frameBodies = []
  }

  // --- grid and axes -----------------------------------------------------------------------

  /**
   * Drawn from the visible rectangle, never by iterating the world: two `stroke()` calls and
   * `O(viewport / spacing)` lines regardless of body count. `gridSpacing` keeps the on-screen
   * pitch inside a fixed band, so the line count is bounded at every zoom.
   */
  private drawGrid(ctx: CanvasRenderingContext2D, cam: Camera, vp: Viewport, px: number): void {
    const r = visibleWorldRect(cam, vp)
    const step = gridSpacing(cam.zoom)
    const major = step * 5

    ctx.lineWidth = px
    for (const [spacing, colour] of [[step, C.gridMinor], [major, C.gridMajor]] as const) {
      ctx.strokeStyle = colour
      ctx.beginPath()
      const x0 = Math.ceil(r.minX / spacing) * spacing
      for (let x = x0; x <= r.maxX; x += spacing) {
        // Skip the lines the coarser pass will draw over, so a minor line is never stroked twice.
        if (spacing === step && Math.abs(x / major - Math.round(x / major)) < 1e-9) continue
        ctx.moveTo(x, r.minY)
        ctx.lineTo(x, r.maxY)
      }
      const y0 = Math.ceil(r.minY / spacing) * spacing
      for (let y = y0; y <= r.maxY; y += spacing) {
        if (spacing === step && Math.abs(y / major - Math.round(y / major)) < 1e-9) continue
        ctx.moveTo(r.minX, y)
        ctx.lineTo(r.maxX, y)
      }
      ctx.stroke()
    }
  }

  private drawAxes(ctx: CanvasRenderingContext2D, cam: Camera, vp: Viewport, px: number): void {
    const r = visibleWorldRect(cam, vp)
    ctx.lineWidth = px * 1.5
    ctx.strokeStyle = C.axisX
    ctx.beginPath()
    ctx.moveTo(r.minX, 0)
    ctx.lineTo(r.maxX, 0)
    ctx.stroke()
    ctx.strokeStyle = C.axisY
    ctx.beginPath()
    ctx.moveTo(0, r.minY)
    ctx.lineTo(0, r.maxY)
    ctx.stroke()
  }

  // --- bodies ------------------------------------------------------------------------------

  /** Buckets body indices by style once, so each style is one path and one fill. */
  private bucket(sim: Sim, bodies: BodyState[]): void {
    this.staticIdx.length = 0
    this.awakeIdx.length = 0
    this.asleepIdx.length = 0
    this.sensorIdx.length = 0
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i]
      if (sim.shapeOf(b.id) === undefined) continue
      // Sensors are drawn as a dashed outline over nothing, so they are their own bucket and
      // are kept out of the filled ones.
      if (sim.isSensor(b.id)) { this.sensorIdx.push(i); continue }
      if (!Number.isFinite(b.mass)) this.staticIdx.push(i)
      else if (b.asleep) this.asleepIdx.push(i)
      else this.awakeIdx.push(i)
    }
  }

  /** Appends one posed shape to the current path. No context state is touched. */
  private addShape(ctx: CanvasRenderingContext2D, shape: ShapeDesc, p: Vec2, angle: number): void {
    if (shape.kind === 'circle') {
      ctx.moveTo(p.x + shape.radius, p.y)
      ctx.arc(p.x, p.y, shape.radius, 0, TAU)
      // A radius spoke, so rotation is visible on a circle. A zero-area subpath, so it adds
      // nothing to the fill and shows up only in the stroke.
      const c = Math.cos(angle), s = Math.sin(angle)
      ctx.moveTo(p.x, p.y)
      ctx.lineTo(p.x + c * shape.radius, p.y + s * shape.radius)
      return
    }
    const pts = shape.kind === 'box' ? boxPoints(shape.width, shape.height) : shape.points
    const n = pts.length
    if (n < 3) return
    const c = Math.cos(angle), s = Math.sin(angle)
    ctx.moveTo(p.x + c * pts[0].x - s * pts[0].y, p.y + s * pts[0].x + c * pts[0].y)
    for (let k = 1; k < n; k++) {
      ctx.lineTo(p.x + c * pts[k].x - s * pts[k].y, p.y + s * pts[k].x + c * pts[k].y)
    }
    ctx.closePath()
  }

  private drawBucket(ctx: CanvasRenderingContext2D, f: Frame, idx: number[],
                     fill: string, stroke: string, lineWidth: number): void {
    if (idx.length === 0) return
    const bodies = this.frameBodies
    ctx.beginPath()
    for (const i of idx) {
      const b = bodies[i]
      const shape = f.sim.shapeOf(b.id)
      if (shape === undefined) continue
      this.addShape(ctx, shape, b.position, b.angle)
    }
    ctx.fillStyle = fill
    ctx.fill()
    ctx.lineWidth = lineWidth
    ctx.strokeStyle = stroke
    ctx.stroke()
  }

  /**
   * Sensors, drawn as a dashed outline with no fill. §2 sensors never exert or receive contact
   * impulses, so drawing them like solid bodies would be the single most misleading thing this
   * renderer could do.
   */
  private drawSensors(ctx: CanvasRenderingContext2D, f: Frame, px: number): void {
    if (this.sensorIdx.length === 0) return
    const bodies = this.frameBodies
    ctx.beginPath()
    for (const i of this.sensorIdx) {
      const b = bodies[i]
      const shape = f.sim.shapeOf(b.id)
      if (shape === undefined) continue
      this.addShape(ctx, shape, b.position, b.angle)
    }
    ctx.setLineDash([px * 6, px * 4])
    ctx.lineWidth = px * 1.5
    ctx.strokeStyle = C.sensorStroke
    ctx.stroke()
    ctx.setLineDash([])
  }

  // --- debug layers ------------------------------------------------------------------------

  private drawAabbs(ctx: CanvasRenderingContext2D, f: Frame, px: number): void {
    ctx.beginPath()
    for (const b of this.frameBodies) {
      const shape = f.sim.shapeOf(b.id)
      if (shape === undefined) continue
      const r = worldAabb(shape, b.position, b.angle)
      ctx.rect(r.minX, r.minY, r.maxX - r.minX, r.maxY - r.minY)
    }
    ctx.lineWidth = px
    ctx.strokeStyle = C.aabb
    ctx.stroke()
  }

  /**
   * Velocity vectors, one metre of arrow per metre per second, with a fixed-size head. The
   * threshold keeps a settled pile from being covered in sub-pixel stubs.
   */
  private drawVelocities(ctx: CanvasRenderingContext2D, px: number): void {
    const head = px * 5
    ctx.beginPath()
    for (const b of this.frameBodies) {
      const vx = b.velocity.x, vy = b.velocity.y
      const speed = Math.hypot(vx, vy)
      if (speed < 0.05) continue
      const ex = b.position.x + vx, ey = b.position.y + vy
      ctx.moveTo(b.position.x, b.position.y)
      ctx.lineTo(ex, ey)
      // Arrow head: two short segments back along the direction, rotated ±25°.
      const ux = vx / speed, uy = vy / speed
      const ca = Math.cos(2.7), sa = Math.sin(2.7)
      ctx.moveTo(ex, ey)
      ctx.lineTo(ex + head * (ux * ca - uy * sa), ey + head * (ux * sa + uy * ca))
      ctx.moveTo(ex, ey)
      ctx.lineTo(ex + head * (ux * ca + uy * sa), ey + head * (-ux * sa + uy * ca))
    }
    ctx.lineWidth = px * 1.5
    ctx.strokeStyle = C.velocity
    ctx.stroke()
  }

  /**
   * Contact points and their normals, in two passes with different meanings.
   *
   * **Bright** are live solver constraints from `WorldInternal.contacts()`. **Dim** are pairs in
   * the touching set with no constraint behind them, i.e. a sleeping island — the pipeline drops
   * a pair with no awake dynamic side, so a settled pile has zero constraints while still being
   * in contact. Hiding those makes correct engine behaviour look like a broken overlay.
   *
   * The bright markers are **prepare-time geometry**: `prepareContacts` writes the point at
   * pipeline step 8 and nothing afterwards updates it, because the position pass moves bodies and
   * not points. So a marker trails its body by exactly one sub-step of travel.
   *
   * That is not a fuzzy "up to one sub-step" — it is the identity `lag = speed * fixedTimeStep`,
   * reproduced here rather than taken on trust: a circle rolling at 6.00 m/s puts its marker
   * **10.00 cm** behind the point directly beneath its centre, against `6/60 = 10.00 cm`. The
   * same law gives the 6.7 cm at 4 m/s reported from the world gate.
   *
   * It is inherent, not a camera-transform bug, and closing it would cost a second narrowphase
   * per frame for a debug layer. The hint line states it, because an unexplained offset is
   * exactly the kind of thing someone spends an afternoon hunting in the wrong file.
   */
  private drawContacts(ctx: CanvasRenderingContext2D, f: Frame, px: number): void {
    const list = f.sim.contacts()
    if (list.length === 0) return
    const r = px * 2.5
    const nlen = px * 14

    for (const live of [false, true]) {
      let any = false
      ctx.beginPath()
      for (const c of list) {
        if (c.live !== live) continue
        any = true
        ctx.moveTo(c.point.x + r, c.point.y)
        ctx.arc(c.point.x, c.point.y, r, 0, TAU)
        ctx.moveTo(c.point.x, c.point.y)
        ctx.lineTo(c.point.x + c.normal.x * nlen, c.point.y + c.normal.y * nlen)
      }
      if (!any) continue
      ctx.fillStyle = live ? C.contact : C.contactDormant
      ctx.fill()
      ctx.lineWidth = px * 1.25
      ctx.strokeStyle = live ? C.contact : C.contactDormant
      ctx.stroke()
    }
  }

  // --- fields and joints -------------------------------------------------------------------

  /**
   * Field regions. §2 gives a field no id in its desc, so these come from the cached
   * `serialize()` output rather than from a per-frame read — see `app.ts`.
   */
  private drawFields(ctx: CanvasRenderingContext2D, f: Frame, px: number): void {
    if (f.fields.length === 0) return
    ctx.setLineDash([px * 8, px * 6])
    ctx.lineWidth = px * 1.25
    ctx.strokeStyle = C.field
    ctx.beginPath()
    const view = visibleWorldRect(f.cam, f.vp)
    for (const field of f.fields) {
      const region = field.region ?? { kind: 'all' as const }
      if (region.kind === 'circle') {
        ctx.moveTo(region.center.x + region.radius, region.center.y)
        ctx.arc(region.center.x, region.center.y, region.radius, 0, TAU)
      } else if (region.kind === 'aabb') {
        ctx.rect(region.min.x, region.min.y, region.max.x - region.min.x, region.max.y - region.min.y)
      } else {
        // An unbounded region: mark it at the edge of the view rather than drawing nothing.
        ctx.rect(view.minX + px * 4, view.minY + px * 4,
                 view.maxX - view.minX - px * 8, view.maxY - view.minY - px * 8)
      }
      if (field.kind === 'radial') {
        const c = field.center
        ctx.moveTo(c.x - px * 6, c.y)
        ctx.lineTo(c.x + px * 6, c.y)
        ctx.moveTo(c.x, c.y - px * 6)
        ctx.lineTo(c.x, c.y + px * 6)
      } else if (field.kind === 'uniform') {
        const c = regionCentre(region, view)
        const l = Math.hypot(field.force.x, field.force.y)
        if (l > 1e-9) {
          const s = (px * 30) / l
          ctx.moveTo(c.x, c.y)
          ctx.lineTo(c.x + field.force.x * s, c.y + field.force.y * s)
        }
      }
    }
    ctx.stroke()
    ctx.setLineDash([])
  }

  /**
   * Joints, from their stored **local** anchors re-posed against the current transforms — not
   * from the world anchors `serialize()` emitted, which were correct only at the instant of the
   * save. `localA`/`localB` are relative to the body's *centroid* (`src/core/joints/store.ts`),
   * and `BodyState.position` is the body *origin*, so the shape's own centroid is added back in.
   * The two differ only for a polygon whose point list is off-centre, which is exactly the case
   * that would otherwise draw a joint attached to thin air.
   */
  private drawJoints(ctx: CanvasRenderingContext2D, f: Frame, px: number): void {
    if (f.joints.length === 0) return
    ctx.lineWidth = px * 1.75
    ctx.strokeStyle = C.joint
    ctx.beginPath()
    for (const j of f.joints) {
      const a = this.anchorWorld(f, j.a, j.localA)
      if (a === null) continue
      const b = j.b === null || j.b === undefined
        ? (j.localB ?? null)
        : this.anchorWorld(f, j.b, j.localB)
      if (b === null) continue
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(b.x, b.y)
      const r = px * 3
      ctx.moveTo(a.x + r, a.y)
      ctx.arc(a.x, a.y, r, 0, TAU)
      ctx.moveTo(b.x + r, b.y)
      ctx.arc(b.x, b.y, r, 0, TAU)
    }
    ctx.stroke()
  }

  private anchorWorld(f: Frame, id: string | null | undefined, local: Vec2 | undefined): Vec2 | null {
    if (typeof id !== 'string') return null
    const b = f.sim.world.getBody(id)
    if (b === undefined) return null
    if (local === undefined) return b.position
    const shape = f.sim.shapeOf(id)
    const pts = shape === undefined ? null : localPoints(shape)
    const lc = pts === null ? { x: 0, y: 0 } : centroid(pts)
    const lx = local.x + lc.x, ly = local.y + lc.y
    const c = Math.cos(b.angle), s = Math.sin(b.angle)
    return { x: b.position.x + c * lx - s * ly, y: b.position.y + s * lx + c * ly }
  }

  // --- selection, drag, preview ------------------------------------------------------------

  private drawSelection(ctx: CanvasRenderingContext2D, f: Frame, px: number): void {
    if (f.selected === null) return
    const b = f.sim.world.getBody(f.selected)
    const shape = b === undefined ? undefined : f.sim.shapeOf(f.selected)
    if (b === undefined || shape === undefined) return
    ctx.beginPath()
    this.addShape(ctx, shape, b.position, b.angle)
    ctx.lineWidth = px * 2.5
    ctx.strokeStyle = C.selected
    ctx.stroke()
    // Centre-of-mass cross, which is where an impulse or a joint anchor actually acts.
    ctx.beginPath()
    ctx.moveTo(b.position.x - px * 7, b.position.y)
    ctx.lineTo(b.position.x + px * 7, b.position.y)
    ctx.moveTo(b.position.x, b.position.y - px * 7)
    ctx.lineTo(b.position.x, b.position.y + px * 7)
    ctx.lineWidth = px
    ctx.stroke()
  }

  /** The drag spring: grab point to cursor, so it is visible that a constraint is doing the work. */
  private drawDrag(ctx: CanvasRenderingContext2D, f: Frame, px: number): void {
    const d = f.sim.dragging
    if (d === null) return
    ctx.setLineDash([px * 4, px * 4])
    ctx.lineWidth = px * 1.5
    ctx.strokeStyle = C.dragLine
    ctx.beginPath()
    ctx.moveTo(d.anchor.x, d.anchor.y)
    ctx.lineTo(d.target.x, d.target.y)
    ctx.moveTo(d.anchor.x + px * 4, d.anchor.y)
    ctx.arc(d.anchor.x, d.anchor.y, px * 4, 0, TAU)
    ctx.stroke()
    ctx.setLineDash([])
  }

  /** The shape a create drag would commit, or the region a field drag would cover. */
  private drawPreview(ctx: CanvasRenderingContext2D, f: Frame, px: number): void {
    const g = f.gesture
    if (g === null) return

    if (g.tool === 'circle' || g.tool === 'box' || g.tool === 'polygon') {
      const made = shapeFromDrag(g.tool, f.settings, g.start, g.current)
      if (made === null) return
      ctx.beginPath()
      this.addShape(ctx, made.shape, made.position, 0)
      ctx.lineWidth = px * 1.75
      ctx.strokeStyle = C.preview
      ctx.stroke()
      return
    }

    if (g.tool === 'field') {
      const region = regionFromDrag(f.settings, g.start, g.current)
      if (region === null) return
      ctx.setLineDash([px * 8, px * 6])
      ctx.beginPath()
      if (region.kind === 'circle') {
        ctx.moveTo(region.center.x + region.radius, region.center.y)
        ctx.arc(region.center.x, region.center.y, region.radius, 0, TAU)
      } else if (region.kind === 'aabb') {
        ctx.rect(region.min.x, region.min.y,
                 region.max.x - region.min.x, region.max.y - region.min.y)
      }
      ctx.lineWidth = px * 1.5
      ctx.strokeStyle = C.preview
      ctx.stroke()
      ctx.setLineDash([])
      return
    }

    if (g.tool === 'joint') {
      ctx.setLineDash([px * 5, px * 5])
      ctx.beginPath()
      ctx.moveTo(g.start.x, g.start.y)
      ctx.lineTo(g.current.x, g.current.y)
      ctx.lineWidth = px * 1.75
      ctx.strokeStyle = C.preview
      ctx.stroke()
      ctx.setLineDash([])
    }
  }
}

const regionCentre = (region: { kind: string } & Record<string, unknown>,
                      view: { minX: number; minY: number; maxX: number; maxY: number }): Vec2 => {
  if (region.kind === 'circle') return region.center as Vec2
  if (region.kind === 'aabb') {
    const min = region.min as Vec2, max = region.max as Vec2
    return { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2 }
  }
  return { x: (view.minX + view.maxX) / 2, y: (view.minY + view.maxY) / 2 }
}
