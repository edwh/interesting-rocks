<script setup lang="ts">
// The agreement as a full layer (LAYER.AGREE) over Log a visit (photos.md section 2 step 2, section 8): opened by the first
// tap on "Take a photo" or "Choose from phone", and again when the agreement's version rises. "I agree" records it on the
// phone (ir.photos.agreement: version, time, name) and answers with it, so the camera or the picker opens next; "Not now",
// the back arrow and the Back button answer null, and nothing is added.
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { AGREEMENT_PREF, makeAgreement, type PhotoAgreement as Agreement } from '@rocks/core/photos'
import { t } from '@rocks/core/text'
import FullLayer from '~/components/ui/FullLayer.vue'
import { useServices } from '~/composables/useServices'
import type { PlaceAgreement } from '@rocks/core/proposals'
import PlaceAgreeLayer from '~/components/places/PlaceAgreeLayer.vue'
import PhotoAgreement from './PhotoAgreement.vue'

// The same layer kind carries the agreement for places (new-places.md section 2 step 3): `topic: 'places'` draws that one,
// with its own words and record, and nothing below runs for it.
const props = defineProps<{ onAnswer?: ((a: Agreement | null) => void) | ((a: PlaceAgreement | null) => void); topic?: 'photos' | 'places' }>()
const emit = defineEmits<{ close: [] }>()
const forPlaces = props.topic === 'places'
const placeAnswer = props.onAnswer as ((a: PlaceAgreement | null) => void) | undefined
const { prefs, clock, config, log } = useServices()

const name = ref('')
const changed = ref(false)
const busy = ref(false)
let answered = false
const rulesUrl = config.serverUrl.trim() === '' ? null : `${config.serverUrl.replace(/\/+$/, '')}/rules`

onMounted(async () => {
  if (forPlaces) return
  const kept = await prefs.get<{ version?: unknown; name?: unknown } | null>(AGREEMENT_PREF, null)
  if (typeof kept?.name === 'string') name.value = kept.name
  // an agreement kept under an older version: the rules changed
  changed.value = typeof kept?.version === 'number'
})

function answer(a: Agreement | null): void {
  if (answered || forPlaces) return
  answered = true
  props.onAnswer?.(a)
}

async function agree(credit: string): Promise<void> {
  const made = makeAgreement(credit, clock.now())
  if (!made.ok) return
  busy.value = true
  try {
    await prefs.set(AGREEMENT_PREF, made.agreement)
    answer(made.agreement)
    emit('close')
  } catch (e) {
    log.warn('photos', 'the agreement could not be kept', { error: String(e) })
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
  <PlaceAgreeLayer v-if="forPlaces" :on-answer="placeAnswer" @close="emit('close')" />
  <FullLayer v-else :title="t('photo_agree.title')" testid="photo-agree" @close="later">
    <PhotoAgreement :name="name" :rules-url="rulesUrl" :changed="changed" :busy="busy" @agree="agree" @later="later" />
  </FullLayer>
</template>
