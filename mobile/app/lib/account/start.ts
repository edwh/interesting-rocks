// Stage B's account step (architecture.md 6.1 step 8): builds the account side over the open user database and the app's
// services, hands it to the stores, and starts it. The first paint never waits for this; a failure is logged by the boot
// sequence and the screens carry on signed out. The one file that knows both the stores and AccountSide.
import { watch } from 'vue'
import type { Pinia } from 'pinia'
import type { Services } from '@rocks/core/ports'
import { nativePlatform } from '~/lib/adapters/env'
import { hooks, type Delays } from '~/lib/testhooks'
import { useAccountStore } from '~/stores/account'
import { useConnectivityStore } from '~/stores/connectivity'
import { useDataStore } from '~/stores/data'
import { useMarksStore } from '~/stores/marks'
import { useSyncStore } from '~/stores/sync'
import { useUpgradeStore } from '~/stores/upgrade'
import { phoneLabel } from './label'
import { AccountSide } from './side'

export interface StartAccountOptions {
  services: Services
  pinia: Pinia
  delays: Delays
  /** The WebView's user agent, for the device label. */
  userAgent?: string
}

export async function startAccount(o: StartAccountOptions): Promise<AccountSide> {
  const { services, pinia } = o
  const data = useDataStore(pinia)
  const user = data.user
  if (user === null) throw new Error('the user database is not open')
  const marks = useMarksStore(pinia)
  const connectivity = useConnectivityStore(pinia)
  const sync = useSyncStore(pinia)
  const account = useAccountStore(pinia)
  const upgrade = useUpgradeStore(pinia)

  // Rows read again after a pull must not look like a person's change (that would send another sync for nothing).
  let reloading = false
  const label = phoneLabel(o.userAgent)
  const side = new AccountSide({
    services,
    user,
    registry: sync.registry,
    platform: nativePlatform(),
    ...(label !== undefined ? { label } : {}),
    delays: o.delays,
    onMarksChanged: async () => {
      reloading = true
      try {
        await marks.load()
      } finally {
        reloading = false
      }
    },
    onServerOk: () => connectivity.noteServerOk(),
    onServerFailure: (kind) => connectivity.noteServerFailure(kind),
    onUpgradeRequired: () => upgrade.refused(),
    ...(hooks()?.features?.photos !== undefined ? { forcePhotos: hooks()?.features?.photos } : {}),
    ...(hooks()?.features?.places !== undefined ? { forcePlaces: hooks()?.features?.places } : {}),
    ...(hooks()?.features?.comments !== undefined ? { forceComments: hooks()?.features?.comments } : {}),
    places: () => data.places,
  })
  // The rule (E53): asked now and when the app comes back, so a version that must update is told even if it sends nothing else.
  upgrade.attach(() => side.api.appVersion())
  sync.attach(side.engine)
  account.attach(side)
  // Each swap of the places (an update, a repair, a rollback): which added places the new data holds is worked out before
  // the stores read the new places, so a square pin never shows beside its public pin (new-places.md 3.4).
  data.addSwapHook((places) => side.syncPlacesOnMap(places))
  // A mark made or undone on this phone is sent (debounced, ignored while a retry is pending).
  watch(
    () => marks.revision,
    () => {
      if (!reloading) sync.trigger('enqueue')
    },
    { flush: 'sync' },
  )
  await side.start()
  return side
}
