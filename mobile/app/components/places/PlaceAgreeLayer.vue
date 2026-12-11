<script setup lang="ts">
// The agreement for places as a full layer (LAYER.AGREE with topic 'places', drawn through PhotoAgreeLayer): opened by the way
// in to Add a place before the first proposal and again when PLACE_AGREEMENT_VERSION rises (new-places.md section 2 step 3).
// "I agree" records it on the phone (ir.places.agreement: version and time) and answers with it, so pick mode opens next;
// "Not now", the back arrow and the Back button answer null, and nothing is made.
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { ownAgreement } from '@rocks/core/photos'
import { PLACE_AGREEMENT_PREF, makePlaceAgreement, type PlaceAgreement as Agreement } from '@rocks/core/proposals'
import { t } from '@rocks/core/text'
import FullLayer from '~/components/ui/FullLayer.vue'
import { useServices } from '~/composables/useServices'
import { useAccountAccess } from '~/lib/account/access'
import PlaceAgreement from './PlaceAgreement.vue'

const props = defineProps<{ onAnswer?: (a: Agreement | null) => void }>()
const emit = defineEmits<{ close: [] }>()
const { prefs, clock, config, log } = useServices()
const access = useAccountAccess()

const changed = ref(false)
const busy = ref(false)
let answered = false
const rulesUrl = config.serverUrl.trim() === '' ? null : `${config.serverUrl.replace(/\/+$/, '')}/rules`

onMounted(async () => {
  // the signed-in account's own agreement kept under an older version: the rules changed (another account's, or one of no
  // account, is no sign of that, review 4, A2)
  const kept = ownAgreement(await prefs.get<unknown>(PLACE_AGREEMENT_PREF, null), access.accountId())
  changed.value = typeof kept?.version === 'number'
})

function answer(a: Agreement | null): void {
  if (answered) return
  answered = true
  props.onAnswer?.(a)
}

async function agree(): Promise<void> {
  // recorded for the account signed in; with nobody signed in nothing is recorded (the ways in ask for sign-in first)
  const account = access.accountId()
  if (account === null) return
  const made = makePlaceAgreement(clock.now(), account)
  busy.value = true
  try {
    await prefs.set(PLACE_AGREEMENT_PREF, made)
    answer(made)
    emit('close')
  } catch (e) {
    log.warn('places', 'the agreement could not be kept', { error: String(e) })
  } finally {
    busy.value = false
  }
}
function later(): void {
  answer(null)
  emit('close')
}
onBeforeUnmount(() => answer(null))
</script>

<template>
  <FullLayer :title="t('place_agree.title')" testid="place-agree" @close="later">
    <PlaceAgreement :rules-url="rulesUrl" :changed="changed" :busy="busy" @agree="agree" @later="later" />
  </FullLayer>
</template>
