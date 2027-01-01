/**
 * What the credits screen shows (architecture.md section 12, REQ-13). The screen's own words are in the text
 * catalogue; this file holds the credit lines that are legal text, and builds the model from the manifest.
 */

import { creditsSociety, societyRevised } from '../places/society'

/** On the map, always visible, opening the credits (D-UX-19). */
export const MAP_ATTRIBUTION_TEXT = '© OpenStreetMap contributors'
export const MAP_ATTRIBUTION_HREF = 'https://www.openstreetmap.org/copyright'
/** In the credits (data.md 12.5). */
export const OVERVIEW_MAP_CREDIT =
  'Map: © OpenStreetMap contributors (Open Database Licence 1.0), made from OpenStreetMap data and a Protomaps basemap build of 1 January 2027.'

/** Where photos come from. The wording is `card.host.<key>`. */
export const PHOTO_HOSTS = [
  { key: 'commons', href: 'https://commons.wikimedia.org/' },
  { key: 'geograph', href: 'https://www.geograph.org.uk/' },
] as const

export interface CreditsLayerInput {
  idx?: number
  key: string
  name: string
  family?: string
  attribution: string
  licence: string
  source?: string
  fetched?: string | null
}

/** The manifest, or `PlacesInfo`: the layers and the licence list. */
export interface CreditsManifest {
  layers: readonly CreditsLayerInput[]
  dataLicences?: readonly { name: string; url: string }[]
  licenceNotice?: string | null
}

export interface PackageLicence {
  name: string
  version: string
  licence: string
  homepage: string
  /** The id of the licence text file. */
  textId: string
  /** Native libraries of the APK: who holds the rights. */
  holder?: string
  /** Native libraries: the Maven coordinates the row covers ("group:artifact version"). */
  parts?: string[]
  /** The decision that accepts terms outside the allow-list (I-13: Google Play services, not open source). */
  terms?: string
  /** Only in an Android build with the advertising kit (decision I-38). */
  ads?: boolean
}

export interface CreditLayer {
  key: string
  name: string
  family: string
  attribution: string
  licence: string
  source: string
  fetched: string | null
  /** The licences named in `licence` that the manifest has a link for. */
  licenceLinks: { name: string; url: string }[]
}

export interface Credits {
  layers: CreditLayer[]
  dataLicences: { name: string; url: string | null }[]
  licenceNotice: string | null
  map: { onMap: { text: string; href: string }; overview: string }
  photoHosts: typeof PHOTO_HOSTS
  thirdParty: PackageLicence[]
  /** The Milestone Society's own part of the page, when the data holds its records: the revision dates of its data ('' unknown). */
  society: { revised: string } | null
  /** Things wrong with the input, for a test or the build to fail on. Empty when all is well. */
  problems: string[]
}

// Words that name a licence in a layer's licence line, and the manifest entry each stands for. Output follows this order.
const LICENCE_WORDS: [RegExp, string][] = [
  [/ODbL|Open Database/i, 'Open Database Licence 1.0'],
  [/CC0/i, 'CC0 1.0'],
  [/Open Government Licence|\bOGL\b/i, 'Open Government Licence v3.0'],
  [/public domain|PDDL/i, 'Public Domain Dedication and Licence 1.0'],
]

/**
 * One entry for every layer of the manifest, in its order, with its attribution, licence and licence links; the
 * data licence list and notice; the map and photo credits; and the third-party parts by name. Anything missing is
 * named in `problems` and the entry is still there.
 */
export function buildCredits(manifest: CreditsManifest, packages: readonly PackageLicence[]): Credits {
  const problems: string[] = []
  const links = new Map((manifest.dataLicences ?? []).filter((l) => l.url).map((l) => [l.name, l.url]))
  const seen = new Set<string>()
  const layers = manifest.layers.map((l): CreditLayer => {
    if (seen.has(l.key)) problems.push(`layer ${l.key} is listed twice`)
    seen.add(l.key)
    if (!l.attribution.trim()) problems.push(`layer ${l.key} has no attribution`)
    if (!l.licence.trim()) problems.push(`layer ${l.key} has no licence`)
    const licenceLinks: { name: string; url: string }[] = []
    for (const [re, name] of LICENCE_WORDS) {
      const url = links.get(name)
      if (url && re.test(l.licence)) licenceLinks.push({ name, url })
    }
    return {
      key: l.key,
      name: l.name,
      family: l.family ?? '',
      attribution: l.attribution,
      licence: l.licence,
      source: l.source ?? '',
      fetched: l.fetched ?? null,
      licenceLinks,
    }
  })
  const thirdParty = [...packages].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase(), 'en') || a.name.localeCompare(b.name, 'en'))
  for (const p of thirdParty) if (!p.licence.trim()) problems.push(`package ${p.name} has no licence`)
  // The milestones layer comes from the most of the Society's lists, so its credit has the widest range of dates.
  const society = manifest.layers.find((l) => l.key === 'milestones' && creditsSociety(l.attribution)) ?? manifest.layers.find((l) => creditsSociety(l.attribution))
  return {
    layers,
    society: society ? { revised: societyRevised(society.attribution) } : null,
    dataLicences: (manifest.dataLicences ?? []).map((l) => ({ name: l.name, url: l.url || null })),
    licenceNotice: manifest.licenceNotice ?? null,
    map: { onMap: { text: MAP_ATTRIBUTION_TEXT, href: MAP_ATTRIBUTION_HREF }, overview: OVERVIEW_MAP_CREDIT },
    photoHosts: PHOTO_HOSTS,
    thirdParty,
    problems,
  }
}

/** "{layer}: {attribution}" for each layer that is on, in manifest order; a layer with no attribution adds nothing (WEB-017). */
export function layerCreditsFor<L extends { key: string; name: string; attribution: string }>(
  layers: readonly L[],
  isOn: (layer: L) => boolean,
): { key: string; name: string; attribution: string }[] {
  return layers.filter((l) => l.attribution && isOn(l)).map((l) => ({ key: l.key, name: l.name, attribution: l.attribution }))
}
