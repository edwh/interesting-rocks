import { describe, expect, it } from 'vitest'
import { clampPan, clampZoom, pinchZoom, stepZoom, swipeStep, toggleZoom, ZOOM_MAX, ZOOM_MIN } from './zoom'

describe('photo viewer zoom', () => {
  it('AU-ZOOM-01 zoom is held between 1 and 4 times, and nonsense becomes 1 [REQ-03]', () => {
    expect([ZOOM_MIN, ZOOM_MAX]).toEqual([1, 4])
    expect(clampZoom(0.2)).toBe(1)
    expect(clampZoom(2.5)).toBe(2.5)
    expect(clampZoom(9)).toBe(4)
    expect(clampZoom(Number.NaN)).toBe(1)
  })

  it('AU-ZOOM-02 the buttons step through fixed sizes and stop at both ends [REQ-03]', () => {
    let z = 1
    const seen = [z]
    for (let i = 0; i < 6; i++) seen.push((z = stepZoom(z, 1)))
    expect(seen).toEqual([1, 1.5, 2, 3, 4, 4, 4])
    for (let i = 0; i < 6; i++) z = stepZoom(z, -1)
    expect(z).toBe(1)
    expect(stepZoom(2.4, 1)).toBe(3)
    expect(stepZoom(2.4, -1)).toBe(2)
  })

  it('AU-ZOOM-03 a double tap goes from 1 to 2 times, and from any zoomed size back to 1 [REQ-03]', () => {
    expect(toggleZoom(1)).toBe(2)
    expect(toggleZoom(2)).toBe(1)
    expect(toggleZoom(3.4)).toBe(1)
  })

  it('AU-ZOOM-04 a pinch scales the zoom it began at by the ratio of the finger distances, within 1 to 4 [REQ-03]', () => {
    expect(pinchZoom(1, 100, 200)).toBe(2)
    expect(pinchZoom(2, 100, 400)).toBe(4)
    expect(pinchZoom(2, 200, 50)).toBe(1)
    expect(pinchZoom(2, 0, 50)).toBe(2)
  })

  it('AU-ZOOM-05 dragging cannot take the picture off the screen: the move is at most half the extra size, and none at 1 times [REQ-03]', () => {
    const box = { w: 300, h: 200 }
    expect(clampPan({ x: 500, y: -500 }, 1, box)).toEqual({ x: 0, y: 0 })
    expect(clampPan({ x: 500, y: -500 }, 2, box)).toEqual({ x: 150, y: -100 })
    expect(clampPan({ x: 40, y: 10 }, 2, box)).toEqual({ x: 40, y: 10 })
    expect(clampPan({ x: 1000, y: 0 }, 4, box)).toEqual({ x: 450, y: 0 })
  })

  it('AU-ZOOM-06 a sideways swipe at 1 times goes to the next or previous photo; a short, upright or zoomed swipe does not [REQ-03]', () => {
    expect(swipeStep(-80, 5, 1)).toBe(1)
    expect(swipeStep(80, 5, 1)).toBe(-1)
    expect(swipeStep(-30, 0, 1)).toBe(0)
    expect(swipeStep(-80, 90, 1)).toBe(0)
    expect(swipeStep(-80, 5, 2)).toBe(0)
  })
})
