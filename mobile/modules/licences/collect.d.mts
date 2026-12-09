// Types of collect.mjs (kept as plain JavaScript so the Node check script and its tests run it as it is).

export interface PackageLicence {
  name: string
  version: string
  licence: string
  homepage: string
  textId: string
  /** Native libraries: who holds the rights. */
  holder?: string
  /** Native libraries: the Maven coordinates the row covers ("group:artifact version"). */
  parts?: string[]
  /** The decision that accepts terms outside the allow-list (I-13 Google Play services, I-38 Google's advertising kits). */
  terms?: string
  /** Only in an Android build with the advertising kit (decision I-38). */
  ads?: boolean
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
  holder?: string
  parts?: string[]
  terms?: string
  ads?: boolean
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
export function npmPackageReader(
  reader: Reader,
  nodeModules: string,
  carried?: (name: string) => string | null,
): (name: string) => { name: string; version: string; licence: string; homepage: string; text: string | null } | null
