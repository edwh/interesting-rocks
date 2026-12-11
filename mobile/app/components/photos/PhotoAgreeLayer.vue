<script setup lang="ts">
// The agreement as a full layer (LAYER.AGREE) over Log a visit (photos.md section 2 step 2, section 8): opened by the first
// tap on "Take a photo" or "Choose from phone", and again when the agreement's version rises. "I agree" records it on the
// phone (ir.photos.agreement: version, time, name) and answers with it, so the camera or the picker opens next; "Not now",
// the back arrow and the Back button answer null, and nothing is added.
// One name for photos and comments (comments.md 2.3, decision I-49): the field is prefilled from either agreement, and "I agree"
// writes the name into the other agreement too when it exists (core agreeToPhotos, agreeToComments). Both are the signed-in
// account's: a record of another account, or of none, is neither prefilled from nor written into (review 4, A2).
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { AGREEMENT_PREF, ownAgreement, type PhotoAgreement as Agreement } from '@rocks/core/photos'
import { useAccountAccess } from '~/lib/account/access'
import { COMMENT_AGREEMENT_PREF, agreeToComments, agreeToPhotos, creditNamePrefill, type CommentAgreement } from '@rocks/core/comments'
import { t } from '@rocks/core/text'
import FullLayer from '~/components/ui/FullLayer.vue'
import { useServices } from '~/composables/useServices'
import type { PlaceAgreement } from '@rocks/core/proposals'
import PlaceAgreeLayer from '~/components/places/PlaceAgreeLayer.vue'
import PhotoAgreement from './PhotoAgreement.vue'

// The same layer kind carries the agreement for places (new-places.md section 2 step 3): `topic: 'places'` draws that one,
// with its own words and record, and nothing below runs for it. `topic: 'comments'` is the agreement for comments (ux.md
// S-27, comments.md 2.3): the comment_agree.* words, recorded as ir.comments.agreement.
type AnyAnswer = ((a: Agreement | null) => void) | ((a: PlaceAgreement | null) => void) | ((a: CommentAgreement | null) => void)
const props = defineProps<{ onAnswer?: AnyAnswer; topic?: 'photos' | 'places' | 'comments' }>()
const emit = defineEmits<{ close: [] }>()
const forPlaces = props.topic === 'places'
const forComments = props.topic === 'comments'
const placeAnswer = props.onAnswer as ((a: PlaceAgreement | null) => void) | undefined
const { prefs, clock, config, log } = useServices()
const access = useAccountAccess()

const name = ref('')
const changed = ref(false)
const busy = ref(false)
let answered = false
const rulesUrl = config.serverUrl.trim() === '' ? null : `${config.serverUrl.replace(/\/+$/, '')}/rules`

onMounted(async () => {
  if (forPlaces) return
  // Only the signed-in account's records count (review 4, A2): another account's, or one of no account, prefills nothing and
  // is no sign that the rules changed.
  const account = access.accountId()
  const photo = await prefs.get<unknown>(AGREEMENT_PREF, null)
  const comment = await prefs.get<unknown>(COMMENT_AGREEMENT_PREF, null)
  name.value = creditNamePrefill(photo, comment, account)
  // an agreement of this kind kept under an older version: the rules changed
  const own = ownAgreement(forComments ? comment : photo, account)
  changed.value = typeof own?.version === 'number'
})

function answer(a: Agreement | CommentAgreement | null): void {
  if (answered || forPlaces) return
  answered = true
  ;(props.onAnswer as ((x: Agreement | CommentAgreement | null) => void) | undefined)?.(a)
}

async function agree(credit: string): Promise<void> {
  // "I agree" is recorded for the account signed in; with nobody signed in nothing is recorded (the ways in ask for sign-in first)
  const account = access.accountId()
  if (account === null) return
  busy.value = true
  try {
    const made = forComments ? await agreeToComments(prefs, credit, clock.now(), account) : await agreeToPhotos(prefs, credit, clock.now(), account)
    if (!made.ok) return
    answer(made.agreement)
    emit('close')
  } catch (e) {
    log.warn(forComments ? 'comments' : 'photos', 'the agreement could not be kept', { error: String(e) })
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
  <FullLayer v-else :title="t(forComments ? 'comment_agree.title' : 'photo_agree.title')" :testid="forComments ? 'comment-agree' : 'photo-agree'" @close="later">
    <PhotoAgreement :name="name" :rules-url="rulesUrl" :changed="changed" :busy="busy" :topic="forComments ? 'comments' : 'photos'" @agree="agree" @later="later" />
  </FullLayer>
</template>
