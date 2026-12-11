// Helpers for the tests of the screens that read stores (the card layer, the photo viewer, Which way?, Your places): an
// app with every service a fake, a small places database in memory, the browse seam attached, and the marks store
// attached to an in-memory user store. Only tests import this file.
import { reactive } from 'vue'
import { FakeClock } from '@rocks/core/ports'
import type { LayerRow, PhotoRow, PlaceCard, PlaceRow, PlacesInfo, PlacesStore, UserStore } from '@rocks/core/ports'
import { PhotoOutbox } from '@rocks/core/photos'
import { MemoryPhotoFiles } from '~/lib/adapters/photoFiles/fake'
import { FakeUpload } from '~/lib/adapters/upload/fake'
import type { LatLon } from '@rocks/core/geo'
import type { Units } from '@rocks/core/format'
import { SERVICES_KEY } from '~/composables/useServices'
import { useBrowseStore } from '~/lib/list/browse'
import type { BrowseSource } from '~/lib/list/browse'
import { makeTestApp } from '~/lib/storeTestkit'
import { ACCOUNT_ACCESS_KEY } from '~/lib/account/access'
import { createAccountAccess } from '~/lib/account/createAccess'
import { fakeServerApi } from '~/lib/account/fake'
import { testConfig } from '~/lib/adapters/fakes'
import type { ServerApi } from '@rocks/core/server'
import { signInForTest } from '~/lib/account/testSignIn'
import { CommentOutbox } from '@rocks/core/comments'
import { openWasmDb } from '~/lib/adapters/storage/sqlWasm'
import { loadSqliteForTests } from '~/lib/adapters/storage/testing/loadSqlite'
import { openUserStore } from '~/lib/adapters/storage/user'
import { useAccountStore } from '~/stores/account'
import { useMarksStore } from '~/stores/marks'
import { useSyncStore } from '~/stores/sync'
import { FakeMarksUser } from './fake-marks-user'
import { NOW_MS, sampleCard, samplePhoto } from './testkit'

export const SAMPLE_LAYER_ROW: LayerRow = {
  idx: 1, key: 'sheepfolds', name: 'Sheepfolds', icon: 'fold', family: 'old', color: '#eb6834', ink: '#ffffff',
  description: 'Stone sheepfolds', source: 'osm', licence: 'ODbL', attribution: 'Wikidata (CC0); © OpenStreetMap contributors (ODbL)',
  fetched: '2026-12-01', curated: true, compact: false, defaultOn: true, defaultAccess: 0, placeCount: 1, tier1Count: 1, photoCount: 0,
  urlPrefixes: { 'wd-': 'https://www.wikidata.org/wiki/' }, kinds: { a: 'Stone sheepfold' },
}

/** The part of PlacesStore the place screens read, over a few cards. The rest throws if reached. */
export class FakePlacesDb {
  readonly cards = new Map<string, PlaceCard>()
  readonly aliasMap = new Map<string, string>()
  failWith: Error | null = null
  readonly info: PlacesInfo = {
    dataVersion: 'v1', dataDate: '2026-12-01', contentHash: 'x', schemaVersion: 1, photoBase: 'https://example.test/', layers: [SAMPLE_LAYER_ROW],
  }
  add(c: PlaceCard): this {
    this.cards.set(c.place.id, c)
    return this
  }
  remove(id: string): void {
    this.cards.delete(id)
  }
  asStore(): PlacesStore {
    const rows = (): PlaceRow[] => [...this.cards.values()].map((c) => c.place)
    const guard = (): void => {
      if (this.failWith) throw this.failWith
    }
    const store = {
      info: this.info,
      byId: async (id: string) => (guard(), this.cards.get(id)?.place ?? null),
      byIds: async (ids: readonly string[]) => (guard(), rows().filter((r) => ids.includes(r.id))),
      card: async (n: number) => (guard(), [...this.cards.values()].find((c) => c.place.n === n) ?? null),
      aliases: async (ids: readonly string[]) => new Map(ids.flatMap((i) => (this.aliasMap.has(i) ? [[i, this.aliasMap.get(i) as string] as [string, string]] : []))),
    }
    return new Proxy(store as unknown as PlacesStore, {
      get: (t, p) => (p in t ? (t as never)[p as never] : () => { throw new Error(`FakePlacesDb: ${String(p)} is not faked`) }),
    })
  }
}

export interface SourceState {
  units: Units
  position: LatLon | null
  online: boolean
  dataVersion: string
}

export function makeSource(db: FakePlacesDb, o: Partial<SourceState> = {}) {
  const state = reactive<SourceState>({ units: 'mi', position: null, online: true, dataVersion: 'v1', ...o }) as SourceState
  const moves: { point: LatLon; minZoom: number }[] = []
  const store = db.asStore()
  const source: BrowseSource = {
    places: () => store,
    layers: () => db.info.layers,
    units: () => state.units,
    position: () => state.position,
    view: () => ({ box: null, centre: null }),
    visited: () => new Map(),
    visitedByLayer: () => new Map(),
    wanted: () => new Set(),
    online: () => state.online,
    dataVersion: () => state.dataVersion,
    map: { flyTo: (point, minZoom) => moves.push({ point, minZoom }), fit: () => {} },
    siteUrl: () => 'https://edwh.github.io/interesting-rocks/',
  }
  return { state, source, moves }
}

/**
 * An app with all services faked, the clock at 9 December 2026, one place in the database and the marks attached.
 * Signed in unless `signedIn` is false (decision I-25: marks need it). The account access is the real one over the
 * account store, so the screens and the stores read the same rule; its sign-in screen is a stand-in that records the
 * reason and signs the person in unless `signInResult` is false.
 */
export async function makeContainerApp(
  o: {
    withPlace?: boolean
    online?: boolean
    signedIn?: boolean
    signInResult?: boolean
    configured?: boolean
    /** The server has photos on (photos.md): these answer E33 and E34; the server address is rocks.example.org. */
    photos?: Partial<ServerApi['photos']>
    /**
     * The server has comments on (comments.md): these answer E45 to E49; the server address is rocks.example.org, and the
     * person's own comments are kept by a comment outbox over a user database in memory.
     */
    comments?: Partial<ServerApi['comments']>
    /** With `photos`: the person's own photos are kept by a photo outbox over a user database in memory (for "Your photos"). */
    myPhotos?: boolean
  } = {},
) {
  const clock = new FakeClock({ nowMs: NOW_MS })
  const app = makeTestApp(o.photos || o.comments ? { clock, config: testConfig({ serverUrl: 'https://rocks.example.org/' }) } : { clock })
  const db = new FakePlacesDb()
  if (o.withPlace !== false) db.add(sampleCard({ photos: [samplePhoto(1), samplePhoto(2)] }))
  const src = makeSource(db, { online: o.online ?? true })
  useBrowseStore().attach(src.source)
  const user = new FakeMarksUser()
  const marks = useMarksStore()
  await marks.attach(user)
  const account = useAccountStore()
  account.configured = o.configured ?? true
  if (o.signedIn !== false) signInForTest(app.pinia)
  const signInScreens: string[] = []
  const access = createAccountAccess({
    account,
    sync: useSyncStore(),
    router: {
      push: async (to) => {
        signInScreens.push(to.query?.for ?? '')
        if (o.signInResult !== false) signInForTest(app.pinia)
        account.settleSignInRequests()
      },
    },
  })
  if (o.photos || o.comments) {
    ;(access as { api: ServerApi | null }).api = fakeServerApi({ ...(o.photos ? { photos: o.photos } : {}), ...(o.comments ? { comments: o.comments } : {}) })
  }
  if (o.photos) account.photosOn = true
  let comments: CommentOutbox | null = null
  if (o.comments) {
    const user = await openUserStore(openWasmDb(await loadSqliteForTests(), { strict: true }), NOW_MS)
    const quiet = { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined }
    comments = new CommentOutbox({ store: user, api: access.api!, clock, log: quiet, account: () => (account.signedIn ? 'acct-test' : null), enabled: () => account.commentsOn })
    Object.defineProperty(access, 'comments', { get: () => comments, configurable: true })
    account.commentsOn = true
  }
  let photos: PhotoOutbox | null = null
  let photoStore: UserStore | null = null
  if (o.photos && o.myPhotos) {
    photoStore = await openUserStore(openWasmDb(await loadSqliteForTests(), { strict: true }), NOW_MS)
    const quiet = { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined }
    photos = new PhotoOutbox({
      store: photoStore,
      files: new MemoryPhotoFiles(),
      upload: new FakeUpload(),
      api: access.api!,
      clock,
      log: quiet,
      account: () => (account.signedIn ? 'acct-test' : null),
      baseUrl: () => 'https://rocks.example.org/',
      token: async () => null,
      enabled: () => account.photosOn,
    })
    Object.defineProperty(access, 'photos', { get: () => photos, configurable: true })
  }
  const mountOptions = {
    global: { plugins: [app.pinia], provide: { [SERVICES_KEY as symbol]: app.services, [ACCOUNT_ACCESS_KEY as symbol]: access } },
    attachTo: document.body,
  }
  return { ...app, clock, db, user, marks, ...src, mountOptions, access, signInScreens, comments, photos, photoStore }
}

export type { PhotoRow }
