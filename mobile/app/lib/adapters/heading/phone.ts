// The Android WebView offers the same `deviceorientationabsolute` event as Chrome (D-ARCH-07), so the phone adapter
// is the browser one; no Capacitor plugin is involved. The file exists so every adapter has the same four files.
export { createCompassHeading as createPhoneHeading } from './browser'
