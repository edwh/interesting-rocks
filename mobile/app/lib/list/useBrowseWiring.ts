// The BrowseSource the sheets and the screens read (lib/list/browse.ts), made from the stores and attached for as long
// as the app frame stands. It used to be attached by the map page, but Your places and Credits are other routes that
// read it too, and the page goes while they are shown. Called once from the default layout.
import { computed, onScopeDispose } from 'vue'
import type { LatLon } from '@rocks/core/geo'
import { siteMapUrl } from '@rocks/core/links'
import { useServices } from '~/composables/useServices'
import { useConnectivityStore } from '~/stores/connectivity'
import { useDataStore } from '~/stores/data'
import { useLocationStore } from '~/stores/location'
import { useMapStore } from '~/stores/map'
import { useMarksStore } from '~/stores/marks'
import { useSettingsStore } from '~/stores/settings'
import { useBrowseStore } from './browse'
import { useDataAccess } from './dataAccess'
import { createBrowseSource } from './sources'

export function useBrowseWiring(): void {
  const { config } = useServices()
  const browse = useBrowseStore()
  const data = useDataAccess()
  const dataStore = useDataStore()
  const map = useMapStore()
  const marks = useMarksStore()
  const settings = useSettingsStore()
  const location = useLocationStore()
  const connectivity = useConnectivityStore()

  const position = computed<LatLon | null>(() => (location.fix === null ? null : [location.fix.lat, location.fix.lon]))
  browse.attach(
    createBrowseSource({
      data,
      layers: () => dataStore.layers,
      units: () => settings.units,
      position: () => position.value,
      view: () => ({ box: map.box, centre: map.centre }),
      visited: () => marks.visited,
      wanted: () => marks.wanted,
      online: () => connectivity.online,
      map: map.commands,
      // The website's map page: the share link and the list's file link to `<it>#<place id>` (AU-WIRE-02).
      siteUrl: () => siteMapUrl(config.websiteUrl),
    }),
  )
  onScopeDispose(() => browse.attach(null))
}
