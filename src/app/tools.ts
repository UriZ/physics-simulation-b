/**
 * The tool state machine and the drag → descriptor builders.
 *
 * Pure and DOM-free: every function takes world-space points and plain settings and returns a §2
 * descriptor or `null`. That is what lets `test/app/tools.test.ts` drive the whole state machine
 * — press, move, release, cancel — without a canvas, and it keeps the pointer plumbing in
 * `app.ts` down to "convert the event to world space and call this".
 *
 * A drag shorter than the minimum produces `null` rather than a tiny body, because the core
 * rejects a degenerate shape with a `RangeError` caught into `diagnostics()` and the user would
 * see a click that silently did nothing. The UI refuses first and says why.
 */
import type { BodyDesc, FieldDesc, JointDesc, Region, ShapeDesc, Vec2 } from '../core'
import { regularPolygon } from './geom'
import type { Preset } from './materials'
import { materialFields } from './materials'

export type ToolId = 'select' | 'circle' | 'box' | 'polygon' | 'field' | 'joint'

export const CREATE_TOOLS: ToolId[] = ['circle', 'box', 'polygon']

/** Smallest body a drag may create, in metres. Well above anything `makeShape` rejects. */
export const MIN_RADIUS = 0.05
export const MIN_EXTENT = 0.05
/** Smallest field region, and the shortest drag that counts as a drag rather than a click. */
export const MIN_REGION = 0.1
export const CLICK_SLOP_PX = 4

export type FieldKind = FieldDesc['kind']
export type RegionKind = Region['kind']

export interface ToolSettings {
  material: string
  polygonSides: number
  /** Create bodies with the static flag set — how the ground and ramps get built. */
  createStatic: boolean
  createSensor: boolean
  tags: string
  fieldKind: FieldKind
  fieldRegion: RegionKind
  /** `uniform` force, `radial` strength, `drag` linear coefficient — one number per kind. */
  fieldStrength: number
  fieldFalloff: 'none' | 'linear' | 'inverseSquare'
  jointKind: JointDesc['kind']
  /** Hz; 0 means a rigid distance joint, as §2 specifies. */
  jointStiffness: number
  jointDamping: number
  jointMotorSpeed: number
  jointMaxMotorTorque: number
}

export const defaultSettings = (): ToolSettings => ({
  material: 'wood',
  polygonSides: 5,
  createStatic: false,
  createSensor: false,
  tags: '',
  fieldKind: 'radial',
  fieldRegion: 'circle',
  fieldStrength: 20,
  fieldFalloff: 'inverseSquare',
  jointKind: 'distance',
  jointStiffness: 0,
  jointDamping: 0.5,
  jointMotorSpeed: 0,
  jointMaxMotorTorque: 0,
})

/** A drag in progress. `pick` is the body under the press, for the joint tool and for select. */
export interface Gesture {
  tool: ToolId
  start: Vec2
  current: Vec2
  pick: string | null
  /** Screen-space distance travelled, so a click can be told from a drag at any zoom. */
  travelPx: number
}

/**
 * The outcome of releasing a gesture. `'none'` covers both "nothing to do" and "the drag was too
 * small", with `reason` carrying the message for the status line.
 */
export type Commit =
  | { kind: 'body'; desc: BodyDesc }
  | { kind: 'field'; desc: FieldDesc }
  | { kind: 'joint'; desc: JointDesc }
  | { kind: 'none'; reason: string | null }

const none = (reason: string | null = null): Commit => ({ kind: 'none', reason })

/** Parses the inspector/tool tag field: comma or space separated, duplicates dropped. */
export function parseTags(text: string): string[] {
  const seen = new Set<string>()
  for (const t of text.split(/[,\s]+/)) if (t !== '') seen.add(t)
  return [...seen]
}

/** The shape a create drag currently describes, for both the preview and the commit. */
export function shapeFromDrag(tool: ToolId, settings: ToolSettings, start: Vec2, end: Vec2):
  { shape: ShapeDesc; position: Vec2 } | null {
  const dx = end.x - start.x, dy = end.y - start.y

  if (tool === 'circle') {
    // Centre at the press, radius out to the cursor: the standard centre-out circle gesture.
    const radius = Math.hypot(dx, dy)
    if (radius < MIN_RADIUS) return null
    return { shape: { kind: 'circle', radius }, position: { x: start.x, y: start.y } }
  }

  if (tool === 'box') {
    // A corner-to-corner rectangle. §2's box `position` is its centre.
    const width = Math.abs(dx), height = Math.abs(dy)
    if (width < MIN_EXTENT || height < MIN_EXTENT) return null
    return {
      shape: { kind: 'box', width, height },
      position: { x: start.x + dx / 2, y: start.y + dy / 2 },
    }
  }

  if (tool === 'polygon') {
    // A regular n-gon: the drag gives the circumradius, and the first vertex points at the
    // cursor so the user can see the orientation they are choosing. Always convex and always
    // counter-clockwise, which is what §2 requires and what a free-hand point list would not be.
    const radius = Math.hypot(dx, dy)
    if (radius < MIN_RADIUS) return null
    const phase = Math.atan2(dy, dx)
    return {
      shape: { kind: 'polygon', points: regularPolygon(settings.polygonSides, radius, phase) },
      position: { x: start.x, y: start.y },
    }
  }

  return null
}

/** The body a create gesture commits to. `materialFields` decides name-vs-numbers. */
export function bodyFromDrag(g: Gesture, settings: ToolSettings, preset: Preset): Commit {
  const made = shapeFromDrag(g.tool, settings, g.start, g.current)
  if (made === null) {
    return none(g.travelPx <= CLICK_SLOP_PX
      ? `drag to size the ${g.tool} (click only sets the centre)`
      : `too small — minimum ${MIN_RADIUS} m`)
  }
  const desc: BodyDesc = {
    shape: made.shape,
    position: made.position,
    ...materialFields(preset),
  }
  if (settings.createStatic) desc.static = true
  if (settings.createSensor) desc.sensor = true
  const tags = parseTags(settings.tags)
  if (tags.length > 0) desc.tags = tags
  return { kind: 'body', desc }
}

/** The region a field gesture describes: a circle from the press, or the dragged rectangle. */
export function regionFromDrag(settings: ToolSettings, start: Vec2, end: Vec2): Region | null {
  if (settings.fieldRegion === 'all') return { kind: 'all' }
  const dx = end.x - start.x, dy = end.y - start.y
  if (settings.fieldRegion === 'circle') {
    const radius = Math.hypot(dx, dy)
    if (radius < MIN_REGION) return null
    return { kind: 'circle', center: { x: start.x, y: start.y }, radius }
  }
  if (Math.abs(dx) < MIN_REGION || Math.abs(dy) < MIN_REGION) return null
  return {
    kind: 'aabb',
    min: { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y) },
    max: { x: Math.max(start.x, end.x), y: Math.max(start.y, end.y) },
  }
}

export function fieldFromDrag(g: Gesture, settings: ToolSettings): Commit {
  const region = regionFromDrag(settings, g.start, g.current)
  if (region === null) return none(`drag to size the field region (minimum ${MIN_REGION} m)`)

  const strength = settings.fieldStrength
  if (!Number.isFinite(strength)) return none('field strength must be a number')

  if (settings.fieldKind === 'uniform') {
    // The drag direction is the force direction, its length the magnitude in the strength box —
    // so a uniform field is aimed by dragging, like everything else here.
    const dx = g.current.x - g.start.x, dy = g.current.y - g.start.y
    const l = Math.hypot(dx, dy)
    const unit = l > 1e-9 ? { x: dx / l, y: dy / l } : { x: 0, y: -1 }
    return {
      kind: 'field',
      desc: { kind: 'uniform', force: { x: unit.x * strength, y: unit.y * strength }, region },
    }
  }
  if (settings.fieldKind === 'radial') {
    const center = region.kind === 'circle' ? region.center : centreOf(region, g.start)
    return {
      kind: 'field',
      desc: { kind: 'radial', center, strength, falloff: settings.fieldFalloff, region },
    }
  }
  return { kind: 'field', desc: { kind: 'drag', linear: Math.max(0, strength), region } }
}

/**
 * The joint a two-point gesture commits to. `g.pick` is the body under the press and `bPick` the
 * body under the release; a release over empty space means the world end (`b: null`).
 *
 * §2 anchors are world coordinates as of creation, so the press and release points are passed
 * through untouched — which also means a `distance` joint's rest length comes out as the actual
 * gap the user dragged, and a revolute hinges exactly where they released.
 */
export function jointFromDrag(g: Gesture, settings: ToolSettings, bPick: string | null): Commit {
  if (g.pick === null) return none('start a joint on a body')
  if (bPick === g.pick) return none('a joint needs two different ends')

  if (settings.jointKind === 'revolute') {
    const desc: JointDesc = {
      kind: 'revolute',
      a: g.pick,
      b: bPick,
      anchor: { x: g.current.x, y: g.current.y },
      // Always both fields: a `motorSpeed` with no `maxMotorTorque` is a motor that does
      // nothing, which reads as "motors are broken" (`factory/state/TRAPS.md`, T005).
      motorSpeed: settings.jointMotorSpeed,
      maxMotorTorque: Math.max(0, settings.jointMaxMotorTorque),
    }
    return { kind: 'joint', desc }
  }

  const desc: JointDesc = {
    kind: 'distance',
    a: g.pick,
    b: bPick,
    anchorA: { x: g.start.x, y: g.start.y },
    anchorB: { x: g.current.x, y: g.current.y },
  }
  // §2: an omitted `stiffness` *is* rigidity, and it is a different code path in the solver
  // rather than a soft joint with a large constant. So 0 Hz must not be emitted as `stiffness: 0`.
  if (settings.jointStiffness > 0) {
    desc.stiffness = settings.jointStiffness
    desc.damping = Math.max(0, settings.jointDamping)
  }
  return { kind: 'joint', desc }
}

/** Dispatches a released gesture to the right builder. */
export function commitGesture(g: Gesture, settings: ToolSettings, preset: Preset,
                              bPick: string | null): Commit {
  switch (g.tool) {
    case 'circle':
    case 'box':
    case 'polygon':
      return bodyFromDrag(g, settings, preset)
    case 'field':
      return fieldFromDrag(g, settings)
    case 'joint':
      return jointFromDrag(g, settings, bPick)
    default:
      return none()
  }
}

const centreOf = (region: Region, fallback: Vec2): Vec2 => {
  if (region.kind === 'circle') return region.center
  if (region.kind === 'aabb') {
    return { x: (region.min.x + region.max.x) / 2, y: (region.min.y + region.max.y) / 2 }
  }
  return { x: fallback.x, y: fallback.y }
}
