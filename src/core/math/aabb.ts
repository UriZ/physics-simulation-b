/** Axis-aligned bounding boxes. Touching counts as overlap, so a shared edge is a pair. */

export interface Aabb { minX: number; minY: number; maxX: number; maxY: number }

export function aabbOverlap(a: Aabb, b: Aabb): boolean {
  return a.minX <= b.maxX && b.minX <= a.maxX && a.minY <= b.maxY && b.minY <= a.maxY
}

export function aabbContainsPoint(a: Aabb, x: number, y: number): boolean {
  return x >= a.minX && x <= a.maxX && y >= a.minY && y <= a.maxY
}
