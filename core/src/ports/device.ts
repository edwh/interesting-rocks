import type { Cancel } from './clock'
import type { PhotoData } from './upload'

export interface NetStatus {
  online: boolean
  type: 'wifi' | 'cellular' | 'ethernet' | 'none' | 'unknown'
}
export interface NetworkPort {
  status(): Promise<NetStatus>
  onChange(cb: (s: NetStatus) => void): Cancel
}

export type BuzzKind = 'tap' | 'success' | 'warning' | 'alert'
export interface HapticsPort {
  /** Never throws. */
  buzz(kind: BuzzKind): void
  setEnabled(on: boolean): void
}

export interface SharePort {
  /** `picture`: a JPEG that goes with the words. */
  share(o: { title?: string; text?: string; url?: string; picture?: PhotoData }): Promise<'shared' | 'cancelled' | 'unsupported'>
}

/** Paths are relative to the app's private data folder. */
export interface FilesPort {
  writeText(path: string, text: string, o?: { append?: boolean }): Promise<void>
  readText(path: string): Promise<string | null>
  remove(path: string): Promise<void>
  exportFile(o: { fileName: string; mime: string; text: string }): Promise<'shared' | 'saved' | 'cancelled'>
}

export interface AppLifePort {
  onForeground(cb: () => void): Cancel
  onBackground(cb: () => void): Cancel
  /** Android back button; the browser build never fires it. */
  onBack(cb: (e: { canGoBack: boolean }) => void): Cancel
  onUrlOpen(cb: (url: string) => void): Cancel
  launchUrl(): Promise<string | null>
  minimize(): Promise<void>
  info(): Promise<{ version: string; build: number; platform: 'android' | 'ios' | 'web' }>
}

export interface LinksPort {
  /** https:, mailto: and geo: only; anything else is refused and logged. */
  openExternal(url: string): Promise<void>
  directions(p: { lat: number; lon: number; name: string }): Promise<void>
}

export interface BeaconPort {
  emit(name: string, data?: Record<string, string | number | boolean>): void
}
