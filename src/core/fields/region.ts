/**
 * Region membership for a field.
 *
 * Membership is tested at a single point — the body's **centre of mass** (`fields.md`) — and
 * never by shape overlap, so a body is either fully in or fully out of a field. That is the
 * cheap and predictable choice, and it is deliberate: partial-overlap weighting would make
 * every scene's numbers depend on body size, and `06-attractor`'s radii are derived from the
 * point test. Do not "improve" this into an overlap test.
 *
 * Boundaries are **inclusive** on every kind, so a body exactly on an AABB edge or exactly on a
 * circle's rim is inside.
 */
import type { Region } from '../types'

export function regionContains(region: Region | undefined, x: number, y: number): boolean {
  // An omitted region means the whole world, as does `{kind:'all'}` (`fields.md`).
  if (region === undefined) return true
  switch (region.kind) {
    case 'all':
      return true
    case 'aabb':
      return x >= region.min.x && x <= region.max.x && y >= region.min.y && y <= region.max.y
    case 'circle': {
      const r = region.radius
      // `r >= 0` rejects a negative or NaN radius; without it `d2 <= r*r` would report a
      // negative-radius circle as a positive one.
      if (!(r >= 0)) return false
      const dx = x - region.center.x
      const dy = y - region.center.y
      return dx * dx + dy * dy <= r * r
    }
    default:
      // An unrecognised kind cannot be evaluated, so it is treated as no restriction at all —
      // the same answer as `undefined`. Chosen over `false` because a scene with a typo in a
      // region kind then still has its field, which is the louder and more diagnosable failure.
      return true
  }
}
