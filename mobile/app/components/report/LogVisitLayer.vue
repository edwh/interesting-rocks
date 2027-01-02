<script setup lang="ts">
// Log a visit (ux.md S-12), the layer LAYER.LOG: the container around LogVisitForm. It opens the place's draft (kept per place
// in the user database, so nothing written is lost when the layer closes, the app stops or the person is signed out), keeps
// it as it changes, works out presence from the latest fix, adds the fix itself to a found or not-found report unless the
// person switched that off (decision I-31, REQ-14), and sends with one tap
// through the reports store. With `flow: 'edit'` it is "Edit my visit" (S-12b): the visit's day, photos, comment and report on one
// page, already filled in, and Save sends only what has changed. Signed out, the report is saved and the person is asked to sign in (requireSignIn); with no
// connection or no server it is saved and sent later by the sync engine. Opened by lib/reports/openLog.ts.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { LAYER } from '@rocks/core/nav'
import { isValidVisitDay, todayLocal } from '@rocks/core/places'
import { derivePresence, reportFix, type PresenceFix } from '@rocks/core/reports'
import { t } from '@rocks/core/text'
import type { Presence, ReportFix } from '@rocks/core/api'
import FullLayer from '~/components/ui/FullLayer.vue'
import { useServices } from '~/composables/useServices'
import { useAccountAccess } from '~/lib/account/access'
import { useCardData } from '~/lib/place/useCardData'
import type { DraftState, KeptDraftPhoto } from '~/lib/reports/drafts'
import type { SubmitOutcome, VisitEdit } from '~/lib/reports/service'
import { afterSubmit, proposePosition, type Proposed } from '~/lib/reports/logFlow'
import { dateBounds, isEntered } from '~/lib/reports/logModel'
import { leaveEditSpec, registerLogGuard, type LogPlace } from '~/lib/reports/openLog'
import { discardCommentSpec } from '~/lib/comments/addComment'
import { useAddComment } from '~/lib/comments/useAddComment'
import { useConnectivityStore } from '~/stores/connectivity'
import { useDataStore } from '~/stores/data'
import { useLocationStore } from '~/stores/location'
import { useMarksStore } from '~/stores/marks'
import { useReportsStore } from '~/stores/reports'
import { useSettingsStore } from '~/stores/settings'
import { discardGuard, useUiStore, type DialogAnswer } from '~/stores/ui'
import LogVisitForm from './LogVisitForm.vue'
import CommentField from '~/components/comments/CommentField.vue'
import LogPhotos from '~/components/photos/LogPhotos.vue'
import { photoStatus, type PhotoAgreement } from '@rocks/core/photos'
import { photoFileName, type CaptureSource } from '@rocks/core/ports'
import { capturePhoto, type DraftPhoto } from '~/lib/photos/captureFlow'
import { MAX_LOG_PHOTOS, ensureAgreement, handOverPhotos, keptAgreement, photoLine, type LogPhotoView } from '~/lib/photos/logPhotos'
import type { PhotoHandOver } from '~/lib/reports/service'
import { fmtDate } from '@rocks/core/format'
import { draftOf, emptyDraft, sameDraft, setOutcome } from '@rocks/core/reports'
import Icon from '~/components/ui/Icon.vue'

const props = defineProps<{ placeId?: string; layerKey?: string; origin?: 'sheet' | 'notification'; place?: LogPlace; flow?: 'report' | 'visit' | 'edit' }>()
const emit = defineEmits<{ close: [] }>()

/** What the server says of a photo that shows nowhere. */
const NOT_USED = ['rejected', 'taken_down', 'removed', 'expired']

const id = computed(() => props.placeId ?? props.layerKey ?? '')
const { clock, log, alerts, prefs, capture, photoFiles } = useServices()
const access = useAccountAccess()
const reports = useReportsStore()
const ui = useUiStore()
const location = useLocationStore()
const marks = useMarksStore()
const settings = useSettingsStore()
const connectivity = useConnectivityStore()
const data = useDataStore()
const card = useCardData(() => id.value)

/** The place: as the opener gave it, else read from the places database. */
const place = computed<LogPlace | null>(() => {
  if (props.place) return props.place
  const tg = card.target.value
  if (tg === null) return null
  const p: LogPlace = { id: id.value, layer: tg.layerKey, name: tg.name, pos: [tg.lat5 / 1e5, tg.lon5 / 1e5], approx: tg.approx }
  if (data.dataVersion !== '') p.dataVersion = data.dataVersion
  return p
})

const today = ref(todayLocal(clock))
const state = shallowRef<DraftState | null>(null)
const busy = ref(false)
const error = ref<string | null>(null)
const positionMessage = ref<string | null>(null)
/** Sent or saved: closing no longer asks. */
let finished = false

// ---- the draft: opened once the place is known, kept on every change (in order) ----
let saving: Promise<void> = Promise.resolve()
const keep = (run: () => Promise<void>): Promise<void> => {
  saving = saving.then(run).catch((e: unknown) => log.warn('reports', 'the draft could not be kept', { error: String(e) }))
  return saving
}

async function open(p: LogPlace): Promise<void> {
  if (state.value !== null) return
  try {
    await reports.start()
    const { approx: _approx, ...snap } = p
    void _approx
    if (editing.value) {
      const e = await reports.openEdit(snap, visitDay())
      sent.value = e.sent
      state.value = asVisit(e.state)
      await Promise.all([loadOwnPhotos(), comment.edit(p.id)])
    } else {
      const opened = await reports.openDraft(snap, today.value)
      state.value = visit.value ? asVisit(opened) : opened
    }
    await restorePhotos()
    await loadSendFix()
  } catch (e) {
    log.warn('reports', 'the draft could not be opened', { error: String(e) })
    error.value = t('error.unknown')
  }
}
watch(place, (p) => {
  if (p !== null) void open(p)
}, { immediate: true })

function onChange(next: DraftState): void {
  state.value = next
  error.value = null
  void persist()
}
/**
 * Keeps the draft as it is now, with its photos named (decision of build step 9: "Keep for later" keeps them). Resolves once it
 * is kept. Nothing once Save has written the report (`finished`): the draft that keeps its photos stands in its place.
 */
function persist(): Promise<void> {
  const s = state.value
  if (s === null || finished) return Promise.resolve()
  const kept = withPhotos(s)
  const photos = (kept.photos?.length ?? 0) > 0
  // An edit is kept only for the sake of its new photos, whose files have to be named: the rest is as it was sent.
  return keep(() => reports.saveDraft(kept, photos || (!editing.value && isEntered(kept.draft))))
}
const entered = (): boolean => !finished && state.value !== null && (isEntered(state.value.draft) || draftPhotos.value.length > 0)

// ---- photos (photos.md section 2): only while the server has them switched on ----
const photosOn = computed(() => access.photosOn.value)
const draftPhotos = shallowRef<DraftPhoto[]>([])
const photoUrls = new Map<string, string>()
const tooMany = ref(false)
const capturing = ref(false)
const canMakeUrls = (): boolean => typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
const photoViews = computed<LogPhotoView[]>(() =>
  draftPhotos.value.map((p) => ({ id: p.id, src: photoUrls.get(p.id) ?? null, line: photoLine(p), hasPos: p.pos !== null, send: p.send })),
)

// A visit log put aside with "Keep for later" keeps its photos: each is written to the app's own photo files when it is added
// (PhotoFilesPort, named as the photo outbox will name it) and named in the draft, read back when the draft opens again,
// deleted when the draft is discarded, and handed to the photo outbox on Save report (which keeps the same file).
// `restored` says the draft's photos have been read into the row; until then the draft's list is kept as it is.
let restored = false
const keptOf = (p: DraftPhoto): KeptDraftPhoto => ({ id: p.id, source: p.source, width: p.width, height: p.height, pos: p.pos, send: p.send, takenDay: p.takenDay, file: photoFileName(p.id) })
function withPhotos(s: DraftState): DraftState {
  if (!restored) return s
  const { photos: _old, ...rest } = s
  void _old
  return draftPhotos.value.length === 0 ? rest : { ...rest, photos: draftPhotos.value.map(keptOf) }
}
async function restorePhotos(): Promise<void> {
  const s = state.value
  if (s === null || restored || !photosOn.value) return
  restored = true
  const out: DraftPhoto[] = []
  for (const k of (Array.isArray(s.photos) ? s.photos : []).slice(0, MAX_LOG_PHOTOS)) {
    try {
      const data = await photoFiles.read(k.file)
      if (data === null) continue
      out.push({ id: k.id, source: k.source, data, width: k.width, height: k.height, pos: k.pos, send: k.send, takenDay: k.takenDay })
      if (canMakeUrls()) photoUrls.set(k.id, URL.createObjectURL(data instanceof Blob ? data : new Blob([await data.arrayBuffer()])))
    } catch (e) {
      log.warn('photos', 'a photo of a kept visit log could not be read', { error: e instanceof Error ? e.name : 'error' })
    }
  }
  if (out.length > 0) draftPhotos.value = [...out, ...draftPhotos.value].slice(0, MAX_LOG_PHOTOS)
}
// photos switched on after the sheet opened: the draft's photos are read then
watch(photosOn, (on) => {
  if (on) void restorePhotos()
})
async function forgetPhotoFiles(): Promise<void> {
  const names = new Set([...draftPhotos.value.map((p) => photoFileName(p.id)), ...(state.value?.photos ?? []).map((k) => k.file)])
  for (const n of names) await photoFiles.remove(n).catch((e: unknown) => log.warn('photos', 'a photo file could not be deleted', { error: String(e) }))
}

function openAgreement(): Promise<PhotoAgreement | null> {
  return new Promise((resolve) => ui.openLayer(LAYER.AGREE, { key: id.value, props: { onAnswer: resolve } }))
}

async function addPhoto(source: CaptureSource): Promise<void> {
  const s = state.value
  if (s === null || capturing.value) return
  if (ownPhotos.value.length + draftPhotos.value.length >= MAX_LOG_PHOTOS) {
    tooMany.value = true
    return
  }
  capturing.value = true
  try {
    if ((await ensureAgreement(prefs, access.accountId(), openAgreement)) === null) return
    mockFix.value = await readMock()
    // the photo's id from the clock corrected by the server's offset, as the report's (review 4, A1 c)
    const pid = await reports.newId()
    const p = await capturePhoto(source, {
      capture,
      confirm: (spec) => ui.confirm(spec),
      toast: (text) => void ui.toast(text),
      openSettings: () => alerts.openSettings({ target: 'app' }),
      fix: () => ({ fix: latestFix(), permission: location.permission }),
      now: () => clock.now(),
      newId: () => pid,
      sendDefault: sendFix.value,
      takenDay: s.day,
      log,
    })
    if (p === null) return
    if (canMakeUrls()) photoUrls.set(p.id, URL.createObjectURL(p.data instanceof Blob ? p.data : new Blob([await p.data.arrayBuffer()])))
    // The kept draft names the photo before its file is written (review 4, A1): a file is never on the phone unnamed, so the
    // start-up sweep cannot take it whenever the app is stopped. A name whose file never came is skipped when read back.
    await restorePhotos()
    draftPhotos.value = [...draftPhotos.value, p]
    await persist()
    try {
      await photoFiles.write(photoFileName(p.id), p.data)
    } catch (e) {
      log.warn('photos', 'a photo of the visit log could not be kept on the phone', { error: e instanceof Error ? e.name : 'error' })
    }
  } catch (e) {
    log.warn('photos', 'a photo could not be added', { error: String(e) })
    ui.toast(t('photo.read_failed'))
  } finally {
    capturing.value = false
  }
}
function dropPhotoUrl(pid: string): void {
  const u = photoUrls.get(pid)
  if (u !== undefined && canMakeUrls()) URL.revokeObjectURL(u)
  photoUrls.delete(pid)
}
function removePhoto(pid: string): void {
  if (ownPhotos.value.some((p) => p.id === pid)) {
    // One already sent: it goes when the person saves.
    takenOut.value = [...takenOut.value, pid]
    ownPhotos.value = ownPhotos.value.filter((p) => p.id !== pid)
    tooMany.value = false
    return
  }
  dropPhotoUrl(pid)
  draftPhotos.value = draftPhotos.value.filter((p) => p.id !== pid)
  tooMany.value = false
  // the draft stops naming it first, then its file goes
  void persist().then(() => photoFiles.remove(photoFileName(pid))).catch((e: unknown) => log.warn('photos', 'a photo file could not be deleted', { error: String(e) }))
}
function setPhotoSend(pid: string, on: boolean): void {
  draftPhotos.value = draftPhotos.value.map((p) => (p.id === pid ? { ...p, send: on } : p))
  void persist()
}

// ---- the photos the visit already has (S-12b) ----
const ownPhotos = shallowRef<LogPhotoView[]>([])
/** The ids of those the person has taken out since the page opened. */
const takenOut = ref<string[]>([])
async function loadOwnPhotos(): Promise<void> {
  const photos = access.photos
  if (photos === null || !photosOn.value) return
  const rows = (await photos.mine({ placeId: id.value })).filter((r) => r.state !== 'failed' && !NOT_USED.includes(r.serverState ?? ''))
  const out: LogPhotoView[] = []
  for (const r of rows.slice(0, MAX_LOG_PHOTOS)) {
    const d = await photos.picture(r).catch(() => null)
    if (d !== null && canMakeUrls()) photoUrls.set(r.clientId, URL.createObjectURL(d instanceof Blob ? d : new Blob([await d.arrayBuffer()])))
    const word = photoStatus(r)?.word
    out.push({ id: r.clientId, src: photoUrls.get(r.clientId) ?? null, line: word === undefined ? '' : t(word.key, word.params), hasPos: false, send: false })
  }
  ownPhotos.value = out.reverse()
}

/**
 * Save report's photos (photos.md section 2 step 1; review 4, A1): the hand-over the reports service calls once the report is
 * written, and before the kept draft that names the photos is let go; the photos it could not queue stay in that draft. The
 * agreement of the account signed in is asked for then when that account has none that holds (another account agreed since,
 * or the rules changed); "Not now" keeps the photos with the visit.
 */
const photoHandOver: PhotoHandOver = async (d, reportId) => {
  const account = access.accountId()
  let agreement = await keptAgreement(prefs, account)
  if (agreement === null && photosOn.value && access.photos !== null) {
    const answer = await openAgreement()
    agreement = answer !== null && answer.account === account ? answer : null
  }
  return handOverPhotos({ outbox: access.photos, on: photosOn.value, agreement, files: photoFiles, memory: (pid) => draftPhotos.value.find((p) => p.id === pid)?.data ?? null, log }, d, reportId)
}
function forgetSheetPhotos(): void {
  for (const p of draftPhotos.value) dropPhotoUrl(p.id)
  draftPhotos.value = []
}

// ---- presence, from the latest fix; and the fix itself by the same rule (decision I-31) ----
// A position from a mock-location app never makes presence or a fix (api.md 8.0.2 step 2, 8.0.4). Only Android can tell: the
// alerts plugin reads its flag on the phone's newest fix. Anything else, or a failed read, is unknown, treated as real.
const mockFix = ref(false)
async function readMock(): Promise<boolean> {
  try {
    return (await alerts.lastFixMock()).mock === true
  } catch {
    return false
  }
}
watch(
  () => location.fix,
  () => {
    void readMock().then((m) => (mockFix.value = m))
  },
  { immediate: true },
)
function latestFix(): PresenceFix | null {
  const f = location.fix
  return f === null ? null : { lat: f.lat, lon: f.lon, accuracyM: f.accuracyM, atMs: f.atMs, mock: mockFix.value }
}
function presenceAt(nowMs: number): Presence {
  const p = place.value
  const s = state.value
  if (p === null || s === null) return { band: 'unknown' }
  return derivePresence(latestFix(), { lat: p.pos[0], lon: p.pos[1], approximate: p.approx }, { nowMs, dayIsToday: s.day === today.value, permission: location.permission })
}
/** The phone's position as a report written now would carry it, or null (api.md 8.0.4). */
function fixAt(nowMs: number): ReportFix | null {
  const s = state.value
  if (s === null) return null
  return reportFix(latestFix(), { nowMs, dayIsToday: s.day === today.value, permission: location.permission })
}
const presence = computed(() => presenceAt(clock.now()))
const fixNow = computed(() => fixAt(clock.now()))

// The switch "Send my phone's position with this report": on unless the person turned it off, kept for the next report.
const sendFix = ref(true)
async function loadSendFix(): Promise<void> {
  try {
    sendFix.value = await reports.sendFix()
  } catch (e) {
    log.warn('reports', 'the position switch could not be read', { error: String(e) })
  }
}
function onSendFix(on: boolean): void {
  sendFix.value = on
  void reports.setSendFix(on).catch((e: unknown) => log.warn('reports', 'the position switch could not be kept', { error: String(e) }))
}
const finding = computed(() => location.permission === 'granted' && location.fix === null)

let startedHere = false
async function watchPosition(ask: boolean): Promise<void> {
  await location.refreshPermission()
  if (ask && location.permission === 'prompt') {
    // On an iPhone the phone's own question comes at once (I-100).
    const a = location.asksPlainly() ? 'confirm' : await ui.confirm({ title: t('loc.explain_title'), body: t('loc.explain_body'), confirmLabel: t('loc.explain_allow'), cancelLabel: t('loc.explain_later') })
    if (a === 'confirm') await location.request()
  } else if (ask && location.permission === 'denied') {
    await ui.confirm({ title: t('loc.denied_title'), body: t('loc.denied_body'), confirmLabel: t('common.ok'), cancelLabel: t('common.cancel') })
  }
  if (location.permission === 'granted' && !location.watching) {
    location.start()
    startedHere = true
  }
}

// ---- a corrected position ----
async function propose(p: Proposed): Promise<void> {
  const s = state.value
  const pl = place.value
  if (s === null || pl === null) return
  const r = await proposePosition(s.draft, pl.pos, p, {
    units: settings.units,
    confirmFar: async (distance) =>
      (await ui.confirm({
        title: t('log.position.far_title'),
        body: t('log.position.far_body', { distance }),
        confirmLabel: t('log.position.far_yes'),
        cancelLabel: t('log.position.far_no'),
      })) === 'confirm',
  })
  if (r.kind === 'set') {
    positionMessage.value = null
    onChange({ ...(state.value ?? s), draft: r.draft })
  } else if (r.kind === 'refused') {
    positionMessage.value = r.message
  }
}
function useMine(): void {
  const f = location.fix
  if (f === null) {
    positionMessage.value = t('log.pos.finding')
    void watchPosition(true)
    return
  }
  void propose({ lat: f.lat, lon: f.lon, method: 'gps', accuracyM: f.accuracyM })
}
function pick(): void {
  const pl = place.value
  if (pl === null) return
  ui.openLayer(LAYER.PICK, { key: id.value, props: { placeId: id.value, name: pl.name, placePos: pl.pos, onPicked: (p: Proposed) => void propose(p) } })
}
// (while pick mode is open this layer steps aside: hidden by the layer host, the map let go by useModalFocus; review 7)

// ---- the visit flow (decision I-70): Mark as visited, then photos and a comment, then more info, each with Skip ----
const editing = computed(() => props.flow === 'edit')
const visit = computed(() => props.flow === 'visit' || editing.value)
/** The comment written with the visit (ux.md S-27): saved when the person goes on, in its own outbox, not in the report. */
const comment = useAddComment(() => {
  const p = place.value
  return p === null ? null : { id: p.id, layer: p.layer, name: p.name, pos: p.pos }
})
const unsaidComment = (): boolean => visit.value && !editing.value && !finished && comment.on.value && comment.typed.value
/** The visit's day: the mark's, else today. */
const visitDay = (): string => marks.visited.get(id.value)?.on ?? today.value
/** The draft as the visit flow sends it: found, on the mark's day; "also mark it visited" is not needed. */
function asVisit(s: DraftState): DraftState {
  const draft = s.draft.outcome === 'found' ? s.draft : setOutcome(s.draft, 'found').draft
  return { ...s, draft, day: visitDay(), alsoVisited: false }
}
/** The report the visit has now, as this phone sent it; null for none here. */
const sent = shallowRef<VisitEdit['sent']>(null)
/** What the visit said when the page was opened. */
const before = computed(() => (sent.value === null ? setOutcome(emptyDraft(), 'found').draft : draftOf(sent.value.report)))
/** The person has changed the report's part of the visit, or its day (a report cannot be of a visit over a year ago). */
const reportChanged = (s: DraftState): boolean =>
  !sameDraft(s.draft, before.value) || (sent.value !== null && s.day !== sent.value.report.day && s.day >= dateBounds(today.value).min)
/** Something on the edit page is not saved yet. */
const edited = (): boolean => {
  const s = state.value
  if (!editing.value || finished || s === null) return false
  return comment.changed.value || takenOut.value.length > 0 || draftPhotos.value.length > 0 || s.day !== visitDay() || reportChanged(s)
}
function pickDay(e: Event): void {
  const v = (e.target as HTMLInputElement).value
  const s = state.value
  if (s !== null && isValidVisitDay(v, today.value)) onChange({ ...s, day: v })
}
/** "Remove this visit": the mark comes off, with Undo, and the page closes. */
async function removeVisit(): Promise<void> {
  const was = marks.visited.get(id.value)
  if (!(await marks.clearVisited(id.value))) return
  await throwAway()
  emit('close')
  ui.toast(t('card.visit.removed'), { label: t('card.visit.undo'), run: () => void (was && marks.markVisited(was.snap, was.on)) })
}
/** The page is left without saving: its new photos and its kept draft go. */
async function throwAway(): Promise<void> {
  finished = true
  await keep(async () => {
    await forgetPhotoFiles()
    await reports.dropDraft(id.value)
  })
}
const step = ref<'first' | 'info'>('first')
/** The step shown: photos and a comment only while the server has one of them on. */
const shownStep = computed<'first' | 'info'>(() => (step.value === 'first' && (photosOn.value || comment.on.value) ? 'first' : 'info'))
/** Next or Skip: the comment is saved first (the agreement may come before it), and the person stays while it cannot be. */
async function onNext(): Promise<void> {
  if (!(await comment.send())) return
  const page = firstStep.value?.parentElement
  step.value = 'info'
  await nextTick()
  // The same page holds both steps: it starts again at its top, however far down the first one was.
  if (page) page.scrollTop = 0
}
const firstStep = ref<HTMLElement | null>(null)
/** Share your visit (ux.md S-29), from the note that the visit is saved. */
function shareVisit(): void {
  ui.openLayer(LAYER.SHARE, { key: id.value, props: { placeId: id.value } })
}
/** The person has seen the info step, where the phone's position and its switch are shown: only then is the fix sent. */
const sawInfo = ref(false)
watch(shownStep, (st) => {
  if (st === 'info') sawInfo.value = true
}, { immediate: true })
const doneText = computed(() => {
  const day = visitDay()
  return day === today.value ? t('visit.done_today') : t('visit.done_on', { date: fmtDate(day, 'long') })
})

// ---- sending ----
const send = computed(() => ({ configured: access.configured.value, signedIn: access.signedIn.value, online: connectivity.online }))

async function markVisited(s: DraftState): Promise<void> {
  const pl = place.value
  if (pl === null || s.draft.outcome !== 'found' || !s.alsoVisited || marks.visited.has(pl.id)) return
  try {
    await marks.markVisited({ placeId: pl.id, name: pl.name, layer: pl.layer, lat5: Math.round(pl.pos[0] * 1e5), lon5: Math.round(pl.pos[1] * 1e5) }, s.day)
  } catch (e) {
    log.warn('reports', 'the visit could not be marked', { error: String(e) })
  }
}

async function signInThenSend(reportId: string): Promise<void> {
  const a = await ui.confirm({
    title: t('log.saved_signin_title'),
    body: t('log.saved_signin_body'),
    confirmLabel: t('log.saved_signin_go'),
    cancelLabel: t('log.saved_signin_later'),
  })
  if (a !== 'confirm' || !(await access.requireSignIn('report'))) return
  const after = afterSubmit(await reports.attempt(reportId))
  const words = after.toast ?? after.error
  if (words !== null) ui.toast(words)
}

const form = ref<InstanceType<typeof LogVisitForm> | null>(null)
async function onSend(): Promise<void> {
  const s = state.value
  if (s === null || busy.value) return
  busy.value = true
  error.value = null
  try {
    await saving
    // the draft as it is now, with every photo the sheet holds (those added since it was last kept too): what Save writes,
    // hands over, and puts back if the server refuses the report for good
    const atSave = withPhotos(s)
    mockFix.value = await readMock()
    const now = clock.now()
    // The visit flow sends the phone's position only once the person has seen it and its switch (the info step).
    const where = visit.value && !sawInfo.value ? { fix: null, sendFix: false } : { fix: fixAt(now), sendFix: sendFix.value }
    const r = await reports.submit(atSave, presenceAt(now), where, photoHandOver)
    if (r.kind === 'sent' || r.kind === 'saved') {
      forgetSheetPhotos()
      await markVisited(s)
    }
    // kept because the app is too old: the report is written and its photos wait in their own kept draft; the sheet keeps
    // nothing more and closes without asking
    if (r.kind === 'refused' && r.code === 'upgrade_required') finished = true
    const act = afterSubmit(r)
    if (act.close) {
      finished = true
      emit('close')
      if (visit.value && act.toast === t('log.sent')) ui.toast(t('visit.sent'), { label: t('card.visit.share'), run: shareVisit })
      else if (act.toast !== null) ui.toast(act.toast)
      if (act.signIn) void signInThenSend(s.id)
      return
    }
    error.value = act.error
  } catch (e) {
    log.warn('reports', 'the report could not be written', { error: String(e) })
    error.value = t('error.unknown')
  } finally {
    busy.value = false
  }
}

/**
 * Save on the edit page: only what has changed is sent. The comment goes first, because it may have to be put right or agreed
 * to, and the person stays while it cannot be saved. A report cannot be changed once sent, so a new one takes its place and
 * the old one is withdrawn; it says where the person was as the old one did, since that is still when they were there. New
 * photos on their own are handed over under the report the visit has.
 */
async function onSave(): Promise<void> {
  const s = state.value
  const pl = place.value
  if (s === null || pl === null || busy.value) return
  busy.value = true
  error.value = null
  try {
    if (!(await comment.send())) return
    await saving
    for (const pid of takenOut.value) await access.photos?.remove(pid)
    takenOut.value = []
    if (s.day !== visitDay()) await marks.markVisited({ placeId: pl.id, name: pl.name, layer: pl.layer, lat5: Math.round(pl.pos[0] * 1e5), lon5: Math.round(pl.pos[1] * 1e5) }, s.day)
    const old = sent.value
    const atSave = withPhotos(s)
    const photos = (atSave.photos?.length ?? 0) > 0
    let r: SubmitOutcome | null = null
    if (reportChanged(s) || (photos && old === null)) {
      const same = old !== null && old.report.day === s.day
      const was: Presence = same && old.report.presence !== undefined ? old.report.presence : { band: 'unknown' }
      r = await reports.submit(atSave, was, { fix: same ? (old.report.fix ?? null) : null, sendFix: true }, photoHandOver)
      if (old !== null && (r.kind === 'sent' || r.kind === 'saved')) await reports.withdraw(old.id)
    } else if (photos && old !== null) {
      r = await reports.submit({ ...atSave, id: await reports.newId(), photosOf: old.id }, { band: 'unknown' }, { fix: null, sendFix: false }, photoHandOver)
    }
    const act = r === null ? null : afterSubmit(r)
    if (act !== null && !act.close) {
      error.value = act.error
      return
    }
    forgetSheetPhotos()
    if (r === null) await throwAway()
    finished = true
    emit('close')
    ui.toast(r !== null && r.kind !== 'sent' && act?.toast ? act.toast : t('visit.edit.saved'), { label: t('card.visit.share'), run: shareVisit })
  } catch (e) {
    log.warn('reports', 'the visit could not be changed', { error: String(e) })
    error.value = t('error.unknown')
  } finally {
    busy.value = false
  }
}

// ---- closing ----
function answered(a: DialogAnswer): void {
  if (editing.value) {
    if (a === 'confirm') void throwAway()
    return
  }
  if (a === 'confirm') ui.toast(t('log.draft_kept'))
  else if (a === 'third') void keep(async () => {
    await forgetPhotoFiles()
    await reports.dropDraft(id.value)
  })
}
async function onClose(): Promise<void> {
  // The visit flow is sent however it is left, so every visit reaches the server (decision I-70). A comment is the person's
  // own words for everyone to read: one not sent yet is never sent by leaving, nor lost without a question.
  if (editing.value) {
    if (edited() && (await ui.confirm(leaveEditSpec())) !== 'confirm') return
    await throwAway()
    emit('close')
    return
  }
  if (visit.value) {
    if (unsaidComment() && (await ui.confirm(discardCommentSpec())) !== 'confirm') return
    await onSend()
    return
  }
  if (!entered()) {
    emit('close')
    return
  }
  const a = await ui.confirm(discardGuard().dialog)
  if (a === 'cancel') return
  answered(a)
  emit('close')
}

let unguard: (() => void) | null = null
onMounted(() => {
  // What was said when the visit was last saved would lie over the button here.
  if (editing.value) for (const x of ui.toasts.filter((y) => y.text === t('visit.sent') || y.text === t('visit.edit.saved'))) ui.dismissToast(x.id)
  unguard = registerLogGuard(id.value, {
    entered: () => (editing.value ? edited() : visit.value ? unsaidComment() : entered()),
    answer: (a) => {
      if (editing.value || !visit.value) answered(a)
    },
  })
  void watchPosition(false)
})
onBeforeUnmount(() => {
  unguard?.()
  // Left by Back or by the layer stack: the visit still goes (onSend reads only what this closure holds).
  if (visit.value && !editing.value && !finished && !busy.value && state.value !== null) void onSend()
  for (const pid of [...photoUrls.keys()]) dropPhotoUrl(pid)
  if (startedHere) location.stop()
})
</script>

<template>
  <FullLayer :title="editing ? t('visit.edit.title') : visit ? t('visit.title') : t('log.title')" testid="log" @close="onClose">
    <section v-if="editing && state && place" class="vstep edit" data-testid="visit-edit">
      <p class="name" data-testid="log-name">{{ place.name }}</p>
      <div class="when">
        <label class="day">
          <span>{{ t('card.visit.date_label') }}</span>
          <input type="date" data-testid="card-visit-date" :value="state.day" :max="today" @change="pickDay" />
        </label>
        <button type="button" class="link" data-testid="card-visit-remove" @click="removeVisit">{{ t('card.visit.remove') }}</button>
      </div>
      <h3 v-if="photosOn" class="step">{{ t('log.photo.head') }}</h3>
      <LogPhotos
        v-if="photosOn"
        :photos="[...ownPhotos, ...photoViews]"
        :too-many="tooMany"
        :busy="capturing"
        no-head
        @take="addPhoto('camera')"
        @choose="addPhoto('library')"
        @remove="removePhoto"
        @send="setPhotoSend"
      />
      <CommentField
        v-if="comment.on.value"
        v-model:text="comment.text.value" :credit="comment.credit.value" :short="comment.short.value" :error="comment.error.value"
        :title="comment.before.value ? t('visit.edit.comment') : t('comment_add.title')"
      />
    </section>
    <section v-else-if="visit && state && place && shownStep === 'first'" ref="firstStep" class="vstep" data-testid="visit-first">
      <p class="name" data-testid="log-name">{{ place.name }}</p>
      <p class="done" role="status" data-testid="visit-done"><Icon name="check" :size="20" /><span>{{ doneText }}</span></p>
      <template v-if="photosOn">
        <h3 class="step">{{ t('visit.photos.head') }}</h3>
        <p class="pitch" data-testid="visit-photos-pitch">{{ t('visit.photos.pitch') }}</p>
      </template>
      <LogPhotos
        v-if="photosOn"
        :photos="photoViews"
        :too-many="tooMany"
        :busy="capturing"
        no-head
        @take="addPhoto('camera')"
        @choose="addPhoto('library')"
        @remove="removePhoto"
        @send="setPhotoSend"
      />
      <CommentField
        v-if="comment.on.value"
        v-model:text="comment.text.value" :credit="comment.credit.value" :short="comment.short.value" :error="comment.error.value"
      />
      <div class="foot">
        <button v-if="draftPhotos.length > 0 || comment.typed.value" type="button" class="primary" data-testid="visit-next" :disabled="comment.busy.value" @click="onNext">
          {{ t('visit.next') }}
        </button>
        <button v-else type="button" class="secondary" data-testid="visit-skip" @click="onNext">{{ t('visit.skip') }}</button>
      </div>
    </section>
    <p v-if="visit && !editing && state && place && shownStep === 'info' && step === 'first'" class="done" role="status" data-testid="visit-done">
      <Icon name="check" :size="20" /><span>{{ doneText }}</span>
    </p>
    <p v-if="visit && !editing && shownStep === 'info' && comment.saved.value" class="done" role="status" data-testid="visit-comment-saved">
      <Icon name="check" :size="20" /><span>{{ comment.saved.value }}</span>
    </p>
    <LogVisitForm
      v-if="state && place && (!visit || editing || shownStep === 'info')"
      ref="form"
      :name="place.name"
      :layer-key="place.layer"
      :place-pos="place.pos"
      :state="state"
      :today="today"
      :presence="presence"
      :finding="finding"
      :fix-accuracy="location.fix?.accuracyM ?? null"
      :fix="fixNow"
      :send-fix="sendFix"
      :units="settings.units"
      :send="send"
      :busy="busy"
      :already-visited="marks.visited.has(place.id)"
      :error="error"
      :position-message="positionMessage"
      @change="onChange"
      @send="editing ? onSave() : onSend()"
      @use-mine="useMine"
      @pick="pick"
      @check-position="watchPosition(true)"
      @send-fix="onSendFix"
      :flow="editing ? 'edit' : visit ? 'visit' : 'report'"
      :photos-going="draftPhotos.length > 0"
      :comments-on="comment.on.value"
    >
      <template v-if="photosOn && !visit" #photos>
        <LogPhotos
          :photos="photoViews"
          :too-many="tooMany"
          :busy="capturing"
          @take="addPhoto('camera')"
          @choose="addPhoto('library')"
          @remove="removePhoto"
          @send="setPhotoSend"
        />
      </template>
    </LogVisitForm>
    <p v-else-if="!(state && place) && error" class="err" data-testid="log-error">{{ error }}</p>
    <p v-else-if="!(state && place)" class="loading" data-testid="log-loading">{{ t('common.loading') }}</p>
    <!-- "Edit my visit" is a long page: Save is always in sight at its foot. -->
    <template v-if="editing && state && place" #footer>
      <p v-if="error" class="warn" role="alert" data-testid="log-error">{{ error }}</p>
      <button type="button" class="primary" data-testid="log-send" :disabled="busy" @click="form?.send()">{{ busy ? t('log.sending') : t('visit.edit.save') }}</button>
    </template>
  </FullLayer>
</template>

<style scoped>
.loading, .err { margin: var(--s-6) 0; color: var(--muted); }
.vstep { display: flex; flex-direction: column; gap: var(--s-3); min-height: 100%; }
.name { margin: 0; font-family: var(--serif); font-size: var(--fs-body); }
.done { display: flex; align-items: center; gap: var(--s-2); margin: 0; color: var(--visited); font-weight: 600; }
.step { margin: var(--s-3) 0 0; font-family: var(--serif); font-size: var(--fs-page-title); font-weight: 600; }
.pitch { margin: 0; }
.warn { margin: 0 0 var(--s-2); color: var(--limited-text); font-size: var(--fs-small); }
.edit { min-height: 0; }
.when { display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--s-3); }
.day { flex: 1 1 10rem; display: flex; flex-direction: column; gap: var(--s-1); font-size: var(--fs-small); color: var(--muted); }
.day input {
  font: inherit; font-size: var(--fs-body); min-height: var(--target); padding: 0 var(--s-3); border: 1px solid var(--edge); border-radius: var(--r-ctl);
  background: var(--panel); color: var(--ink);
}
.link { min-height: var(--target); padding: 0 var(--s-2); border: 0; background: transparent; color: var(--open); font: inherit; text-decoration: underline; }
/* Next stays at the foot of what shows, above the keyboard while a comment is typed. */
.foot { position: sticky; bottom: 0; margin-top: auto; padding: var(--s-3) 0; border-top: 1px solid var(--rule); background: var(--panel); }
.primary, .secondary { width: 100%; min-height: var(--target); border-radius: var(--r-ctl); font: inherit; }
.primary { border: 0; background: var(--ink); color: var(--panel); font-weight: 600; }
.secondary { border: 1px solid var(--edge); background: var(--panel); color: var(--ink); }
</style>
