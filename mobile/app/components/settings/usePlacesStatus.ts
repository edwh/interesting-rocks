// The status of the places on the phone for the Settings screens (count, date, version), read once from the
// active data version, and the check for new places. A composable over services.installer, so each screen asks
// the same way; the data store of a later milestone can take its place.
import { onMounted, ref, shallowRef } from 'vue'
import { useServices } from '~/composables/useServices'
import type { CheckState } from './dataWords'
import { checkForNewPlaces, readPlacesStatus } from './placesData'
import type { PlacesStatus } from './placesData'

export function usePlacesStatus() {
  const { installer, config, log } = useServices()
  const status = shallowRef<PlacesStatus | null>(null)
  const check = ref<CheckState>({ kind: 'idle' })

  /** Reads the active data version again (after the bundled places were put back). */
  async function refresh(): Promise<void> {
    status.value = await readPlacesStatus(installer)
  }
  onMounted(refresh)

  async function runCheck(): Promise<CheckState> {
    check.value = { kind: 'checking' }
    const r = await checkForNewPlaces(installer, config.dataUrl, config.version)
    check.value = r
    log.info('data', 'check for new places', { result: r.kind })
    return r
  }

  return { status, check, runCheck, refresh }
}
