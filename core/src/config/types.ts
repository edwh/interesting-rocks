/** Runtime settings (architecture.md section 4, D-ARCH-14). */
export type BuildKind = 'release' | 'debug' | 'e2e'

export interface RuntimeConfig {
  /** From VERSION, for example "0.1.0". */
  version: string
  versionCode: number
  build: BuildKind
  gitDescribe: string
  /** From app-identity.json (debug adds ".dev" natively). */
  appId: string
  /** "interestingrocks". */
  scheme: string
  /** '' means none: sign-in, report sending and suggestions say "no server set up". */
  serverUrl: string
  /** '' means the bundled snapshot only; the default is serverUrl + 'data/' when serverUrl is set. */
  dataUrl: string
  /** '' means no online tiles; the default is 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'. */
  tileUrl: string
  /** 'https://edwh.github.io/interesting-rocks/'. */
  websiteUrl: string
  /** 'InterestingRocks/<version> (+<websiteUrl>)'. */
  userAgentToken: string
}

/** Where an effective value came from, shown in the developer corner. */
export type ConfigSource = 'hooks' | 'override' | 'build'

/** The three addresses a developer or a test may set. */
export type AddressKey = 'serverUrl' | 'dataUrl' | 'tileUrl'
export type AddressOverrides = Partial<Record<AddressKey, string>>
