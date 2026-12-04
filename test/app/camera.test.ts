/**
 * The camera, and specifically the §7.1 round-trip.
 *
 * `worldToScreen` is what a driving script uses to put the mouse on a body, so an offset or a
 * sign error here breaks every downstream interaction test in a way that looks like a physics
 * bug. Three properties are pinned:
 *
 *  1. `screenToWorld(worldToScreen(p)) === p` under arbitrary pan and zoom.
 *  2. The canvas transform the renderer uses agrees with `worldToScreen` exactly, so what is
 *     drawn and what the hook reports are the same pixels. This is the check that would catch an
 *     ad-hoc +Y flip added inside a draw call.
 *  3. +Y in world is **up**, i.e. a larger world Y is a *smaller* screen Y.
 */
import { describe, expect, it } from 'vitest'
import {
  canvasTransform, createCamera, formatMetres, frameRect, gridSpacing, panByScreen,
  screenToWorld, screenToWorldLength, visibleWorldRect, worldToScreen, zoomAt, ZOOM_MAX, ZOOM_MIN,
} from '../../src/app/camera'

const vp = { width: 1280, height: 800 }

/** A seeded LCG, so a failure is reproducible. No `Math.random` in a test that reports a number. */
function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

describe('worldToScreen / screenToWorld', () => {
  it('are exact inverses under pan and zoom', () => {
    const next = rng(12345)
    for (let trial = 0; trial < 500; trial++) {
      const cam = {
        cx: (next() - 0.5) * 2000,
        cy: (next() - 0.5) * 2000,
        zoom: ZOOM_MIN + next() * (400 - ZOOM_MIN),
      }
      const p = { x: (next() - 0.5) * 4000, y: (next() - 0.5) * 4000 }
      const back = screenToWorld(cam, vp, worldToScreen(cam, vp, p))
      // Float arithmetic through a multiply and a divide is not bit-exact; the tolerance is
      // scaled to the magnitude rather than absolute, because the points span four decades.
      const scale = Math.max(1, Math.abs(p.x), Math.abs(p.y))
      expect(Math.abs(back.x - p.x) / scale).toBeLessThan(1e-12)
      expect(Math.abs(back.y - p.y) / scale).toBeLessThan(1e-12)
    }
  })

  it('round-trips a screen point back to itself as well', () => {
    const cam = { cx: 3.5, cy: -2.25, zoom: 73.125 }
    for (const p of [{ x: 0, y: 0 }, { x: 1280, y: 800 }, { x: 640, y: 400 }, { x: 17, y: 913 }]) {
      const back = worldToScreen(cam, vp, screenToWorld(cam, vp, p))
      expect(back.x).toBeCloseTo(p.x, 9)
      expect(back.y).toBeCloseTo(p.y, 9)
    }
  })

  it('puts the camera centre at the centre of the canvas', () => {
    const cam = { cx: 12, cy: -4, zoom: 50 }
    const s = worldToScreen(cam, vp, { x: 12, y: -4 })
    expect(s.x).toBeCloseTo(640, 10)
    expect(s.y).toBeCloseTo(400, 10)
  })

  it('maps +Y up in world to -Y on screen', () => {
    const cam = createCamera(0, 0, 50)
    const low = worldToScreen(cam, vp, { x: 0, y: 0 })
    const high = worldToScreen(cam, vp, { x: 0, y: 5 })
    expect(high.y).toBeLessThan(low.y)
    // 5 m at 50 px/m is 250 px, and the flip must not change the magnitude.
    expect(low.y - high.y).toBeCloseTo(250, 10)
  })

  it('scales with zoom and does not depend on devicePixelRatio', () => {
    const a = worldToScreen({ cx: 0, cy: 0, zoom: 10 }, vp, { x: 1, y: 0 })
    const b = worldToScreen({ cx: 0, cy: 0, zoom: 20 }, vp, { x: 1, y: 0 })
    expect(a.x - vp.width / 2).toBeCloseTo(10, 10)
    expect(b.x - vp.width / 2).toBeCloseTo(20, 10)
  })

  it('reflects a pan', () => {
    const cam = createCamera(0, 0, 40)
    const before = worldToScreen(cam, vp, { x: 2, y: 3 })
    panByScreen(cam, 80, -40)
    const after = worldToScreen(cam, vp, { x: 2, y: 3 })
    // Dragging the view right by 80 px moves the content right by 80 px.
    expect(after.x - before.x).toBeCloseTo(80, 8)
    expect(after.y - before.y).toBeCloseTo(-40, 8)
  })
})

describe('canvasTransform', () => {
  it('agrees with worldToScreen at every device pixel ratio', () => {
    const next = rng(777)
    for (let trial = 0; trial < 200; trial++) {
      const cam = { cx: (next() - 0.5) * 100, cy: (next() - 0.5) * 100, zoom: 5 + next() * 300 }
      const dpr = [1, 1.5, 2, 2.75][trial % 4]
      const [a, b, c, d, e, f] = canvasTransform(cam, vp, dpr)
      const p = { x: (next() - 0.5) * 200, y: (next() - 0.5) * 200 }

      // What the canvas would put this world point at, in backing-store pixels.
      const device = { x: a * p.x + c * p.y + e, y: b * p.x + d * p.y + f }
      // What §7.1 says, in CSS pixels, times the ratio.
      const css = worldToScreen(cam, vp, p)

      expect(device.x / dpr).toBeCloseTo(css.x, 8)
      expect(device.y / dpr).toBeCloseTo(css.y, 8)
    }
  })

  it('carries the Y flip in exactly one place: a negative d', () => {
    const [a, b, c, d] = canvasTransform({ cx: 0, cy: 0, zoom: 30 }, vp, 2)
    expect(a).toBeGreaterThan(0)
    expect(b).toBe(0)
    expect(c).toBe(0)
    expect(d).toBeLessThan(0)
    expect(d).toBeCloseTo(-a, 10)
  })
})

describe('zoomAt', () => {
  it('holds the world point under the cursor fixed', () => {
    const cam = createCamera(3, 1, 40)
    const cursor = { x: 300, y: 220 }
    const under = screenToWorld(cam, vp, cursor)
    zoomAt(cam, vp, cursor, 2.5)
    const after = screenToWorld(cam, vp, cursor)
    expect(after.x).toBeCloseTo(under.x, 8)
    expect(after.y).toBeCloseTo(under.y, 8)
  })

  it('clamps rather than degenerating', () => {
    const cam = createCamera(0, 0, 40)
    for (let i = 0; i < 100; i++) zoomAt(cam, vp, { x: 0, y: 0 }, 2)
    expect(cam.zoom).toBe(ZOOM_MAX)
    for (let i = 0; i < 200; i++) zoomAt(cam, vp, { x: 0, y: 0 }, 0.5)
    expect(cam.zoom).toBe(ZOOM_MIN)
    // A clamped zoom must still produce a finite, invertible transform.
    const p = screenToWorld(cam, vp, { x: 10, y: 10 })
    expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true)
  })
})

describe('visibleWorldRect', () => {
  it('matches the corners worldToScreen maps to the canvas edges', () => {
    const cam = createCamera(-7, 2.5, 63)
    const r = visibleWorldRect(cam, vp)
    const topLeft = screenToWorld(cam, vp, { x: 0, y: 0 })
    const bottomRight = screenToWorld(cam, vp, { x: vp.width, y: vp.height })
    expect(r.minX).toBeCloseTo(topLeft.x, 9)
    expect(r.maxY).toBeCloseTo(topLeft.y, 9)
    expect(r.maxX).toBeCloseTo(bottomRight.x, 9)
    expect(r.minY).toBeCloseTo(bottomRight.y, 9)
  })
})

describe('frameRect', () => {
  it('fits the rectangle inside the viewport and centres it', () => {
    const cam = createCamera()
    const r = { minX: -10, minY: 0, maxX: 10, maxY: 6 }
    frameRect(cam, vp, r)
    expect(cam.cx).toBeCloseTo(0, 10)
    expect(cam.cy).toBeCloseTo(3, 10)
    const view = visibleWorldRect(cam, vp)
    expect(view.minX).toBeLessThanOrEqual(r.minX)
    expect(view.maxX).toBeGreaterThanOrEqual(r.maxX)
    expect(view.minY).toBeLessThanOrEqual(r.minY)
    expect(view.maxY).toBeGreaterThanOrEqual(r.maxY)
  })

  it('survives a degenerate rectangle', () => {
    const cam = createCamera()
    frameRect(cam, vp, { minX: 1, minY: 1, maxX: 1, maxY: 1 })
    expect(cam.zoom).toBeGreaterThanOrEqual(ZOOM_MIN)
    expect(cam.zoom).toBeLessThanOrEqual(ZOOM_MAX)
  })
})

describe('gridSpacing', () => {
  it('keeps the on-screen pitch inside a bounded band at every zoom', () => {
    for (let zoom = ZOOM_MIN; zoom < ZOOM_MAX; zoom *= 1.07) {
      const metres = gridSpacing(zoom)
      const pitch = metres * zoom
      // The whole point is a bounded line count: too small floods the canvas, too large shows
      // no grid at all. 72 px target, so one decade step either way is the worst case.
      expect(pitch).toBeGreaterThan(30)
      expect(pitch).toBeLessThan(400)
    }
  })

  it('only ever returns a 1-2-5 decade step', () => {
    for (let zoom = ZOOM_MIN; zoom < ZOOM_MAX; zoom *= 1.03) {
      const m = gridSpacing(zoom)
      const mantissa = m / Math.pow(10, Math.round(Math.log10(m)))
      // After normalising, the value must be one of 0.1, 0.2, 0.5 or 1 (times rounding).
      const ok = [0.1, 0.2, 0.5, 1, 2, 5].some(c => Math.abs(mantissa - c) < 1e-9)
      expect(ok, `spacing ${m} has mantissa ${mantissa}`).toBe(true)
    }
  })
})

describe('screenToWorldLength', () => {
  it('converts a pixel slop into metres', () => {
    expect(screenToWorldLength({ cx: 0, cy: 0, zoom: 50 }, 4)).toBeCloseTo(0.08, 12)
  })
})

describe('formatMetres', () => {
  it('picks a readable unit', () => {
    expect(formatMetres(1)).toBe('1 m')
    expect(formatMetres(0.5)).toBe('50 cm')
    expect(formatMetres(0.002)).toBe('2 mm')
    expect(formatMetres(2000)).toBe('2 km')
    expect(formatMetres(20)).toBe('20 m')
  })
})
