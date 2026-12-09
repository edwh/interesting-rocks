// The third-party list of the Open-source licences page (ux.md S-21, architecture.md section 12). The build writes
// it beside its scripts (mobile/modules/licences); this reads and checks it.
import type { PackageLicence } from '@rocks/core/credits'

export interface LicenceFile {
  packages: PackageLicence[]
  texts: Record<string, string>
}

function isPackage(x: unknown): x is PackageLicence {
  if (typeof x !== 'object' || x === null) return false
  const p = x as Record<string, unknown>
  return ['name', 'version', 'licence', 'homepage', 'textId'].every((k) => typeof p[k] === 'string')
}

/** The file's text as a list, or null when it is not one (a failed fetch answering with a page, say). */
export function parseLicenceFile(text: string): LicenceFile | null {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof data !== 'object' || data === null) return null
  const d = data as Record<string, unknown>
  if (!Array.isArray(d.packages) || !d.packages.every(isPackage)) return null
  if (typeof d.texts !== 'object' || d.texts === null) return null
  const texts: Record<string, string> = {}
  for (const [k, v] of Object.entries(d.texts as Record<string, unknown>)) if (typeof v === 'string') texts[k] = v
  return { packages: d.packages, texts }
}

/** The list served with this build, or the copy kept with the source when there is none (the development server). */
export async function loadLicences(
  fetchText: (url: string) => Promise<string | null>,
  url: string,
  fallback: () => Promise<unknown>,
): Promise<LicenceFile | null> {
  const served = await fetchText(url).catch(() => null)
  const parsed = served === null ? null : parseLicenceFile(served)
  if (parsed) return parsed
  try {
    return parseLicenceFile(JSON.stringify(await fallback()))
  } catch {
    return null
  }
}
