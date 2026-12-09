// The layer list (data/layers.json) as the pages read it at build time, and the numbers drawn from it.
import layersJson from '~/generated/layers.json'

export interface LayerFile {
  tier: number
  file: string
  count: number
}
export interface Layer {
  key: string
  name: string
  icon: string
  color: string
  ink: string
  description: string
  source: string
  licence: string
  attribution?: string
  family?: string
  defaultOn?: boolean
  defaultAccess?: string
  compact?: boolean
  urls?: Record<string, string>
  kinds?: Record<string, string>
  files: LayerFile[]
  count: number
}

export const LAYERS = (layersJson as Layer[]).filter((l) => l.files.length)
export const PLACE_TOTAL = LAYERS.reduce((n, l) => n + l.count, 0)
export const LAYER_TOTAL = LAYERS.length
export const fmt = (n: number) => n.toLocaleString('en-GB')
export const tier1 = (l: Layer) => l.files.filter((f) => f.tier === 1)
export const tier1Count = (l: Layer) => tier1(l).reduce((n, f) => n + f.count, 0)

export const FAMILIES: Record<string, string> = {
  art: 'Art in the landscape',
  old: 'Old Britain',
  listed: 'Old Britain',
  nature: 'Nature and underground',
  people: 'People and streets',
  museums: 'Museums and galleries',
}
