import type { RuntimeConfig } from '../config/types'
import type { AdNetworkPort } from './adNetwork'
import type { AdsPort } from './ads'
import type { AlertsPort } from './alerts'
import type { CapturePort } from './capture'
import type { Clock } from './clock'
import type {
  AppLifePort,
  BeaconPort,
  FilesPort,
  HapticsPort,
  LinksPort,
  NetworkPort,
  SharePort,
} from './device'
import type { GeocoderPort } from './geocoder'
import type { HttpPort } from './http'
import type { DataInstaller } from './installer'
import type { AppLog } from './log'
import type { HeadingPort, PositionPort } from './position'
import type { Prefs, SecureStore } from './prefs'
import type { PointsStore, StorageFactory } from './storage'
import type { PhotoFilesPort, UploadPort } from './upload'

/**
 * Every port the app uses, built once by createServices (mobile/app/lib/services.ts) and reached in
 * components only through useServices().
 *
 * Deviation from architecture.md section 2: that list has `placesDb`, `userDb`, `points`, `installer`.
 * Opening a places database needs the active data version and must be repeated after an update, so Services
 * carries the `storage` factory and the data store (app-storage) holds the opened PlacesStore and UserStore.
 */
export interface Services {
  clock: Clock
  prefs: Prefs
  secure: SecureStore
  http: HttpPort
  position: PositionPort
  heading: HeadingPort
  network: NetworkPort
  haptics: HapticsPort
  share: SharePort
  files: FilesPort
  appLife: AppLifePort
  links: LinksPort
  alerts: AlertsPort
  /** The owner's list of advertisements (REQ-18). */
  ads: AdsPort
  /** The advertising network's banner (decision I-38): Android builds with Google's kit only; elsewhere it is absent. */
  adNetwork: AdNetworkPort
  geocoder: GeocoderPort
  /** The photo upload (photos.md section 3): Uppy's XHR upload in the WebView. */
  upload: UploadPort
  /** The phone's own copies of the person's photos (photos.md section 2 step 10). */
  photoFiles: PhotoFilesPort
  /** Taking or choosing a photo (photos.md sections 2 and 4): the camera plugin on a phone, a file input in the browser. */
  capture: CapturePort
  log: AppLog
  beacon: BeaconPort
  config: RuntimeConfig
  // storage ports (interfaces owned by data.md)
  storage: StorageFactory
  points: PointsStore
  installer: DataInstaller
}
