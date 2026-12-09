// Types of collect.mjs (kept as plain JavaScript so the Node check script and its tests run it as it is).

export interface PackageLicence {
  name: string
  version: string
  licence: string
  homepage: string
  textId: string
}

export interface LicenceFile {
  packages: PackageLicence[]
  texts: Record<string, string>
}

export interface Reader {
  readFile(path: string): string | null
  listDir(path: string): string[]
}

export interface ExtraLicence {
  name: string
  version: string
  licence: string
  homepage: string
  text: string
}

export function moduleFile(id: string): string | null
export function licenceOf(pkg: Record<string, unknown>): string
export function homepageOf(pkg: Record<string, unknown>): string
export function textIdOf(text: string): string
export function collectLicences(
  ids: Iterable<string>,
  reader: Reader,
  o?: { exclude?: string[]; extra?: ExtraLicence[]; carried?: (name: string) => string | null },
): LicenceFile & { problems: string[] }
export function licenceFileText(file: LicenceFile): string
