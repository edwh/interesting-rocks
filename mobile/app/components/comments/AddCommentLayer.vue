<script setup lang="ts">
// Add a comment as a full layer over the card (LAYER.COMMENT, ux.md S-27, comments.md section 2 steps 4 and 5): the container
// around AddCommentForm. The credit name is the agreement's (the shared name, decision I-49). Send checks the text as the
// server will (2 to 500 with a letter or digit, else "Write a little more."; a character or line count the server refuses,
// with its reason), makes the record with a new id, saves it through the comment outbox under the account signed in now
// (which sends it in the background), and closes onto the card, which scrolls to the new comment; the snackbar says it is
// saved. A record refused because the agreement changed asks for the agreement again and tries once more. Back or Close with
// anything typed asks comment_add.discard_*; there are no drafts. Nothing here logs what the person typed.
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { COMMENT_AGREEMENT_PREF, commentCharsLeft, commentTextProblem, keptName, type CommentAgreement } from '@rocks/core/comments'
import { todayLocal } from '@rocks/core/places'
import { newReportId, reasonWords } from '@rocks/core/reports'
import { t } from '@rocks/core/text'
import FullLayer from '~/components/ui/FullLayer.vue'
import { useServices } from '~/composables/useServices'
import { useAccountAccess } from '~/lib/account/access'
import { askCommentAgreement, discardCommentSpec, ensureCommentAgreement, focusComments, registerCommentGuard, type CommentPlace } from '~/lib/comments/addComment'
import { useConnectivityStore } from '~/stores/connectivity'
import { useUiStore } from '~/stores/ui'
import AddCommentForm from './AddCommentForm.vue'

const props = defineProps<{ placeId: string; place: CommentPlace; layerKey?: string }>()
const emit = defineEmits<{ close: [] }>()

const { clock, log, prefs } = useServices()
const access = useAccountAccess()
const ui = useUiStore()
const connectivity = useConnectivityStore()

const text = ref('')
const credit = ref('')
const busy = ref(false)
const short = ref(false)
const error = ref<string | null>(null)
/** Sent or thrown away: closing no longer asks. */
let finished = false

onMounted(async () => {
  // the signed-in account's name only: another account's agreement, or one of no account, shows none (review 4, A2)
  credit.value = keptName(await prefs.get<unknown>(COMMENT_AGREEMENT_PREF, null), access.accountId()) ?? ''
})
watch(text, () => {
  short.value = false
  error.value = null
})

const entered = (): boolean => !finished && text.value.trim() !== ''
async function onClose(): Promise<void> {
  if (entered() && (await ui.confirm(discardCommentSpec())) !== 'confirm') return
  finished = true
  emit('close')
}

async function save(agreement: CommentAgreement, retried: boolean): Promise<void> {
  const outbox = access.comments
  if (outbox === null) {
    error.value = t('error.unknown')
    return
  }
  const now = clock.now()
  const r = await outbox.add({
    id: newReportId(now, Math.random),
    place: { id: props.place.id, layer: props.place.layer, name: props.place.name, pos: props.place.pos },
    day: todayLocal(clock),
    text: text.value,
    credit: agreement.name,
    agreement: { version: agreement.version, atMs: agreement.atMs },
  })
  if (!r.ok) {
    // which rule refused it (a field name and a reason code, nothing the person wrote)
    log.info('comments', 'the comment was refused before saving', { field: r.field, reason: r.reason })
    if (r.reason === 'agreement_outdated' && !retried) {
      const again = await askCommentAgreement(ui, props.placeId)
      if (again !== null) await save(again, true)
      return
    }
    error.value = t('comment_add.err.invalid', { reason: reasonWords(r.reason) })
    return
  }
  finished = true
  emit('close')
  focusComments(props.placeId, r.clientId)
  ui.toast(connectivity.online && access.signedIn.value ? t('comment_add.saved') : t('comment_add.saved_offline'))
}

async function onSend(): Promise<void> {
  if (busy.value) return
  const problem = commentTextProblem(text.value)
  if (problem === 'bad_format' || (problem === 'bad_length' && commentCharsLeft(text.value) >= 0)) {
    short.value = true
    return
  }
  if (problem === 'bad_length') return
  if (problem !== null) {
    error.value = t('comment_add.err.invalid', { reason: reasonWords(problem) })
    return
  }
  busy.value = true
  error.value = null
  try {
    const agreement = await ensureCommentAgreement({ ui, prefs, access }, props.placeId)
    if (agreement !== null) {
      credit.value = agreement.name
      await save(agreement, false)
    }
  } catch (e) {
    log.warn('comments', 'the comment could not be saved', { error: e instanceof Error ? e.name : 'error' })
    error.value = t('error.unknown')
  } finally {
    busy.value = false
  }
}

let unguard: (() => void) | null = null
onMounted(() => {
  unguard = registerCommentGuard(entered)
})
onBeforeUnmount(() => unguard?.())
</script>

<template>
  <FullLayer :title="t('comment_add.title')" testid="comment-add" @close="onClose">
    <AddCommentForm v-model:text="text" :place-name="place.name" :credit="credit" :busy="busy" :short="short" :error="error" @send="onSend" />
  </FullLayer>
</template>
