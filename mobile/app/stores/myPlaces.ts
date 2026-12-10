// The places the person added (new-places.md sections 2.6 and 3, ux.md S-08 and S-11): the rows of my_places the screens
// draw, read from the place outbox and read again whenever a row changes, the person signs in or out, or the server's
// switch changes. The square pins, the list's own rows, Your places' tab "Added by you" and the proposal's card all read
// this one copy. The screens bind it to the account side they were given (`bind`); with none, or no outbox yet, it holds
// nothing.
import { computed, inject, shallowRef, watch } from 'vue'
import { defineStore } from 'pinia'
import type { MyPlaceRow } from '@rocks/core/ports'
import { placeStatus, proposalIdOfPlace } from '@rocks/core/proposals'
import type { PlaceOutbox } from '@rocks/core/proposals'
import { SERVICES_KEY } from '~/composables/useServices'
import type { AccountAccess } from '~/lib/account/access'

export const useMyPlacesStore = defineStore('myPlaces', () => {
  const services = inject(SERVICES_KEY, null)
  let access: AccountAccess | null = null
  const rows = shallowRef<readonly MyPlaceRow[]>([])
  /** The rows have been read at least once. */
  const ready = shallowRef(false)
  let watched: PlaceOutbox | null = null
  let unsubscribe: (() => void) | null = null
  let stopWatch: (() => void) | null = null
  let seq = 0

  /** Reads the rows again. Safe to call often: the newest answer wins. */
  async function refresh(): Promise<void> {
    const outbox = access?.places ?? null
    if (outbox !== watched) {
      unsubscribe?.()
      unsubscribe = outbox === null ? null : outbox.subscribe(() => void refresh())
      watched = outbox
    }
    const mine = ++seq
    if (outbox === null) {
      rows.value = []
      return
    }
    try {
      const list = await outbox.mine()
      if (mine === seq) {
        rows.value = list
        ready.value = true
      }
    } catch (e) {
      services?.log.warn('places', 'the places added could not be read', { error: e instanceof Error ? e.name : 'error' })
    }
  }

  /** Follows this account side (the screens give the one they were given) and reads the rows. */
  function bind(a: AccountAccess | null): Promise<void> {
    if (a !== null && a !== access) {
      access = a
      stopWatch?.()
      stopWatch = watch([a.signedIn, a.placesOn], () => void refresh())
    }
    return refresh()
  }

  /** The rows drawn as square pins and merged into the list: not yet in the public data (section 3.4). */
  const squares = computed(() => rows.value.filter((r) => placeStatus(r)?.square === true))

  /** One own row by its client id, or by its place id (`ir-` and the client id). */
  function find(id: string): MyPlaceRow | null {
    const cid = proposalIdOfPlace(id) ?? id
    return rows.value.find((r) => r.clientId === cid) ?? null
  }

  return { rows, ready, squares, refresh, bind, find }
})
