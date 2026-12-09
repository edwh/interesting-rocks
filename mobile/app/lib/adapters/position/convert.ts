import type { Fix, PositionError } from '@rocks/core/ports'

/** The part of a W3C position the adapters read. */
export interface PositionLike {
  coords: {
    latitude: number
    longitude: number
    accuracy: number
    altitude?: number | null
    speed?: number | null
    heading?: number | null
  }
  timestamp: number
}

const finite = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isFinite(n)

export function fixFromPosition(p: PositionLike): Fix {
  const fix: Fix = { lat: p.coords.latitude, lon: p.coords.longitude, accuracyM: p.coords.accuracy, atMs: p.timestamp }
  if (finite(p.coords.altitude)) fix.altitudeM = p.coords.altitude
  if (finite(p.coords.speed) && p.coords.speed >= 0) fix.speedMps = p.coords.speed
  if (finite(p.coords.heading) && p.coords.heading >= 0) fix.courseDeg = p.coords.heading
  return fix
}

/** A thrown W3C error, a Capacitor error or anything else, as the port's error. */
export function mapPositionError(e: unknown): PositionError {
  const o = (e ?? {}) as { code?: number | string; message?: string }
  const message = typeof o.message === 'string' ? o.message : String(e)
  const lower = message.toLowerCase()
  if (o.code === 1 || o.code === 'PERMISSION_DENIED' || lower.includes('denied') || lower.includes('permission')) {
    return { code: 'denied', detail: message }
  }
  if (o.code === 3 || o.code === 'TIMEOUT' || lower.includes('timeout') || lower.includes('timed out')) {
    return { code: 'timeout', detail: message }
  }
  return { code: 'unavailable', detail: message }
}
