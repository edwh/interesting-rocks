// Test support for the reports store and the screens that use it: an app with Pinia, the fake services and the fake account side
// provided, the user database open in the data store, and the fake report server behind the account side's API. No test code in
// the app itself.
import { createApp } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import type { Pinia } from 'pinia'
import type { Services, UserStore } from '@rocks/core/ports'
import { PhotoOutbox } from '@rocks/core/photos'
import { CommentOutbox } from '@rocks/core/comments'
import { PlaceOutbox } from '@rocks/core/proposals'
import { ReportOutbox } from '@rocks/core/reports'
import { SERVICES_KEY } from '~/composables/useServices'
import { ACCOUNT_ACCESS_KEY } from '~/lib/account/access'
import { createFakeAccountAccess } from '~/lib/account/fake'
import type { FakeAccountAccess } from '~/lib/account/fake'
import { fakeServices } from '~/lib/adapters/fakes'
import type { Fakes } from '~/lib/adapters/fakes'
import { openWasmDb } from '~/lib/adapters/storage/sqlWasm'
import { loadSqliteForTests } from '~/lib/adapters/storage/testing/loadSqlite'
import { openUserStore } from '~/lib/adapters/storage/user'
import { useDataStore } from '~/stores/data'
import { FakeReportServer, NOW } from './testkit'

export interface StoreEnv {
  pinia: Pinia
  services: Services
  fakes: Fakes
  access: FakeAccountAccess
  user: UserStore
  server: FakeReportServer
  /** Vue's `global` options for mounting a component in this environment. */
  global: { plugins: Pinia[]; provide: Record<symbol, unknown> }
}

export async function makeStoreEnv(o: { configured?: boolean; signedIn?: boolean; userOpen?: boolean; photos?: boolean; places?: boolean; comments?: boolean } = {}): Promise<StoreEnv> {
  const { services, fakes } = fakeServices({}, { serverUrl: o.configured === false ? '' : 'https://rocks.example.org/' })
  fakes.clock.advance(NOW)
  const user = await openUserStore(openWasmDb(await loadSqliteForTests(), { strict: true }), NOW)
  const server = new FakeReportServer(() => fakes.clock.now())
  const api = server.api()
  const log = { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined }
  // The outbox writes and sends under the signed-in account (decision I-36): one account here, named by the signed-in address.
  let who: () => string | null = () => null
  const access = createFakeAccountAccess({
    configured: o.configured ?? true,
    signedIn: o.signedIn ?? true,
    api: o.configured === false ? null : api,
    outbox: new ReportOutbox({ store: user, clock: fakes.clock, api, log, account: () => who() }),
  })
  who = () => (access.signedIn.value ? `acct-${access.email.value ?? 'a'}` : null)
  // Photos (photos.md): the outbox over the same database, the fake files and upload; on only when asked for.
  access.photos = new PhotoOutbox({
    store: user,
    files: fakes.photoFiles,
    upload: fakes.upload,
    api,
    clock: fakes.clock,
    log,
    account: () => who(),
    baseUrl: () => (o.configured === false ? null : 'https://rocks.example.org/'),
    token: async () => 'tok-1',
    enabled: () => access.photosOn.value,
  })
  access.photosOn.value = o.photos === true
  // Places the person adds (new-places.md section 3): the outbox over the same database; on only when asked for.
  access.places = new PlaceOutbox({
    store: user,
    api,
    clock: fakes.clock,
    log,
    account: () => who(),
    enabled: () => access.placesOn.value,
    trigger: () => access.sync.trigger('enqueue'),
  })
  access.placesOn.value = o.places === true
  // Comments the person writes (comments.md section 3): the outbox over the same database; on only when asked for.
  access.comments = new CommentOutbox({
    store: user,
    api,
    clock: fakes.clock,
    log,
    account: () => who(),
    enabled: () => access.commentsOn.value,
    trigger: () => access.sync.trigger('enqueue'),
  })
  access.commentsOn.value = o.comments === true
  // The phone holds the rows of the account the fake signs in as, as after its sign-in: signed out, its reports still show.
  await user.setSync('marks.account', `acct-${access.signedInAs}`)
  const app = createApp({ render: () => null })
  const pinia = createPinia()
  app.use(pinia)
  app.provide(SERVICES_KEY, services)
  app.provide(ACCOUNT_ACCESS_KEY, access)
  setActivePinia(pinia)
  if (o.userOpen !== false) useDataStore().user = user
  return { pinia, services, fakes, access, user, server, global: { plugins: [pinia], provide: { [SERVICES_KEY as symbol]: services, [ACCOUNT_ACCESS_KEY as symbol]: access } } }
}
