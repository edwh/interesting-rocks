// Tests only: gives the happy-dom window a size and tells the page, as turning a device or resizing a window does.
interface HappyWindow {
  happyDOM?: { setViewport(v: { width: number; height: number }): void }
}

export const PHONE = { width: 390, height: 844 } as const
export const IPAD_LANDSCAPE = { width: 1024, height: 768 } as const
export const IPAD_PORTRAIT = { width: 768, height: 1024 } as const

export function setWindowSize(size: { width: number; height: number }): void {
  const w = window as unknown as HappyWindow
  if (w.happyDOM !== undefined) w.happyDOM.setViewport(size)
  else {
    Object.defineProperty(window, 'innerWidth', { value: size.width, configurable: true })
    Object.defineProperty(window, 'innerHeight', { value: size.height, configurable: true })
  }
  window.dispatchEvent(new Event('resize'))
}
