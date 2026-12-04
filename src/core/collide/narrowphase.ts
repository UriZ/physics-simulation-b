/**
 * The narrowphase: pure geometry. Shapes and transforms in, a `Manifold` out. Nothing here reads
 * or writes world state except `collidePair`, which only reads the transform columns out of the
 * body store, so every pair function is unit-testable standalone.
 *
 * Three conventions that the whole engine depends on and that are easy to get silently wrong:
 *
 *  - **`(nx, ny)` points from A to B.** That is the direction §2 `SimEvent.normal` reports, so
 *    nothing downstream flips it. Get it backwards and the motion still looks plausible.
 *  - **`sep` is signed, negative when overlapping** (ADR-010). A manifold exists up to
 *    `COLLIDE.speculativeMargin` of *positive* separation; such a contact is speculative and is
 *    not a touch — the touching criterion lives in the world pipeline, not here.
 *  - **`fid` is built from feature indices only** — never a counter, never a hash of floats,
 *    never array order — because warm starting matches on it across steps.
 *
 * No function here allocates: the two scratch buffers below are module-level and sized for the
 * 64-vertex cap `makeShape` enforces. That makes `findMaxSeparation` non-reentrant, which is
 * fine (single-threaded, called twice in sequence and never nested) and is why it returns its
 * two results through module scalars rather than an object.
 */
import type { Shape } from '../shapes/shape'
import type { BodyStore } from '../bodies/store'
import type { Manifold } from './manifold'
import { COLLIDE } from './tuning'

const MARGIN = COLLIDE.speculativeMargin

/**
 * Bias towards keeping A's reference face when the two candidate separations are near-equal.
 * Contract, not polish: without it the reference face alternates between frames on a resting
 * stack, every `fid` changes, warm starting resets every step, and the stack jitters for a
 * reason nobody traces back to here (`factory/state/TRAPS.md`).
 */
const REF_BIAS = 0.1 * COLLIDE.linearSlop

/** The vertex cap `makeShape` enforces, so the scratch buffers can be sized once. */
const MAX_VERTICES = 64

/**
 * A circle has no features of its own, so the incident half of its `fid` discriminates the
 * polygon's *face* Voronoi region from its *vertex* region instead. Without that, a circle
 * sliding across a corner would alternate between the two edges that claim the vertex and the
 * feature id would flap; keyed on the vertex index plus this tag, it does not.
 */
const CIRCLE_FACE = 0
const CIRCLE_VERTEX = 1

/**
 * `fid = (refIsB ? 1 << 12 : 0) | ((refFeature & 63) << 6) | (incidentFeature & 63)`, so
 * `0 <= fid < 2**13`. Exact packing is contract: the solver's warm-start key depends on it.
 */
function packFid(refIsB: boolean, refFeature: number, incidentFeature: number): number {
  return (refIsB ? 1 << 12 : 0) | ((refFeature & 63) << 6) | (incidentFeature & 63)
}

// --- circle / circle -------------------------------------------------------------------------

export function collideCircleCircle(sa: Shape, ax: number, ay: number,
                                    sb: Shape, bx: number, by: number, m: Manifold): boolean {
  const dx = bx - ax, dy = by - ay
  const dist = Math.sqrt(dx * dx + dy * dy)
  const sep = dist - sa.radius - sb.radius
  // Exactly concentric leaves the normal undefined. `false` rather than a (0,0) normal, which
  // would be a unit-length assertion failure downstream and a NaN after a division.
  if (dist === 0 || sep > MARGIN) {
    m.count = 0
    return false
  }

  const nx = dx / dist, ny = dy / dist
  // On A's surface, then half the separation along the normal: mid-way between the two surfaces.
  const t = sa.radius + sep * 0.5
  m.nx = nx
  m.ny = ny
  m.count = 1
  m.px[0] = ax + nx * t
  m.py[0] = ay + ny * t
  m.sep[0] = sep
  m.fid[0] = 0
  return true
}

// --- polygon / circle ------------------------------------------------------------------------

/**
 * The one implementation behind both circle–polygon entry points. The polygon is always the
 * reference, so `refIsB` says which body it is and whether the normal needs flipping to come
 * out A→B.
 */
function polygonCircle(sp: Shape, px: number, py: number, pang: number,
                       sc: Shape, ccx: number, ccy: number,
                       m: Manifold, refIsB: boolean): boolean {
  const cos = Math.cos(pang), sn = Math.sin(pang)
  // The circle's centre in the polygon's local frame, where the vertices and normals live.
  const dx = ccx - px, dy = ccy - py
  const lx = cos * dx + sn * dy
  const ly = -sn * dx + cos * dy
  const r = sc.radius
  const n = sp.count

  // The face the centre is furthest outside of. Ties between the two edges that share a vertex
  // resolve to the lower index, which is deterministic; the vertex region below then collapses
  // both of them onto the same feature anyway.
  let e = 0, maxSep = -Infinity
  for (let i = 0; i < n; i++) {
    const s = sp.nx[i] * (lx - sp.vx[i]) + sp.ny[i] * (ly - sp.vy[i])
    if (s > maxSep) { maxSep = s; e = i }
  }
  if (maxSep > r + MARGIN) {
    m.count = 0
    return false
  }

  let nlx: number, nly: number, dist: number, feature: number, tag: number
  if (maxSep < 0) {
    // The centre is inside the polygon: the deepest face is the contact feature, and there is no
    // vertex region to consider.
    nlx = sp.nx[e]; nly = sp.ny[e]
    dist = maxSep
    feature = e
    tag = CIRCLE_FACE
  } else {
    const j = e + 1 === n ? 0 : e + 1
    const v1x = sp.vx[e], v1y = sp.vy[e]
    const v2x = sp.vx[j], v2y = sp.vy[j]
    const u1 = (lx - v1x) * (v2x - v1x) + (ly - v1y) * (v2y - v1y)
    const u2 = (lx - v2x) * (v1x - v2x) + (ly - v2y) * (v1y - v2y)
    if (u1 <= 0 || u2 <= 0) {
      // Vertex region: the normal is the vertex-to-centre direction. Keyed on the vertex, not
      // on whichever of its two edges won the argmax above.
      const first = u1 <= 0
      const vqx = first ? v1x : v2x
      const vqy = first ? v1y : v2y
      feature = first ? e : j
      tag = CIRCLE_VERTEX
      const qx = lx - vqx, qy = ly - vqy
      dist = Math.sqrt(qx * qx + qy * qy)
      // The centre exactly on a vertex leaves the normal undefined (`collide.md`).
      if (dist === 0 || dist - r > MARGIN) {
        m.count = 0
        return false
      }
      nlx = qx / dist; nly = qy / dist
    } else {
      nlx = sp.nx[e]; nly = sp.ny[e]
      dist = maxSep
      feature = e
      tag = CIRCLE_FACE
    }
  }

  // Mid-way between the polygon's surface (`dist` back along the normal) and the circle's
  // (`r` back along it).
  const half = (dist + r) * 0.5
  const plx = lx - nlx * half
  const ply = ly - nly * half

  const wnx = cos * nlx - sn * nly
  const wny = sn * nlx + cos * nly
  // The local normal points polygon -> circle. A->B means flipping it when the polygon is B.
  m.nx = refIsB ? -wnx : wnx
  m.ny = refIsB ? -wny : wny
  m.count = 1
  m.px[0] = px + cos * plx - sn * ply
  m.py[0] = py + sn * plx + cos * ply
  m.sep[0] = dist - r
  m.fid[0] = packFid(refIsB, feature, tag)
  return true
}

export function collidePolygonCircle(sa: Shape, ax: number, ay: number, aang: number,
                                     sb: Shape, bx: number, by: number, m: Manifold): boolean {
  return polygonCircle(sa, ax, ay, aang, sb, bx, by, m, false)
}

export function collideCirclePolygon(sa: Shape, ax: number, ay: number,
                                     sb: Shape, bx: number, by: number, bang: number,
                                     m: Manifold): boolean {
  return polygonCircle(sb, bx, by, bang, sa, ax, ay, m, true)
}

// --- polygon / polygon -----------------------------------------------------------------------

/** `findMaxSeparation` scratch: the incident vertices in the reference polygon's local frame. */
const incX = new Float64Array(MAX_VERTICES)
const incY = new Float64Array(MAX_VERTICES)

/** `findMaxSeparation` results. Module scalars so the function allocates nothing. */
let msEdge = 0
let msSep = 0

/**
 * SAT over one polygon's edge normals: the greatest separation of `inc` from any face of `ref`,
 * and the index of that face. Written into `msEdge` / `msSep`.
 */
function findMaxSeparation(ref: Shape, rx: number, ry: number, rang: number,
                           inc: Shape, ix: number, iy: number, iang: number): void {
  const rc = Math.cos(rang), rs = Math.sin(rang)
  const dx = ix - rx, dy = iy - ry
  const ox = rc * dx + rs * dy
  const oy = -rs * dx + rc * dy
  // One relative rotation rather than world-then-local, so the transform is a pure function of
  // the two angles and the arithmetic does not change with the pair's absolute orientation.
  const d = iang - rang
  const dc = Math.cos(d), ds = Math.sin(d)

  const nI = inc.count
  for (let i = 0; i < nI; i++) {
    const vx = inc.vx[i], vy = inc.vy[i]
    incX[i] = ox + dc * vx - ds * vy
    incY[i] = oy + ds * vx + dc * vy
  }

  let best = -Infinity, bestE = 0
  const nR = ref.count
  for (let i = 0; i < nR; i++) {
    const nxi = ref.nx[i], nyi = ref.ny[i]
    const v1x = ref.vx[i], v1y = ref.vy[i]
    // Separation of this face is the incident polygon's support distance in -n.
    let si = Infinity
    for (let k = 0; k < nI; k++) {
      const s = nxi * (incX[k] - v1x) + nyi * (incY[k] - v1y)
      if (s < si) si = s
    }
    if (si > best) { best = si; bestE = i }
  }
  msEdge = bestE
  msSep = best
}

export function collidePolygonPolygon(sa: Shape, ax: number, ay: number, aang: number,
                                      sb: Shape, bx: number, by: number, bang: number,
                                      m: Manifold): boolean {
  findMaxSeparation(sa, ax, ay, aang, sb, bx, by, bang)
  const edgeA = msEdge, sepA = msSep
  if (sepA > MARGIN) {
    m.count = 0
    return false
  }
  findMaxSeparation(sb, bx, by, bang, sa, ax, ay, aang)
  const edgeB = msEdge, sepB = msSep
  if (sepB > MARGIN) {
    m.count = 0
    return false
  }

  const refIsB = sepB > sepA + REF_BIAS

  const ref = refIsB ? sb : sa
  const inc = refIsB ? sa : sb
  const rx = refIsB ? bx : ax
  const ry = refIsB ? by : ay
  const rang = refIsB ? bang : aang
  const refEdge = refIsB ? edgeB : edgeA
  const ix = refIsB ? ax : bx
  const iy = refIsB ? ay : by
  const iang = refIsB ? aang : bang

  // From here on everything is in world space: the reference face, its outward normal and the
  // two side planes that bound it.
  const rc = Math.cos(rang), rs = Math.sin(rang)
  const re2 = refEdge + 1 === ref.count ? 0 : refEdge + 1
  const r1x = rx + rc * ref.vx[refEdge] - rs * ref.vy[refEdge]
  const r1y = ry + rs * ref.vx[refEdge] + rc * ref.vy[refEdge]
  const r2x = rx + rc * ref.vx[re2] - rs * ref.vy[re2]
  const r2y = ry + rs * ref.vx[re2] + rc * ref.vy[re2]
  const nwx = rc * ref.nx[refEdge] - rs * ref.ny[refEdge]
  const nwy = rs * ref.nx[refEdge] + rc * ref.ny[refEdge]
  // With CCW winding the edge direction r1 -> r2 is the left perpendicular of the outward normal.
  const tx = -nwy, ty = nwx

  // The incident face is the one most anti-parallel to the reference normal. Ties resolve to the
  // lower index — deterministic, and it is a genuine ambiguity (a corner pointing straight at
  // the face), not a numerical one.
  const ic = Math.cos(iang), is = Math.sin(iang)
  let ie = 0, bestDot = Infinity
  for (let i = 0; i < inc.count; i++) {
    const wx = ic * inc.nx[i] - is * inc.ny[i]
    const wy = is * inc.nx[i] + ic * inc.ny[i]
    const d = wx * nwx + wy * nwy
    if (d < bestDot) { bestDot = d; ie = i }
  }
  const ie2 = ie + 1 === inc.count ? 0 : ie + 1

  let p0x = ix + ic * inc.vx[ie] - is * inc.vy[ie]
  let p0y = iy + is * inc.vx[ie] + ic * inc.vy[ie]
  let p1x = ix + ic * inc.vx[ie2] - is * inc.vy[ie2]
  let p1y = iy + is * inc.vx[ie2] + ic * inc.vy[ie2]

  // Clip the incident edge against the reference face's side planes. Each endpoint keeps the
  // incident *vertex index* of the end it came from, clipped or not: that is what makes the two
  // points of a 2-point manifold always distinct (`ie != ie2` for any polygon) and stable while
  // the same face pair persists.
  let d0 = tx * (p0x - r1x) + ty * (p0y - r1y)
  let d1 = tx * (p1x - r1x) + ty * (p1y - r1y)
  if (d0 < 0 && d1 < 0) {
    m.count = 0
    return false
  }
  if (d0 < 0) {
    const f = d0 / (d0 - d1)
    p0x += f * (p1x - p0x); p0y += f * (p1y - p0y)
  } else if (d1 < 0) {
    const f = d1 / (d1 - d0)
    p1x += f * (p0x - p1x); p1y += f * (p0y - p1y)
  }

  d0 = tx * (p0x - r2x) + ty * (p0y - r2y)
  d1 = tx * (p1x - r2x) + ty * (p1y - r2y)
  if (d0 > 0 && d1 > 0) {
    m.count = 0
    return false
  }
  if (d0 > 0) {
    const f = d0 / (d0 - d1)
    p0x += f * (p1x - p0x); p0y += f * (p1y - p0y)
  } else if (d1 > 0) {
    const f = d1 / (d1 - d0)
    p1x += f * (p0x - p1x); p1y += f * (p0y - p1y)
  }

  const s0 = nwx * (p0x - r1x) + nwy * (p0y - r1y)
  const s1 = nwx * (p1x - r1x) + nwy * (p1y - r1y)

  // The reference normal points out of `ref` towards `inc`; A->B flips it when the reference is B.
  m.nx = refIsB ? -nwx : nwx
  m.ny = refIsB ? -nwy : nwy

  let c = 0
  if (s0 <= MARGIN) {
    m.px[c] = p0x - nwx * s0 * 0.5
    m.py[c] = p0y - nwy * s0 * 0.5
    m.sep[c] = s0
    m.fid[c] = packFid(refIsB, refEdge, ie)
    c++
  }
  if (s1 <= MARGIN) {
    m.px[c] = p1x - nwx * s1 * 0.5
    m.py[c] = p1y - nwy * s1 * 0.5
    m.sep[c] = s1
    m.fid[c] = packFid(refIsB, refEdge, ie2)
    c++
  }
  m.count = c
  return c > 0
}

// --- dispatch --------------------------------------------------------------------------------

/**
 * Dispatches on shape kind and fills `m.a` / `m.b`. The positions read out of the store are
 * centres of mass, which is what every pair function above expects: the shape's vertices are
 * already centroid-relative, so no origin correction happens here.
 *
 * The caller passes `ia < ib`, which makes the stored manifold canonical.
 */
export function collidePair(s: BodyStore, ia: number, ib: number, m: Manifold): boolean {
  m.a = ia
  m.b = ib
  const sa = s.shape[ia], sb = s.shape[ib]
  const ax = s.cx[ia], ay = s.cy[ia]
  const bx = s.cx[ib], by = s.cy[ib]

  // Conservative bounding-circle reject, so a distant pair never reaches the O(n*m) SAT.
  const dx = bx - ax, dy = by - ay
  const reach = sa.boundingRadius + sb.boundingRadius + MARGIN
  if (dx * dx + dy * dy > reach * reach) {
    m.count = 0
    return false
  }

  if (sa.kind === 'circle') {
    return sb.kind === 'circle'
      ? collideCircleCircle(sa, ax, ay, sb, bx, by, m)
      : collideCirclePolygon(sa, ax, ay, sb, bx, by, s.angle[ib], m)
  }
  return sb.kind === 'circle'
    ? collidePolygonCircle(sa, ax, ay, s.angle[ia], sb, bx, by, m)
    : collidePolygonPolygon(sa, ax, ay, s.angle[ia], sb, bx, by, s.angle[ib], m)
}
