// "Places on this phone" for this milestone (ux.md S-19): the status line read from the active data version, and
// "Check for updates" as a check only, following the Checking step of data.md D-DATA-25 (no address: NoSource;
// offline: says so; manifest fetched, judged by rules 1 to 4: Incompatible, UpToDate or Available; anything else:
// Failed with check-failed). Downloading and switching belong to the updater of a later milestone, which replaces
// this check when it lands.
import { evaluateManifest, parseManifest } from '@rocks/core/data'
import type { DataInstaller } from '@rocks/core/ports'
import type { CheckState } from './dataWords'

export interface PlacesStatus {
  count: number
  dataDate: string
  dataVersion: string
}

export async function readPlacesStatus(installer: DataInstaller): Promise<PlacesStatus | null> {
  try {
    const a = await installer.readActive()
    if (!a) return null
    return { count: a.current.places, dataDate: a.current.dataDate, dataVersion: a.current.dataVersion }
  } catch {
    return null
  }
}

export async function checkForNewPlaces(installer: DataInstaller, dataUrl: string, appVersion: string): Promise<CheckState> {
  if (dataUrl === '') return { kind: 'no_source' }
  try {
    if (!(await installer.network()).connected) return { kind: 'offline' }
    const r = await installer.fetchManifest(`${dataUrl}manifest.json`)
    if (r.status !== 200) return { kind: 'failed', code: 'check' }
    const parsed = parseManifest(r.text)
    if (!parsed.ok) return { kind: 'failed', code: 'check' }
    const active = await installer.readActive()
    const installed = active ? { dataDate: active.current.dataDate, revision: active.current.revision } : null
    const verdict = evaluateManifest(parsed.manifest, { appVersion, installed })
    if (verdict.kind === 'incompatible') return { kind: 'incompatible' }
    if (verdict.kind === 'not-newer') return { kind: 'latest' }
    return { kind: 'available', bytes: parsed.manifest.db.gzipBytes + parsed.manifest.points.gzipBytes }
  } catch {
    return { kind: 'failed', code: 'check' }
  }
}
