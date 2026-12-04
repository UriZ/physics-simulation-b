/**
 * The camera, and the **only** place in the application where +Y-up world space becomes +Y-down
 * screen space.
 *
 * That exclusivity is the whole point of this file. §7.1 requires `worldToScreen` to be what a
 * driving script uses to put the mouse on a body, so if a draw call compensated for the flip
 * locally — a `-y` here, a `height - y` there — the rendering and the hook would disagree and
 * every automated interaction would land somewhere other than where it looks like it lands.
 * `render.ts` therefore takes its canvas transform from `canvasTransform` below and never
 * negates a Y anywhere else, and nothing outside this module touches `vp.height - y`.
 *
 * Screen coordinates are **CSS pixels relative to the canvas element's top-left corner**, which
 * is what §7.1 specifies and is not the same as the backing store: `devicePixelRatio` is applied
 * inside `canvasTransform` and appears nowhere in `worldToScreen`/`screenToWorld`.
 *
 * DOM-free on purpose, so `test/app/camera.test.ts` can exercise the round-trip in bare Node.
 */
import type { Vec2 } from '../core'
import { clamp } from './vec'

/** Pixels per metre, clamped so that a stray wheel event cannot produce a degenerate transform. */
export const ZOOM_MIN = 2
export const ZOOM_MAX = 2000

export interface Camera {
  /** World-space point at the centre of the viewport, in metres. */
  cx: number
  cy: number
  /** CSS pixels per metre. */
  zoom: number
}

/** The canvas element's CSS size. Not its backing-store size. */
export interface Viewport {
  width: number
  height: number
}

export const createCamera = (cx = 0, cy = 3, zoom = 48): Camera => ({ cx, cy, zoom })

/**
 * §7.1 `worldToScreen`: world metres → CSS pixels relative to the canvas top-left.
 *
 *   sx = (wx - cx) * zoom + width / 2
 *   sy = height / 2 - (wy - cy) * zoom          <- the one Y flip in the application
 */
export function worldToScreen(cam: Camera, vp: Viewport, p: Vec2): Vec2 {
  return {
    x: (p.x - cam.cx) * cam.zoom + vp.width / 2,
    y: vp.height / 2 - (p.y - cam.cy) * cam.zoom,
  }
}

/** §7.1 `screenToWorld`: the algebraic inverse of `worldToScreen`, term for term. */
export function screenToWorld(cam: Camera, vp: Viewport, p: Vec2): Vec2 {
  return {
    x: (p.x - vp.width / 2) / cam.zoom + cam.cx,
    y: cam.cy - (p.y - vp.height / 2) / cam.zoom,
  }
}

/** A screen-space length in CSS pixels as a world-space length in metres. */
export const screenToWorldLength = (cam: Camera, px: number): number => px / cam.zoom

/**
 * The 2D affine transform for a canvas whose backing store is `dpr` times its CSS size, such
 * that drawing in world metres lands exactly where `worldToScreen` says it does.
 *
 * Returned in `setTransform(a, b, c, d, e, f)` order. `d` is negative: that is the flip, and it
 * is the reason `render.ts` draws no text inside this transform (it would be mirrored) and sets
 * `lineWidth` in metres (see `render.ts`).
 */
export function canvasTransform(cam: Camera, vp: Viewport, dpr: number):
  [number, number, number, number, number, number] {
  const k = cam.zoom * dpr
  return [k, 0, 0, -k, (vp.width / 2) * dpr - cam.cx * k, (vp.height / 2) * dpr + cam.cy * k]
}

/** The world-space rectangle currently visible. Used to draw the grid analytically. */
export interface WorldRect { minX: number; minY: number; maxX: number; maxY: number }

export function visibleWorldRect(cam: Camera, vp: Viewport): WorldRect {
  const hw = vp.width / 2 / cam.zoom
  const hh = vp.height / 2 / cam.zoom
  return { minX: cam.cx - hw, minY: cam.cy - hh, maxX: cam.cx + hw, maxY: cam.cy + hh }
}

/** Pans by a screen-space delta in CSS pixels. `+dy` on screen moves the view down in world. */
export function panByScreen(cam: Camera, dx: number, dy: number): void {
  cam.cx -= dx / cam.zoom
  cam.cy += dy / cam.zoom
}

/**
 * Zooms by a multiplicative factor while holding one screen point fixed — the behaviour a wheel
 * over a canvas is expected to have. Solving `screenToWorld` for the new centre at the same
 * pixel is what keeps the point under the cursor from sliding.
 */
export function zoomAt(cam: Camera, vp: Viewport, screen: Vec2, factor: number): void {
  const before = screenToWorld(cam, vp, screen)
  cam.zoom = clamp(cam.zoom * factor, ZOOM_MIN, ZOOM_MAX)
  const after = screenToWorld(cam, vp, screen)
  cam.cx += before.x - after.x
  cam.cy += before.y - after.y
}

/** Frames a world rectangle with a margin, e.g. after loading a scene. */
export function frameRect(cam: Camera, vp: Viewport, r: WorldRect, margin = 1.15): void {
  const w = Math.max(1e-3, r.maxX - r.minX)
  const h = Math.max(1e-3, r.maxY - r.minY)
  const fit = Math.min(vp.width / (w * margin), vp.height / (h * margin))
  cam.zoom = clamp(Number.isFinite(fit) && fit > 0 ? fit : 48, ZOOM_MIN, ZOOM_MAX)
  cam.cx = (r.minX + r.maxX) / 2
  cam.cy = (r.minY + r.maxY) / 2
}

/**
 * The grid spacing in metres for the current zoom: the 1-2-5 decade step whose on-screen pitch is
 * closest to `targetPx`. Chosen from the zoom alone rather than from the body set, so the grid
 * costs two `Math.log10` calls a frame regardless of how many bodies exist.
 */
export function gridSpacing(zoom: number, targetPx = 72): number {
  const raw = targetPx / zoom
  const decade = Math.pow(10, Math.floor(Math.log10(raw)))
  for (const m of [1, 2, 5]) if (decade * m >= raw) return decade * m
  return decade * 10
}

/** `1 m`, `50 cm`, `200 m` — the label beside the scale bar. */
export function formatMetres(m: number): string {
  if (m >= 1000) return `${Number((m / 1000).toFixed(m >= 10000 ? 0 : 1))} km`
  if (m >= 1) return `${Number(m.toFixed(2))} m`
  if (m >= 0.01) return `${Number((m * 100).toFixed(2))} cm`
  return `${Number((m * 1000).toFixed(2))} mm`
}
