<script setup lang="ts">
// S-14 Sign in, the container (ux.md, P): the account store's sign-in state through signInModel into SignInView, the clock for
// the Send again countdown, and the person's choices as store calls. Leaving goes out as `leave` (Done, Back, the no-server
// Back) and the privacy link as `privacy`; the route file navigates. Leaving answers any requireSignIn waiting on this screen.
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { Cancel } from '@rocks/core/ports'
import { useServices } from '~/composables/useServices'
import { useAccountStore } from '~/stores/account'
import { useConnectivityStore } from '~/stores/connectivity'
import { useUiStore } from '~/stores/ui'
import SignInView from './SignInView.vue'
import { signInView } from './signInModel'
import { askSignOut } from './signOut'

const emit = defineEmits<{ leave: []; privacy: [] }>()

const { clock, log } = useServices()
const account = useAccountStore()
const connectivity = useConnectivityStore()
const ui = useUiStore()

const typed = ref('')
const resending = ref(false)
const againSent = ref(false)
const now = ref(clock.now())
const waitingReports = ref(0)

const view = computed(() =>
  signInView({
    configured: account.configured,
    state: account.state,
    linking: account.linking,
    resending: resending.value,
    online: connectivity.online,
    now: now.value,
    typed: typed.value,
    linkProblem: account.linkProblem,
  }),
)

// The countdown on Send again: one tick a second while it runs, none otherwise.
let tick: Cancel | null = null
watch(
  () => view.value.mode === 'waiting' && view.value.againIn > 0,
  (counting) => {
    tick?.()
    tick = null
    now.value = clock.now()
    if (counting) tick = clock.every(1000, () => (now.value = clock.now()))
  },
  { immediate: true },
)

// "Your waiting reports are being sent" only when some are waiting as the sign-in finishes.
watch(
  () => account.state.kind === 'done',
  async (done) => {
    if (!done) return
    try {
      waitingReports.value = (await account.current()?.outbox.pendingCount()) ?? 0
    } catch {
      waitingReports.value = 0
    }
  },
  { immediate: true },
)
watch(
  () => account.state.kind,
  (k) => {
    if (k !== 'waiting' && k !== 'sending') againSent.value = false
  },
)

const fail = (what: string) => (e: unknown) => log.warn('signin', `${what} failed`, { error: e instanceof Error ? e.message : String(e) })

function submit(address: string): void {
  typed.value = address
  void account.submit(address).catch(fail('submit'))
}

async function again(): Promise<void> {
  const s = account.state
  if (s.kind !== 'waiting') return
  resending.value = true
  againSent.value = false
  try {
    await account.stopWaiting()
    await account.submit(s.email)
    againSent.value = account.state.kind === 'waiting'
  } catch (e) {
    fail('send again')(e)
  } finally {
    resending.value = false
  }
}

function change(): void {
  const s = account.state
  if (s.kind === 'waiting') typed.value = s.email
  void account.stopWaiting().catch(fail('change address'))
}

async function signOut(): Promise<void> {
  try {
    await askSignOut(ui, account)
  } catch (e) {
    fail('sign out')(e)
  }
}

/** The privacy notice is opened over this screen and Back returns here: that is not leaving it. */
let toPrivacy = false
function privacy(): void {
  toPrivacy = true
  emit('privacy')
}

onBeforeUnmount(() => {
  tick?.()
  if (toPrivacy) return
  account.linkProblem = null
  account.settleSignInRequests()
})
</script>

<template>
  <SignInView
    :mode="view.mode"
    :busy="view.busy"
    :expired="view.expired"
    :error="view.error"
    :address="view.address"
    :email="view.email"
    :code="view.code"
    :again-in="view.againIn"
    :again-sent="againSent"
    :waiting-reports="waitingReports"
    @submit="submit"
    @again="again"
    @change="change"
    @done="emit('leave')"
    @back="emit('leave')"
    @privacy="privacy"
    @sign-out="signOut"
  />
</template>
