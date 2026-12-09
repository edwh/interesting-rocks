/** A town or postcode lookup. Types only: called on an explicit action, never while typing (ux.md D-UX-25). */
export interface GeoHit {
  kind: 'postcode' | 'outcode' | 'place'
  /** Text shown for the hit, for example "PR3 2NX" or "Lancaster". */
  label: string
  /** Extra line, for example the district. */
  detail?: string
  lat: number
  lon: number
}

export interface GeocoderPort {
  /** Calls postcodes.io: /postcodes/{q}, then /outcodes/{q}, then /places?q={q}&limit=6. Keeps the last 20 results. */
  lookup(text: string): Promise<GeoHit[]>
}
