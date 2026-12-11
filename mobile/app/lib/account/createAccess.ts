// The real AccountAccess (lib/account/access.ts): the stores' state, the typed server API that waits for stage B, the report
// outbox and the sync engine's registry, and requireSignIn over the router. Built once by plugins/boot.client.ts.
import { computed } from 'vue'
import type { ServerClient } from '@rocks/core/server'
import { createServerApi } from '@rocks/core/server'
import type { ServerApi } from '@rocks/core/server'
import { ROUTE } from '~/lib/routes'
import { useAccountStore } from '~/stores/account'
import { useSyncStore } from '~/stores/sync'
import type { AccountAccess } from './access'

export interface AccessDeps {
  account: ReturnType<typeof useAccountStore>
  sync: ReturnType<typeof useSyncStore>
  router: { push(to: { path: string; query?: Record<string, string> }): Promise<unknown> }
}

/** A ServerApi whose every call waits for stage B to build the real client, so a screen has an API from the first paint. */
function deferredApi(account: AccessDeps['account']): ServerApi {
  const client = {
    request: async <T>(o: Parameters<ServerClient['request']>[0]): Promise<T> => (await account.whenReady()).client.request<T>(o),
  }
  return createServerApi(client as unknown as ServerClient)
}

export function createAccountAccess(d: AccessDeps): AccountAccess {
  const { account, sync } = d
  const api = account.configured ? deferredApi(account) : null
  return {
    configured: computed(() => account.configured),
    signedIn: computed(() => account.signedIn),
    canWrite: computed(() => account.canWrite),
    email: computed(() => account.email),
    accountId: () => account.current()?.account()?.syncId ?? null,
    api,
    get outbox() {
      return account.current()?.outbox ?? null
    },
    photosOn: computed(() => account.photosOn),
    get photos() {
      return account.current()?.photos ?? null
    },
    placesOn: computed(() => account.placesOn),
    get places() {
      return account.current()?.places ?? null
    },
    commentsOn: computed(() => account.commentsOn),
    get comments() {
      return account.current()?.comments ?? null
    },
    sync: {
      registerJob: (job) => sync.register(job),
      trigger: (reason) => sync.trigger(reason),
      status: computed(() => sync.status),
    },
    async requireSignIn(reason) {
      if (!account.configured) return false
      if (account.signedIn) return true
      const done = account.waitForSignInScreen()
      await d.router.push({ path: ROUTE.SIGNIN, query: { for: reason } })
      return done
    },
  }
}
