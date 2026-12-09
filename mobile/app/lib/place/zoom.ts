// The rules of the photo viewer's zoom and swipe (ux.md S-09): 1 to 4 times, buttons that step, a double tap that
// toggles 2 times, a pinch, a drag that stays on the screen, and a sideways swipe to the next photo.

export const ZOOM_MIN = 1
export const ZOOM_MAX = 4
/** The sizes the zoom buttons move between. */
const STEPS = [1, 1.5, 2, 3, 4] as const
/** How far a swipe must travel sideways, in pixels, to move to another photo (the sheet's swipe uses the same). */
const SWIPE_PX = 48

export function clampZoom(z: number): number {
  if (!Number.isFinite(z)) return ZOOM_MIN
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z))
}

/** The next size up (dir 1) or down (dir -1) from where the zoom is now. */
export function stepZoom(z: number, dir: 1 | -1): number {
  const now = clampZoom(z)
  if (dir === 1) return STEPS.find((s) => s > now) ?? ZOOM_MAX
  return [...STEPS].reverse().find((s) => s < now) ?? ZOOM_MIN
}

/** Double tap: 2 times from 1, and back to 1 from any zoomed size. */
export function toggleZoom(z: number): number {
  return clampZoom(z) === 1 ? 2 : 1
}

/** A pinch: the zoom it began at times how much the fingers moved apart or together. */
export function pinchZoom(startZoom: number, startDistance: number, distance: number): number {
  if (!(startDistance > 0) || !Number.isFinite(distance)) return clampZoom(startZoom)
  return clampZoom(startZoom * (distance / startDistance))
}

/** A drag keeps the picture on the screen: at most half of what the zoom adds on each side, none at 1 times. */
export function clampPan(pan: { x: number; y: number }, zoom: number, box: { w: number; h: number }): { x: number; y: number } {
  const z = clampZoom(zoom)
  const mx = ((z - 1) * box.w) / 2
  const my = ((z - 1) * box.h) / 2
  return { x: Math.min(mx, Math.max(-mx, pan.x)) + 0, y: Math.min(my, Math.max(-my, pan.y)) + 0 }
}

/** +1 for the next photo (a swipe to the left), -1 for the previous, 0 for none. Only at 1 times, and mostly sideways. */
export function swipeStep(dx: number, dy: number, zoom: number): -1 | 0 | 1 {
  if (clampZoom(zoom) !== 1) return 0
  if (Math.abs(dx) < SWIPE_PX || Math.abs(dy) > Math.abs(dx)) return 0
  return dx < 0 ? 1 : -1
}
