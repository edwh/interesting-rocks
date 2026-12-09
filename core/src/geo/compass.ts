/** The eight points of the compass as codes. The words ("north-east") belong to the text catalogue. */
export const COMPASS_CODES = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'] as const

export type CompassCode = (typeof COMPASS_CODES)[number]

/**
 * The point of the compass a bearing (degrees clockwise from north) falls in. Each point owns the 45 degrees
 * centred on it, so north is 337.5 up to 22.5 and the boundary belongs to the clockwise neighbour.
 * Returns null for a bearing that is not a finite number.
 */
export function compassCode(bearingDeg: number): CompassCode | null {
  if (!Number.isFinite(bearingDeg)) return null
  const wrapped = ((bearingDeg % 360) + 360) % 360
  return COMPASS_CODES[Math.floor((wrapped + 22.5) / 45) % 8] as CompassCode
}
