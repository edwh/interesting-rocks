// The developer corner's rules (ux.md S-23, architecture.md sections 4 and 10). Framework-free: the page passes in
// the ports. Nothing here sends anything anywhere except "Test the connection", which the person asks for.
// text-keys: dev.invalid dev.invalid_debug
import { checkAddress, resolveConfig } from '@rocks/core/config'
import type { AddressKey, AddressOverrides, BuildDefaults, BuildKind, ConfigSource, RuntimeConfig } from '@rocks/core/config'
import { redact, redactData } from '@rocks/core/log'
import type { HttpPort, LogEntry, Prefs } from '@rocks/core/ports'

/** The overrides read at start-up by resolveConfig (architecture.md D-ARCH-14). */
export const DEV_OVERRIDES_KEY = 'ir.dev.overrides.v1'
/** Set once the version row has been tapped seven times. */
export const DEV_ON_KEY = 'ir.dev.on.v1'

const KEYS: readonly AddressKey[] = ['serverUrl', 'dataUrl', 'tileUrl']

export type AddressErrorKey = 'dev.invalid' | 'dev.invalid_debug'

/** Null when the address may be used; otherwise the words to show (ux.md S-23 rules). */
export function addressError(key: AddressKey, raw: string, build: BuildKind): AddressErrorKey | null {
  if (checkAddress(key, raw.trim(), build).ok) return null
  return build === 'release' ? 'dev.invalid' : 'dev.invalid_debug'
}

export async function loadOverrides(prefs: Prefs): Promise<AddressOverrides> {
  const raw = await prefs.get<unknown>(DEV_OVERRIDES_KEY, {})
  const out: AddressOverrides = {}
  if (typeof raw !== 'object' || raw === null) return out
  for (const k of KEYS) {
    const v = (raw as Record<string, unknown>)[k]
    if (typeof v === 'string') out[k] = v
  }
  return out
}

/**
 * Keeps what the person typed, tidied by the URL rules ('' means none). The build default never overwrites it
 * (REQ-17). The new address takes effect at the next start, when the configuration is resolved.
 */
export async function saveOverride(
  prefs: Prefs,
  key: AddressKey,
  raw: string,
  build: BuildKind,
): Promise<{ ok: true; url: string } | { ok: false; error: AddressErrorKey }> {
  const r = checkAddress(key, raw.trim(), build)
  if (!r.ok) return { ok: false, error: build === 'release' ? 'dev.invalid' : 'dev.invalid_debug' }
  const all = await loadOverrides(prefs)
  all[key] = r.url
  await prefs.set(DEV_OVERRIDES_KEY, all)
  return { ok: true, url: r.url }
}

export interface EffectiveAddress {
  key: AddressKey
  value: string
  source: ConfigSource
}

/**
 * The addresses in effect and where each came from. The configuration was resolved once at start from the test
 * hooks, the overrides and the build; resolving again without hooks and comparing tells the hooks apart. Pass the
 * overrides as they were at start (an address saved since takes effect at the next start).
 */
export function effectiveAddresses(config: RuntimeConfig, defaults: BuildDefaults, overrides: AddressOverrides): EffectiveAddress[] {
  const again = resolveConfig({ ...defaults, build: config.build }, overrides)
  return KEYS.map((key) => ({
    key,
    value: config[key],
    source: again.config[key] === config[key] ? again.sources[key] : 'hooks',
  }))
}

/** On in debug and test builds; in a release build once turned on by the seven taps. */
export async function isDevOn(prefs: Prefs, build: BuildKind): Promise<boolean> {
  if (build !== 'release') return true
  return (await prefs.get<unknown>(DEV_ON_KEY, false)) === true
}

export async function setDevOn(prefs: Prefs): Promise<void> {
  await prefs.set(DEV_ON_KEY, true)
}

/** Asks the server's health address (api.md E01). */
export async function testConnection(http: HttpPort, serverUrl: string): Promise<{ ok: true; version: string } | { ok: false }> {
  if (serverUrl === '') return { ok: false }
  try {
    const r = await http.request({ method: 'GET', url: `${serverUrl}v1/health`, timeoutMs: 10_000 })
    if (r.status !== 200) return { ok: false }
    const body = JSON.parse(r.text) as { ok?: unknown; version?: unknown }
    if (body.ok !== true || typeof body.version !== 'string') return { ok: false }
    return { ok: true, version: body.version }
  } catch {
    return { ok: false }
  }
}

/** One log entry as a line; redacted again on the way out, whatever was written. */
export function logLine(e: LogEntry): string {
  const data = redactData(e.data)
  const extra = data ? Object.entries(data).map(([k, v]) => ` ${k}=${String(v)}`).join('') : ''
  return `${new Date(e.t).toISOString()} ${e.level} ${e.tag} ${redact(e.msg)}${extra}`
}

/**
 * What "Copy diagnostics" hands over (ux.md S-23): the app and data versions, the kinds of recent errors and the
 * log. Never a position or an email address (the log is redacted; brief K).
 */
export function diagnosticsText(config: RuntimeConfig, dataVersion: string | null, entries: readonly LogEntry[]): string {
  const kinds = new Map<string, number>()
  for (const e of entries) if (e.level === 'error' || e.level === 'warn') kinds.set(e.tag, (kinds.get(e.tag) ?? 0) + 1)
  const errors = [...kinds.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k, n]) => `${k} ${n}`)
  return [
    'Interesting Rocks diagnostics',
    `app ${config.version} (${config.versionCode}) ${config.build} ${config.gitDescribe}`,
    `data ${dataVersion ?? 'none'}`,
    `errors ${errors.length > 0 ? errors.join(', ') : 'none'}`,
    '',
    ...entries.map(logLine),
    '',
  ].join('\n')
}
