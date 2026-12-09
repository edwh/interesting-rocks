// The Android WebView offers the same `deviceorientationabsolute` event as Chrome (D-ARCH-07), so the phone adapter
// is the browser one; no Capacitor plugin is involved. An iPhone's web view gives the compass on `deviceorientation`
// as `webkitCompassHeading`, once the page has asked for it (decision I-22; unproved until TestFlight).
import type { Clock, HeadingPort } from '@rocks/core/ports'
import { createCompassHeading } from './browser'

type AskingOrientation = { requestPermission?: () => Promise<string> }

export function createPhoneHeading(clock: Clock, iphone = false): HeadingPort {
  if (!iphone) return createCompassHeading(clock)
  const DOE = (globalThis as { DeviceOrientationEvent?: AskingOrientation }).DeviceOrientationEvent
  const ask = typeof DOE?.requestPermission === 'function' ? () => DOE.requestPermission!() : undefined
  return createCompassHeading(clock, globalThis.window, { requestPermission: ask })
}
