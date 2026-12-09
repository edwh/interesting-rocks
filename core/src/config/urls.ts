import type { AddressKey, BuildKind } from './types'

/** Hosts a non-release build may reach over plain http (the emulator's view of the build machine, and loopback). */
export const CLEARTEXT_HOSTS: readonly string[] = ['10.0.2.2', 'localhost', '127.0.0.1']

export type AddressCheck = { ok: true; url: string } | { ok: false; reason: AddressRefusal }
export type AddressRefusal = 'format' | 'scheme' | 'host' | 'query' | 'cleartext'

const PARTS = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([^/?#\s]*)([^?#\s]*)(\?[^#\s]*)?$/
const HOST = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/

function splitAuthority(authority: string): { host: string; port: string } | null {
  if (authority === '' || authority.includes('@')) return null
  const m = /^(.*?)(?::(\d{1,5}))?$/.exec(authority)
  if (!m) return null
  const host = (m[1] ?? '').toLowerCase()
  const port = m[2] ?? ''
  if (!HOST.test(host)) return null
  if (port !== '' && (Number(port) < 1 || Number(port) > 65535)) return null
  return { host, port }
}

/** The lower-case host of an http or https address, without its port; null for anything else. */
export function hostOf(url: string): string | null {
  const m = PARTS.exec(url)
  if (!m) return null
  const scheme = (m[1] ?? '').toLowerCase()
  if (scheme !== 'http' && scheme !== 'https') return null
  return splitAuthority(m[2] ?? '')?.host ?? null
}

/**
 * The URL rules of architecture.md section 4. A trailing slash is added to the server and data addresses;
 * https is accepted anywhere; http only when the build is not release and the host is 10.0.2.2, localhost
 * or 127.0.0.1; anything else is refused. An empty text is valid and means "none".
 */
export function checkAddress(key: AddressKey, raw: string, build: BuildKind): AddressCheck {
  if (raw === '') return { ok: true, url: '' }
  const m = PARTS.exec(raw)
  if (!m) return { ok: false, reason: 'format' }
  const scheme = (m[1] ?? '').toLowerCase()
  if (scheme !== 'http' && scheme !== 'https') return { ok: false, reason: 'scheme' }
  const auth = splitAuthority(m[2] ?? '')
  if (!auth) return { ok: false, reason: 'host' }
  const query = m[4] ?? ''
  if (query !== '' && key !== 'tileUrl') return { ok: false, reason: 'query' }
  if (scheme === 'http' && (build === 'release' || !CLEARTEXT_HOSTS.includes(auth.host))) {
    return { ok: false, reason: 'cleartext' }
  }
  let path = m[3] ?? ''
  if (key !== 'tileUrl' && !path.endsWith('/')) path += '/'
  const authority = auth.port === '' ? auth.host : `${auth.host}:${auth.port}`
  return { ok: true, url: `${scheme}://${authority}${path}${query}` }
}
