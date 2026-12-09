import type { Layer } from '~/lib/layers'

export interface Photo {
  src: string
  page: string
  license: string
  artist: string
  title?: string
  date?: string
}

export interface Place {
  id: string
  cat: string
  name: string
  ll: [number, number]
  tier?: number
  access: string
  photos: Photo[]
  artist?: string
  author?: string
  group?: string
  year?: string
  place?: string
  kind?: string
  grade?: string
  count?: number
  about?: string
  note?: string
  grid?: string
  approx?: boolean
  url?: string
  src?: string
  wikidata?: string
}

/** Whether the public can visit; private places are not shown. The wording is the full map's. */
export const ACCESS: Record<string, string> = { open: 'Free public access', limited: 'Paid entry or booking', gone: 'Lost or unconfirmed' }

/** Layers over this many places in their tier 1 file start switched off: they are large downloads. */
export const BIG_LAYER = 5000

export type { Layer }
