/**
 * The untrusted-input boundary (D002, §7.3).
 *
 * Everything that can reach the world from a scene file or from a UI edit passes through here
 * first, and the contract for this file is narrow and absolute: **never throw, never log, never
 * store an unusable number.** A rejection or a substitution is reported to the caller's
 * `report` sink, which the world funnels into `diagnostics()`.
 *
 * Why this exists at all, rather than trusting the stores: `pushBody` validates the *shape* desc
 * exhaustively and the *pose* not at all, so `{ position: { x: NaN }, angle: NaN }` used to
 * produce a body whose `cx` is `NaN`, which serialises to JSON `null` and reloads as a different
 * scene (D002). `regionContains` reads `region.min.x` with no guard, so a field with
 * `{ kind: 'aabb' }` and no `min` would throw from inside `step()`. `pushField` throws on an
 * unknown field kind. Each of those is correct in its own module — scene validation is this
 * module's job, and doing it twice is how two validators drift apart.
 *
 * The division between **reject** and **sanitise**: a field with no meaningful default is a
 * rejection (a body has to be *somewhere*, so a non-finite `position` kills the entry), and a
 * field §2 gives a default for is substituted (`angle`, `velocity`, `angularVelocity`). The
 * material numbers are deliberately *not* checked here — `resolveMaterial` already falls through
 * an out-of-range candidate per field, which is a better behaviour than rejecting the body.
 *
 * Descs are copied rather than passed through, so the stores never alias an object the caller
 * can keep mutating (`serialize()` must re-emit what was *added*, §3).
 */
import type {
  BodyDesc, JointDesc, Material, MaterialTable, Region, RuleDesc, ShapeDesc, Vec2,
} from '../types'
import type { SceneField, SceneJoint } from './scene-types'

export type Report = (message: string) => void

/** `SceneJoint`'s extension half, split out so each joint kind can be named on its own. */
type JointExtras = { id?: string; localA?: Vec2; localB?: Vec2; refAngle?: number }
type DistanceJoint = Extract<JointDesc, { kind: 'distance' }> & JointExtras
type RevoluteJoint = Extract<JointDesc, { kind: 'revolute' }> & JointExtras

const isObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v)

const isFinite_ = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** A finite `Vec2`, copied, or `null`. */
function vec2(v: unknown): Vec2 | null {
  if (!isObject(v)) return null
  const x = v.x, y = v.y
  if (!isFinite_(x) || !isFinite_(y)) return null
  return { x, y }
}

/** A finite number, or the fallback. */
const num = (v: unknown, fallback: number): number => (isFinite_(v) ? v : fallback)

/**
 * A copied `ShapeDesc`, or `null`. Only the parts that would throw a `TypeError` downstream are
 * checked: the deep geometry (convexity, winding, degenerate edges, area overflow) belongs to
 * `makeShape`, which throws a `RangeError` the world catches.
 */
function shapeDesc(v: unknown): ShapeDesc | null {
  if (!isObject(v)) return null
  switch (v.kind) {
    case 'circle':
      return isFinite_(v.radius) ? { kind: 'circle', radius: v.radius } : null
    case 'box':
      return isFinite_(v.width) && isFinite_(v.height)
        ? { kind: 'box', width: v.width, height: v.height }
        : null
    case 'polygon': {
      if (!Array.isArray(v.points)) return null
      const points: Vec2[] = []
      for (const p of v.points) {
        const q = vec2(p)
        if (q === null) return null
        points.push(q)
      }
      return { kind: 'polygon', points }
    }
    default:
      return null
  }
}

/**
 * A copied `Region`, or `null` for both "absent" and "unusable". A malformed region is dropped
 * rather than taking its field with it, which matches `regionContains`'s own choice to treat an
 * unrecognised kind as no restriction: the field then still exists, which is the more
 * diagnosable failure.
 */
function region(v: unknown, report: Report): Region | null {
  if (v === undefined) return null
  if (!isObject(v)) {
    report('field region is not an object; the field applies everywhere')
    return null
  }
  if (v.kind === 'all') return { kind: 'all' }
  if (v.kind === 'aabb') {
    const min = vec2(v.min), max = vec2(v.max)
    if (min === null || max === null) {
      report('field region "aabb" has a non-finite min/max; the field applies everywhere')
      return null
    }
    return { kind: 'aabb', min, max }
  }
  if (v.kind === 'circle') {
    const center = vec2(v.center)
    if (center === null || !isFinite_(v.radius)) {
      report('field region "circle" has a non-finite center/radius; the field applies everywhere')
      return null
    }
    return { kind: 'circle', center, radius: v.radius }
  }
  report(`field region kind "${String(v.kind)}" is not one of all/aabb/circle; the field applies everywhere`)
  return null
}

/**
 * A copied, pose-validated `BodyDesc`, or `null`.
 *
 * `id` survives only as a string; the world owns uniqueness (ADR-008). `tags` keeps its string
 * entries and drops anything else, so a rule's tag match cannot be defeated by a number in the
 * list.
 */
export function bodyDesc(v: unknown, report: Report): BodyDesc | null {
  if (!isObject(v)) {
    report('body entry is not an object; skipped')
    return null
  }
  const shape = shapeDesc(v.shape)
  if (shape === null) {
    report(`body ${describe(v.id)} has an unusable shape; skipped`)
    return null
  }
  const position = vec2(v.position)
  if (position === null) {
    // The one genuinely fatal pose defect: §2 makes `position` mandatory and there is no default
    // that is not a lie about where the author meant the body to be (D002).
    report(`body ${describe(v.id)} has a non-finite position; skipped`)
    return null
  }

  const out: BodyDesc = { shape, position }
  if (typeof v.id === 'string') out.id = v.id
  if (v.angle !== undefined) {
    if (!isFinite_(v.angle)) report(`body ${describe(v.id)} has a non-finite angle; using 0`)
    out.angle = num(v.angle, 0)
  }
  if (v.velocity !== undefined) {
    const velocity = vec2(v.velocity)
    if (velocity === null) report(`body ${describe(v.id)} has a non-finite velocity; using zero`)
    out.velocity = velocity ?? { x: 0, y: 0 }
  }
  if (v.angularVelocity !== undefined) {
    if (!isFinite_(v.angularVelocity)) {
      report(`body ${describe(v.id)} has a non-finite angularVelocity; using 0`)
    }
    out.angularVelocity = num(v.angularVelocity, 0)
  }
  if (v.static !== undefined) out.static = v.static === true
  if (v.sensor !== undefined) out.sensor = v.sensor === true
  if (typeof v.material === 'string') out.material = v.material
  // The three material overrides are passed through verbatim, non-finite included:
  // `resolveMaterial` is specified to fall through an invalid candidate per field and report it.
  if (v.density !== undefined && typeof v.density === 'number') out.density = v.density
  if (v.restitution !== undefined && typeof v.restitution === 'number') out.restitution = v.restitution
  if (v.friction !== undefined && typeof v.friction === 'number') out.friction = v.friction
  if (Array.isArray(v.tags)) out.tags = v.tags.filter((t): t is string => typeof t === 'string')
  return out
}

/**
 * A copied `FieldDesc`, or `null`. Non-finite scalars make the field inert, so they are fatal.
 *
 * The handle id is the one extension carried through, exactly as `jointDesc` carries it: §2 gives
 * `FieldDesc` no `id`, so without this a serialized field cannot be named on reload. It is
 * optional on input — the hand-authored benchmark scenes have none — and a non-string is simply
 * absent rather than reported, since `allocId` then generates one and the result is still a
 * working field.
 */
export function fieldDesc(v: unknown, report: Report): SceneField | null {
  if (!isObject(v)) {
    report('field entry is not an object; skipped')
    return null
  }
  const reg = region(v.region, report)
  const id = typeof v.id === 'string' ? v.id : undefined
  switch (v.kind) {
    case 'uniform': {
      const force = vec2(v.force)
      if (force === null) {
        report('uniform field has a non-finite force; skipped')
        return null
      }
      const out: SceneField = { kind: 'uniform', force }
      if (id !== undefined) out.id = id
      if (reg !== null) out.region = reg
      return out
    }
    case 'radial': {
      const center = vec2(v.center)
      if (center === null || !isFinite_(v.strength)) {
        report('radial field has a non-finite center or strength; skipped')
        return null
      }
      const out: SceneField = { kind: 'radial', center, strength: v.strength }
      if (v.falloff === 'none' || v.falloff === 'linear' || v.falloff === 'inverseSquare') {
        out.falloff = v.falloff
      } else if (v.falloff !== undefined) {
        report(`radial field falloff "${String(v.falloff)}" is unknown; using "none"`)
      }
      if (id !== undefined) out.id = id
      if (reg !== null) out.region = reg
      return out
    }
    case 'drag': {
      if (!isFinite_(v.linear)) {
        report('drag field has a non-finite linear rate; skipped')
        return null
      }
      const out: SceneField = { kind: 'drag', linear: v.linear }
      if (v.angular !== undefined) out.angular = num(v.angular, 0)
      if (id !== undefined) out.id = id
      if (reg !== null) out.region = reg
      return out
    }
    default:
      report(`field kind "${String(v.kind)}" is not one of uniform/radial/drag; skipped`)
      return null
  }
}

/**
 * A copied `SceneJoint`, or `null`. The §2 anchors are creation-time instructions, so a
 * non-finite one is replaced by the body's own origin (which is what `pushJoint` does for an
 * omitted anchor) rather than taking the joint with it.
 */
export function jointDesc(v: unknown, report: Report): SceneJoint | null {
  if (!isObject(v)) {
    report('joint entry is not an object; skipped')
    return null
  }
  if (typeof v.a !== 'string') {
    report('joint has no body id in "a"; skipped')
    return null
  }
  const b = typeof v.b === 'string' ? v.b : null
  const common: { a: string; b: string | null } & JointExtras = { a: v.a, b }
  if (typeof v.id === 'string') common.id = v.id
  // The exactness extensions, preferred over the recomputed world anchors when all of them are
  // present and finite (ADR-011). A partial set is dropped: half the stored anchor pair is worse
  // than none, because the other half would then come from the lossy world-anchor path.
  const localA = vec2(v.localA), localB = vec2(v.localB)
  if (localA !== null && localB !== null) {
    common.localA = localA
    common.localB = localB
  }
  if (isFinite_(v.refAngle)) common.refAngle = v.refAngle

  if (v.kind === 'revolute') {
    const anchor = vec2(v.anchor)
    if (anchor === null && v.anchor !== undefined) {
      report(`joint ${describe(v.id)} has a non-finite anchor; using body "${v.a}"'s origin`)
    }
    // §2 types `anchor` as required, but `pushJoint` falls back to A's current origin when it is
    // absent — which is the only sane place to put a hinge whose anchor did not survive
    // validation. Omitting the key is how that fallback is reached, hence the assertion.
    const out = { kind: 'revolute', ...common } as RevoluteJoint
    if (anchor !== null) out.anchor = anchor
    if (isFinite_(v.motorSpeed)) out.motorSpeed = v.motorSpeed
    if (isFinite_(v.maxMotorTorque)) out.maxMotorTorque = v.maxMotorTorque
    if (Array.isArray(v.limits) && isFinite_(v.limits[0]) && isFinite_(v.limits[1])) {
      out.limits = [v.limits[0], v.limits[1]]
    }
    return out
  }
  if (v.kind === 'distance') {
    const out: DistanceJoint = { kind: 'distance', ...common }
    const anchorA = vec2(v.anchorA), anchorB = vec2(v.anchorB)
    if (anchorA !== null) out.anchorA = anchorA
    if (anchorB !== null) out.anchorB = anchorB
    if (isFinite_(v.length)) out.length = v.length
    if (isFinite_(v.stiffness)) out.stiffness = v.stiffness
    if (isFinite_(v.damping)) out.damping = v.damping
    return out
  }
  report(`joint kind "${String(v.kind)}" is not one of distance/revolute; skipped`)
  return null
}

/**
 * A `RuleDesc` is an authored tree that `serialize()` must re-emit verbatim, and the evaluator is
 * already written to ignore what it cannot read (`rules.md` puts rule validation in the UI). So
 * the only check here is that the entry is an object with a `then` array, which is what makes it
 * a rule at all; `pushRule` deep-copies it.
 */
export function ruleDesc(v: unknown, report: Report): RuleDesc | null {
  if (!isObject(v)) {
    report('rule entry is not an object; skipped')
    return null
  }
  if (!Array.isArray(v.then)) {
    report(`rule ${describe(v.id)} has no "then" array; skipped`)
    return null
  }
  return v as unknown as RuleDesc
}

/** A copied material table, dropping entries that are not objects. */
export function materialTable(v: unknown, report: Report): MaterialTable | undefined {
  if (v === undefined) return undefined
  if (!isObject(v)) {
    report('scene materials is not an object; ignored')
    return undefined
  }
  const out: MaterialTable = {}
  // Construction-time iteration of an authored table, never inside `step()` (ADR-004).
  for (const key of Object.keys(v)) {
    const entry = v[key]
    if (!isObject(entry)) {
      report(`material "${key}" is not an object; ignored`)
      continue
    }
    const m: Material = {}
    if (typeof entry.density === 'number') m.density = entry.density
    if (typeof entry.restitution === 'number') m.restitution = entry.restitution
    if (typeof entry.friction === 'number') m.friction = entry.friction
    out[key] = m
  }
  return out
}

/** How a body, joint or rule is named in a diagnostic before it has an id. */
function describe(id: unknown): string {
  return typeof id === 'string' ? `"${id}"` : '(unnamed)'
}
