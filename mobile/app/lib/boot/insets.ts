// System-bar insets (architecture.md 11.4): the page reads only env(safe-area-inset-*) through the --safe-* variables
// of assets/app.css. This measures what they resolve to, so the emulator harness can check the layout (EM-INSETS-01)
// from the `layout` beacon.
import type { BeaconPort, Cancel } from '@rocks/core/ports'

export interface Insets {
  top: number
  bottom: number
  left: number
  right: number
}

const px = (v: string): number => {
  const n = Number.parseFloat(v)
  return Number.isFinite(n) ? n : 0
}

/** A hidden probe whose padding is the four variables; its computed padding is the inset in pixels. */
export function readInsets(doc: Document, win: Window): Insets {
  const probe = doc.createElement('div')
  probe.setAttribute('aria-hidden', 'true')
  probe.style.cssText =
    'position:fixed;visibility:hidden;pointer-events:none;width:0;height:0;' +
    'padding:var(--safe-top) var(--safe-right) var(--safe-bottom) var(--safe-left)'
  doc.body.appendChild(probe)
  try {
    const s = win.getComputedStyle(probe)
    return { top: px(s.paddingTop), bottom: px(s.paddingBottom), left: px(s.paddingLeft), right: px(s.paddingRight) }
  } finally {
    probe.remove()
  }
}

/** Sends the `layout` beacon now and whenever the window changes size or turns. */
export function watchInsets(doc: Document, win: Window, beacon: BeaconPort): Cancel {
  const send = (): void => {
    const i = readInsets(doc, win)
    beacon.emit('layout', { safeTop: Math.round(i.top), safeBottom: Math.round(i.bottom) })
  }
  send()
  win.addEventListener('resize', send)
  win.addEventListener('orientationchange', send)
  return () => {
    win.removeEventListener('resize', send)
    win.removeEventListener('orientationchange', send)
  }
}
