// Who is signed in on this phone (architecture.md 5.2): the sign-in machine's state mirrored for the screens, the remembered
// address, and the account actions. Thin: the rules are in core/src/auth (SignInMachine, DeviceIdentity) and the work in
// lib/account/side.ts, which stage B attaches; an action taken before that waits for it (a link that opened the app).
import { computed, markRaw, ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import type { AccountInfo } from '@rocks/core/api'
import type { SignInState } from '@rocks/core/auth'
import { t } from '@rocks/core/text'
import { useServices } from '~/composables/useServices'
import { canWriteOwn } from '~/lib/account/access'
import type { AccountSide, DeviceView } from '~/lib/account/side'
import { useUiStore } from './ui'

export const useAccountStore = defineStore('account', () => {
  const { config } = useServices()
  const ui = useUiStore()

  /** A server address is set in this copy of the app. */
  const configured = ref((config?.serverUrl ?? '').trim() !== '')
  const state = shallowRef<SignInState>({ kind: 'idle' })
  const account = shallowRef<AccountInfo | null>(null)
  const signedIn = computed(() => account.value !== null)
  const email = computed(() => account.value?.email ?? null)
  /** The person may write their own things (decision I-25): the one rule, lib/account/access.ts `canWriteOwn`. */
  const canWrite = computed(() => canWriteOwn({ configured: configured.value, signedIn: signedIn.value }))
  /** Only decides whether a link to the review pages is shown. */
  const reviewer = computed(() => account.value?.reviewer ?? false)
  /** True once stage B has built the account side. */
  const ready = ref(false)
  /**
   * The server has photos switched on (E03's features.photos, photos.md 6.2). Every photo screen shows only while this is
   * true; with it false or never said, every screen is exactly as it was before photos.
   */
  const photosOn = ref(false)
  /**
   * The server has adding places switched on (E03's features.places, new-places.md 4.2). The ways in to Add a place show only
   * while this is true; with it false or never said, every screen is exactly as it was before.
   */
  const placesOn = ref(false)
  /**
   * The server has comments switched on (E03's features.comments, comments.md 4.2). The card's Comments section, Add a comment
   * and My reports' tabs show only while this is true; comments already on the phone stay either way.
   */
  const commentsOn = ref(false)
  /** A sign-in link opened in this app is being approved ("Signing you in…"); the machine itself reports it as sending. */
  const linking = ref(false)

  /**
   * Why the last sign-in link opened here did nothing, when this phone was signed in already and stayed so (a LinkOutcome
   * of core's SignInMachine). A signed-out phone has the same in the machine's own error state. The sign-in screen says it.
   */
  const linkProblem = ref<string | null>(null)

  let side: AccountSide | null = null
  let opened: (s: AccountSide) => void = () => undefined
  const attached = new Promise<AccountSide>((resolve) => {
    opened = resolve
  })
  /** Resolvers of requireSignIn waiting for the sign-in screen to finish. */
  let requests: ((ok: boolean) => void)[] = []
  /** A sign-out or a deletion the person asked for: the "you were signed out" notice is for the other kind. */
  let intended = false

  /** Stage B: follow this account side. */
  function attach(s: AccountSide): void {
    side = markRaw(s)
    s.signIn.subscribe((st) => {
      state.value = st
      if (st.kind === 'done') account.value = st.account
    })
    s.signIn.onAccountChange((prev, next) => {
      account.value = next
      if (prev !== null && next === null && !intended) ui.toast(t('error.signed_out'))
    })
    photosOn.value = s.photosEnabled()
    s.onPhotosChange((on) => (photosOn.value = on))
    placesOn.value = s.placesEnabled()
    s.onPlacesChange((on) => (placesOn.value = on))
    commentsOn.value = s.commentsEnabled()
    s.onCommentsChange((on) => (commentsOn.value = on))
    ready.value = true
    opened(s)
  }

  /** The side, waiting for stage B if it has not finished. */
  const whenReady = (): Promise<AccountSide> => attached
  /** The side or null (before stage B). */
  const current = (): AccountSide | null => side

  async function submit(address: string): Promise<void> {
    await (await whenReady()).signIn.submit(address)
  }
  async function stopWaiting(): Promise<void> {
    ;(await whenReady()).signIn.stopWaiting()
  }
  /**
   * A sign-in link opened in this app (already parsed to its token). True when the server answered the link: this phone
   * is signed in, or the link was no good here (spent, expired, or another phone's). False when the server could not be asked
   * (no connection), so the same link is worth another try.
   */
  async function openLink(token: string): Promise<boolean> {
    linking.value = true
    linkProblem.value = null
    try {
      const s = await whenReady()
      const outcome = await s.signIn.openLink(token)
      const refused = outcome === 'link_used_or_expired' || outcome === 'link_for_other_device'
      if (s.signIn.state().kind === 'done' && (refused || outcome === 'failed')) linkProblem.value = outcome
      return refused || (outcome !== 'failed' && s.signIn.state().kind === 'done')
    } finally {
      linking.value = false
    }
  }
  /** Before signing out: sends queued removals and says how many are still waiting (decision I-79). */
  async function sendRemovals(): Promise<number> {
    return (await whenReady()).sendRemovals()
  }
  async function signOut(): Promise<void> {
    const s = await whenReady()
    intended = true
    try {
      await s.signIn.signOut()
    } finally {
      intended = false
    }
  }

  const devices = async (): Promise<DeviceView[]> => (await whenReady()).devices()
  async function signOutDevice(d: Pick<DeviceView, 'id' | 'current'>): Promise<void> {
    const s = await whenReady()
    intended = true
    try {
      await s.signOutDevice(d.id, { current: d.current })
    } finally {
      intended = false
    }
  }
  const downloadData = async (): Promise<'shared' | 'saved' | 'cancelled'> => (await whenReady()).downloadData()
  const requestDeletion = async (): Promise<{ sent: boolean; expiresAt: string }> => (await whenReady()).requestDeletion()
  async function deleteAccount(code: string, o: { clearMarks: boolean }): Promise<void> {
    const s = await whenReady()
    intended = true
    try {
      await s.deleteAccount(code, o)
    } finally {
      intended = false
    }
  }

  // ---- requireSignIn (lib/account/access.ts) ----

  /** Called with the answer when the sign-in screen is left: true when the person is signed in. */
  function waitForSignInScreen(): Promise<boolean> {
    return new Promise((resolve) => {
      requests.push(resolve)
    })
  }
  function settleSignInRequests(): void {
    const ok = signedIn.value
    const waiting = requests
    requests = []
    for (const r of waiting) r(ok)
  }

  return {
    configured, state, account, signedIn, canWrite, email, reviewer, ready, linking, linkProblem, photosOn, placesOn, commentsOn,
    attach, whenReady, current, submit, stopWaiting, openLink, sendRemovals, signOut,
    devices, signOutDevice, downloadData, requestDeletion, deleteAccount,
    waitForSignInScreen, settleSignInRequests,
  }
})
