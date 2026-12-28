// The comment being written in the visit flow (ux.md S-27, comments.md section 2 steps 3 to 5): its text, and saving it. Saving
// checks the text as the server will (2 to 500 with a letter or digit, else "Please write a bit more."; a character or line
// count the server refuses, with its reason), asks for the agreement when there is none that holds, makes the record with a
// new id and saves it through the comment outbox under the account signed in now, which sends it in the background. A record
// refused because the agreement changed asks for the agreement again and tries once more. There are no drafts: the text lives
// only while the flow is open. Nothing here logs what the person typed.
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { COMMENT_AGREEMENT_PREF, commentCharsLeft, commentTextProblem, keptName, type CommentAgreement } from '@rocks/core/comments'
import { todayLocal } from '@rocks/core/places'
import type { MyCommentRow } from '@rocks/core/ports'
import { newReportId, reasonWords } from '@rocks/core/reports'
import { t } from '@rocks/core/text'
import { useServices } from '~/composables/useServices'
import { useAccountAccess } from '~/lib/account/access'
import { useConnectivityStore } from '~/stores/connectivity'
import { useUiStore } from '~/stores/ui'
import { askCommentAgreement, ensureCommentAgreement, type CommentPlace } from './addComment'

/** What the server says of a comment nobody is shown. */
const NOT_SHOWN = ['rejected', 'taken_down', 'removed', 'expired']

export function useAddComment(place: () => CommentPlace | null) {
  const { clock, log, prefs } = useServices()
  const access = useAccountAccess()
  const ui = useUiStore()
  const connectivity = useConnectivityStore()

  const text = ref('')
  const credit = ref('')
  const busy = ref(false)
  const short = ref(false)
  const error = ref<string | null>(null)
  /** What became of the comment just saved ("Comment saved. …"), or null. */
  const saved = ref<string | null>(null)
  /** The server has comments on, and this phone can keep one. */
  const on = computed(() => access.commentsOn.value && access.comments !== null)
  const typed = computed(() => text.value.trim() !== '')
  /** The person's comment on the place that is being edited ("Edit my visit"), or null for a new one. */
  const before = shallowRef<Pick<MyCommentRow, 'clientId' | 'text'> | null>(null)
  /** What is in the box is not what was sent: something to save. Taking every word out takes the comment away. */
  const changed = computed(() => text.value.trim() !== (before.value?.text ?? '').trim())

  onMounted(async () => {
    // the signed-in account's name only: another account's agreement, or one of no account, shows none (review 4, A2)
    credit.value = keptName(await prefs.get<unknown>(COMMENT_AGREEMENT_PREF, null), access.accountId()) ?? ''
  })
  watch(text, () => {
    short.value = false
    error.value = null
  })

  /** Puts the person's newest comment on the place in the box, one that was refused or taken down left out. */
  async function edit(placeId: string): Promise<void> {
    if (!on.value || access.comments === null) return
    const row = (await access.comments.forPlace(placeId)).find((r) => r.state !== 'failed' && r.text !== '' && !NOT_SHOWN.includes(r.serverState ?? ''))
    if (row === undefined) return
    before.value = { clientId: row.clientId, text: row.text }
    if (!typed.value) text.value = row.text
    if (row.credit !== '') credit.value = row.credit
  }

  async function save(p: CommentPlace, agreement: CommentAgreement, retried: boolean): Promise<boolean> {
    const outbox = access.comments
    if (outbox === null) return false
    const r = await outbox.add({
      id: newReportId(clock.now(), Math.random),
      place: p,
      day: todayLocal(clock),
      text: text.value,
      credit: agreement.name,
      agreement: { version: agreement.version, atMs: agreement.atMs },
    })
    if (r.ok) return true
    // which rule refused it (a field name and a reason code, nothing the person wrote)
    log.info('comments', 'the comment was refused before saving', { field: r.field, reason: r.reason })
    if (r.reason === 'agreement_outdated' && !retried) {
      const again = await askCommentAgreement(ui, p.id)
      return again !== null && save(p, again, true)
    }
    error.value = t('comment_add.err.invalid', { reason: reasonWords(r.reason) })
    return false
  }

  /**
   * Saves what is typed. True when there is nothing more to do: it is saved, or nothing was typed or changed. A comment
   * cannot be changed once sent (other people may be reading it, and it is checked): the new one goes, then the old one is
   * taken away.
   */
  async function send(): Promise<boolean> {
    if (!on.value || !changed.value) return true
    const old = before.value
    if (!typed.value) {
      if (old !== null) await access.comments?.remove(old.clientId)
      before.value = null
      return true
    }
    const p = place()
    if (busy.value || p === null) return false
    const problem = commentTextProblem(text.value)
    if (problem === 'bad_length' && commentCharsLeft(text.value) < 0) return false
    if (problem === 'bad_format' || problem === 'bad_length') {
      short.value = true
      return false
    }
    if (problem !== null) {
      error.value = t('comment_add.err.invalid', { reason: reasonWords(problem) })
      return false
    }
    busy.value = true
    error.value = null
    try {
      const agreement = await ensureCommentAgreement({ ui, prefs, access }, p.id)
      if (agreement === null) return false
      credit.value = agreement.name
      if (!(await save(p, agreement, false))) return false
      if (old !== null) await access.comments?.remove(old.clientId)
      before.value = null
      text.value = ''
      saved.value = connectivity.online && access.signedIn.value ? t('comment_add.saved') : t('comment_add.saved_offline')
      return true
    } catch (e) {
      log.warn('comments', 'the comment could not be saved', { error: e instanceof Error ? e.name : 'error' })
      error.value = t('error.unknown')
      return false
    } finally {
      busy.value = false
    }
  }

  return { on, text, credit, busy, short, error, saved, typed, changed, before, edit, send }
}
