/**
 * The field store. Plain arrays rather than struct-of-arrays: a world has a handful of fields,
 * not hundreds, and `serialize()` must re-emit each `FieldDesc` verbatim — which is far easier
 * from the desc itself than from a decomposition of it.
 *
 * Index order is insertion order and removal is an order-preserving splice, for the same reason
 * as the body and joint stores (ADR-009, ADR-004): it is the field application order, and float
 * addition is not associative, so reordering fields changes results.
 */
import type { FieldDesc, Region, Vec2 } from '../types'

export interface FieldStore {
  count: number
  id: string[]                  // §2 handle id
  desc: FieldDesc[]             // the desc as supplied; serialize re-emits it verbatim
}

export function createFieldStore(): FieldStore {
  return { count: 0, id: [], desc: [] }
}

const cloneVec2 = (v: Vec2): Vec2 => ({ x: v.x, y: v.y })

function cloneRegion(r: Region): Region {
  switch (r.kind) {
    case 'aabb': return { kind: 'aabb', min: cloneVec2(r.min), max: cloneVec2(r.max) }
    case 'circle': return { kind: 'circle', center: cloneVec2(r.center), radius: r.radius }
    default: return { kind: 'all' }
  }
}

/**
 * Copied field by field rather than through `JSON.parse(JSON.stringify(...))`: the structured
 * copy is what `fields.md` asks for, and it also drops any extra properties a scene file may
 * carry, so the stored desc is exactly a `FieldDesc`.
 */
function cloneFieldDesc(d: FieldDesc): FieldDesc {
  switch (d.kind) {
    case 'uniform': {
      const out: Extract<FieldDesc, { kind: 'uniform' }> = { kind: 'uniform', force: cloneVec2(d.force) }
      if (d.region !== undefined) out.region = cloneRegion(d.region)
      return out
    }
    case 'radial': {
      const out: Extract<FieldDesc, { kind: 'radial' }> =
        { kind: 'radial', center: cloneVec2(d.center), strength: d.strength }
      if (d.falloff !== undefined) out.falloff = d.falloff
      if (d.region !== undefined) out.region = cloneRegion(d.region)
      return out
    }
    case 'drag': {
      const out: Extract<FieldDesc, { kind: 'drag' }> = { kind: 'drag', linear: d.linear }
      if (d.angular !== undefined) out.angular = d.angular
      if (d.region !== undefined) out.region = cloneRegion(d.region)
      return out
    }
    default:
      throw new RangeError(`pushField: unknown field kind ${String((d as { kind: string }).kind)}`)
  }
}

/**
 * Appends a field and returns its index. The desc is deep-copied, so a caller mutating the
 * object it passed in afterwards cannot change the simulation.
 */
export function pushField(fs: FieldStore, desc: FieldDesc, id: string): number {
  const copy = cloneFieldDesc(desc)   // before any mutation, so a bad desc leaves the store clean
  const k = fs.count
  fs.id[k] = id
  fs.desc[k] = copy
  fs.count = k + 1
  return k
}

/** Order-preserving removal: the tail shifts down by one. */
export function removeFieldAt(fs: FieldStore, k: number): void {
  const n = fs.count
  if (!Number.isInteger(k) || k < 0 || k >= n) {
    throw new RangeError(`removeFieldAt: index ${k} out of range (count ${n})`)
  }
  fs.id.splice(k, 1)
  fs.desc.splice(k, 1)
  fs.count = n - 1
}
