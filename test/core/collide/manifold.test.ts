import { describe, expect, it } from 'vitest'
import { COLLIDE } from '../../../src/core/collide/tuning'
import { createManifold, resetManifold } from '../../../src/core/collide/manifold'

describe('createManifold', () => {
  it('allocates length-2 buffers and starts empty', () => {
    const m = createManifold()
    expect(m.count).toBe(0)
    expect(m.px.length).toBe(2)
    expect(m.py.length).toBe(2)
    expect(m.sep.length).toBe(2)
    expect(m.fid.length).toBe(2)
    expect(m.fid).toBeInstanceOf(Int32Array)
    expect(m.a).toBe(-1)
    expect(m.b).toBe(-1)
  })

  it('gives every manifold its own buffers', () => {
    const a = createManifold(), b = createManifold()
    a.px[0] = 7
    expect(b.px[0]).toBe(0)
  })
})

describe('resetManifold', () => {
  it('empties the manifold without releasing the buffers', () => {
    const m = createManifold()
    const px = m.px, sep = m.sep, fid = m.fid
    m.count = 2
    resetManifold(m)
    expect(m.count).toBe(0)
    expect(m.px).toBe(px)
    expect(m.sep).toBe(sep)
    expect(m.fid).toBe(fid)
  })
})

describe('COLLIDE', () => {
  it('carries the contracted tuning values', () => {
    expect(COLLIDE.speculativeMargin).toBe(0.04)
    expect(COLLIDE.linearSlop).toBe(0.005)
    expect(COLLIDE.polygonRadius).toBe(0)
  })
})
