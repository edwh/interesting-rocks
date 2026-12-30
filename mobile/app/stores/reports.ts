// The person's reports (architecture.md 5.2): the list My reports shows, what the Log a visit sheet needs to keep and send a report,
// the community status of the places the person looks at, and suggestions of data sources. Thin: the rules are
// lib/reports/service.ts (reports), core's CommunityStatusCache (status) and SuggestionOutbox (suggestions); this holds the
// reactive copies and tells the sync engine about the two jobs it owns.
import { computed, ref, shallowRef, watch } from 'vue'
import { defineStore } from 'pinia'
import type { Presence, ReportPlace } from '@rocks/core/api'
import { todayLocal } from '@rocks/core/places'
import type { CachedStatus } from '@rocks/core/reports'
import { CommunityJob, CommunityStatusCache, SuggestionJob, SuggestionOutbox } from '@rocks/core/sync'
import { nativePlatform } from '~/lib/adapters/env'
import { useAccountAccess } from '~/lib/account/access'
import { useServices } from '~/composables/useServices'
import { ReportsService } from '~/lib/reports/service'
import type { FixChoice, PhotoHandOver, ReportItem, VisitEdit } from '~/lib/reports/service'
import type { DraftState } from '~/lib/reports/drafts'
import { SuggestionDrafts } from '~/lib/reports/suggestDraft'
import { addThanked, readThanked, THANKED_KEY, THANKS_GAP_MS, thanksFor, worthAsking, type Thanks } from '~/lib/reports/thanks'
import { useConnectivityStore } from './connectivity'
import { useDataStore } from './data'

/** The places the card has shown lately, asked about by the community job. */
const WATCH_MAX = 50

export const useReportsStore = defineStore('reports', () => {
  const { clock, log, config, appLife } = useServices()
  const access = useAccountAccess()
  const data = useDataStore()
  const connectivity = useConnectivityStore()

  const items = shallowRef<ReportItem[]>([])
  const loaded = ref(false)
  const checking = ref(false)
  const newsAt = ref<number | null>(null)
  /** The community status of places the card asked about, keyed by place id; null is "asked, nothing cached". */
  const community = shallowRef<ReadonlyMap<string, CachedStatus | null>>(new Map())

  let svc: ReportsService | null = null
  let svcFor: unknown = null
  let cache: CommunityStatusCache | null = null
  let suggestions: SuggestionOutbox | null = null
  let started = false
  const watched: string[] = []

  /** The reports service over the open user database; null until it is open. Rebuilt when the database is replaced. */
  function service(): ReportsService | null {
    const user = data.user
    if (user === null) return null
    if (svc === null || svcFor !== user) {
      svcFor = user
      svc = new ReportsService({
        user,
        outbox: () => access.outbox,
        api: () => access.api,
        clock,
        log,
        rand: () => Math.random(),
        client: { app: config.version, platform: nativePlatform() },
        account: { configured: () => access.configured.value, signedIn: () => access.signedIn.value },
        online: () => connectivity.online,
        trigger: (r) => access.sync.trigger(r),
      })
      cache = null
      suggestions = null
    }
    return svc
  }

  function statusCache(): CommunityStatusCache | null {
    const user = data.user
    const api = access.api
    if (user === null || api === null) return null
    service()
    cache ??= new CommunityStatusCache({ store: user, api, clock, log })
    return cache
  }

  /** The suggestion sender; null with no server address or no user database. */
  function suggester(): SuggestionOutbox | null {
    const user = data.user
    const api = access.api
    if (user === null || api === null) return null
    service()
    suggestions ??= new SuggestionOutbox({ store: user, api, clock, log })
    return suggestions
  }

  function suggestDrafts(): SuggestionDrafts | null {
    return data.user === null ? null : new SuggestionDrafts(data.user)
  }

  const waiting = computed(() => items.value.filter((i) => ['draft', 'waiting', 'waiting_signin', 'waiting_server', 'update_needed', 'sending', 'failed'].includes(i.status)))
  const waitingToSend = computed(() => items.value.filter((i) => ['waiting', 'waiting_signin', 'waiting_server', 'sending'].includes(i.status)).length)
  const hasFailed = computed(() => items.value.some((i) => i.status === 'failed'))
  /** Reports sent and not withdrawn, whatever the review made of them (the menu counts them). */
  const sent = computed(() => items.value.filter((i) => ['sent', 'checking', 'accepted', 'partly', 'rejected'].includes(i.status)).length)

  async function refresh(): Promise<void> {
    const s = service()
    if (s === null) return
    items.value = await s.list()
    newsAt.value = await s.newsAt()
    loaded.value = true
    await thank()
  }

  /**
   * Registers the two jobs this store owns with the sync engine, once, and reads the list. Called by the first screen that needs
   * either; a second call only reads the list again.
   */
  async function start(): Promise<void> {
    if (!started && data.user !== null) {
      started = true
      const c = statusCache()
      if (c !== null) access.sync.registerJob(new CommunityJob({ cache: c, watched: () => watchedIds() }))
      const sg = suggester()
      if (sg !== null) access.sync.registerJob(new SuggestionJob(sg))
    }
    await refresh()
  }

  function watchedIds(): string[] {
    return [...new Set([...watched, ...items.value.map((i) => i.placeId)])]
  }

  // ---- the owner's news ----

  /** Asks the server what became of the sent reports. Returns the words of a failure, or null. */
  async function refreshNews(force = false): Promise<'ok' | 'skipped' | 'failed'> {
    const s = service()
    if (s === null) return 'skipped'
    checking.value = true
    try {
      const r = await s.refreshNews({ force })
      await refresh()
      return r === 'skipped' ? 'skipped' : 'ok'
    } catch (e) {
      log.info('reports', 'the news about the reports could not be fetched', { error: String(e) })
      return 'failed'
    } finally {
      checking.value = false
    }
  }

  // ---- thanks for corrections that are on the map (lib/reports/thanks.ts, decision I-97) ----

  /** What the note on the map says thank you for, or null. It stays until it is closed, and is there again at the next start. */
  const thanks = shallowRef<Thanks | null>(null)

  async function thank(): Promise<void> {
    const user = data.user
    const places = data.places
    if (user === null || places === null) return
    try {
      const card = async (id: string) => {
        const row = await places.byId(id)
        return row === null ? null : places.card(row.n)
      }
      thanks.value = await thanksFor(items.value, new Set(readThanked(await user.getSetting(THANKED_KEY))), card)
    } catch (e) {
      log.warn('reports', 'what to say thank you for could not be read', { error: String(e) })
    }
  }

  async function closeThanks(): Promise<void> {
    const keys = thanks.value?.keys ?? []
    thanks.value = null
    const user = data.user
    if (user === null || keys.length === 0) return
    await user.setSetting(THANKED_KEY, addThanked(readThanked(await user.getSetting(THANKED_KEY)), keys))
  }

  let lastAsked = 0
  /** The app was opened: is there news of a correction still on its way to the map? Asks nobody when there is none to wait for. */
  async function lookForThanks(): Promise<void> {
    if (service() === null || data.places === null) return
    await refresh()
    const now = clock.now()
    if (!access.signedIn.value || !connectivity.online || !worthAsking(items.value) || (lastAsked !== 0 && now - lastAsked < THANKS_GAP_MS)) return
    lastAsked = now
    if ((await refreshNews()) === 'failed') lastAsked = 0
  }

  let looking = false
  /** From the frame of the app: looks once the phone's data is open and someone is signed in, and each time the app comes back to the front. */
  function watchForThanks(): void {
    if (looking) return
    looking = true
    const look = (): void => void lookForThanks().catch((e: unknown) => log.warn('reports', 'could not look for thanks', { error: String(e) }))
    appLife.onForeground(look)
    watch([() => data.user !== null && data.places !== null, () => access.signedIn.value, () => connectivity.online], ([open]) => { if (open) look() }, { immediate: true })
  }

  // ---- community status of a place ----

  /** Called when a place card opens: the cached status at once, then a fresh one when online. */
  async function watchPlace(placeId: string): Promise<void> {
    const c = statusCache()
    if (c === null) return
    const at = watched.indexOf(placeId)
    if (at >= 0) watched.splice(at, 1)
    watched.push(placeId)
    if (watched.length > WATCH_MAX) watched.shift()
    const put = (v: CachedStatus | null): void => {
      community.value = new Map(community.value).set(placeId, v)
    }
    put(await c.cached(placeId))
    if (!connectivity.online) return
    try {
      await c.refresh([placeId])
      put(await c.cached(placeId))
    } catch (e) {
      log.debug('community', 'the status of a place could not be fetched', { error: String(e) })
    }
  }

  // ---- actions that wrap the service ----

  const need = (): ReportsService => {
    const s = service()
    if (s === null) throw new Error('reports: the user database is not open yet')
    return s
  }

  async function sendNow(): Promise<void> {
    await need().sendQueued()
    await refresh()
  }
  async function withdraw(id: string): Promise<void> {
    await need().withdraw(id)
    await refresh()
  }
  async function remove(id: string): Promise<(() => Promise<void>) | null> {
    const undo = await need().remove(id)
    await refresh()
    if (undo === null) return null
    return async () => {
      await undo()
      await refresh()
    }
  }

  const openDraft = (place: ReportPlace, today?: string): Promise<DraftState> => need().openDraft(place, today ?? todayLocal(clock))
  const openEdit = (place: ReportPlace, day: string): Promise<VisitEdit> => need().openEdit(place, day)
  const saveDraft = async (s: DraftState, entered: boolean): Promise<void> => {
    await need().saveDraft(s, entered)
  }
  const dropDraft = async (placeId: string): Promise<void> => {
    await need().dropDraft(placeId)
    await refresh()
  }
  const submit = async (s: DraftState, presence: Presence, where?: FixChoice, handOver?: PhotoHandOver) => {
    const r = await need().submit(s, presence, where, handOver)
    await refresh()
    return r
  }
  /** A new client id from the clock corrected by the server's offset: for a photo of a visit log (review 4, A1). */
  const newId = (): Promise<string> => need().newId()
  const attempt = async (id: string) => {
    const r = await need().attempt(id)
    await refresh()
    return r
  }
  const forPlace = async (placeId: string): Promise<ReportItem[]> => (service() === null ? [] : need().forPlace(placeId))
  /** The Log a visit switch for the phone's position (decision I-31): on until the person turns it off, kept for the next report. */
  const sendFix = async (): Promise<boolean> => (service() === null ? true : need().sendFix())
  const setSendFix = async (on: boolean): Promise<void> => {
    if (service() !== null) await need().setSendFix(on)
  }

  // The engine ran: a report may have been sent, or the owner's news fetched, since the list was read. Or another account signed
  // in or out: the list is only the signed-in account's (decision I-36).
  watch(
    [() => access.sync.status.value.lastRunAt, () => access.email.value],
    () => {
      if (loaded.value) void refresh()
    },
  )

  return {
    items, loaded, checking, newsAt, community, waiting, waitingToSend, hasFailed, sent,
    service, start, refresh, refreshNews, watchPlace, sendNow, withdraw, remove, openDraft, openEdit, saveDraft, dropDraft, submit, newId, attempt, forPlace, sendFix, setSendFix,
    suggester, suggestDrafts, thanks, closeThanks, lookForThanks, watchForThanks,
  }
})
