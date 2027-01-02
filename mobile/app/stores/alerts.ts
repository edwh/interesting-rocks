// Nearby alerts (architecture.md 5.2): the native alert state mirrored from the plugin, plus the page's own while-open
// mode. Thin: the rules are lib/alerts/ (controller.ts, setup.ts, handover.ts, whileOpen.ts); this holds the reactive
// copy the screens read, joins the controller to the other stores (places, marks, settings, toasts) and to the app
// lifecycle, and runs the alerts part of start-up stage B. The choices persist in Prefs (`ir.alerts.v1`); what the plugin
// keeps natively (the told places, the outbox, the taps) stays there.
import { computed, ref, shallowRef, watch } from 'vue'
import { defineStore } from 'pinia'
import { t } from '@rocks/core/text'
import type { AlertSettings, ListenerHandle, NotificationTap } from '@rocks/core/ports'
import { useServices } from '~/composables/useServices'
import { alertsMenuState } from '~/components/menu/menuRows'
import type { AlertsState as MenuAlertsState } from '~/components/menu/menuRows'
import { SetupChain } from '~/lib/alerts/chain'
import type { ChainEnd } from '~/lib/alerts/chain'
import { AlertsController } from '~/lib/alerts/controller'
import type { AlertsState } from '~/lib/alerts/controller'
import { cardDue, decideOffer, loadOffer, saveOffer } from '~/lib/alerts/offer'
import type { OfferRecord } from '~/lib/alerts/offer'
import { REQUIRED_DISCLOSURE_VERSION } from '~/lib/alerts/setup'
import { LAYER } from '~/lib/layers'
import { loadPathsSource, resolveDataFiles } from '~/lib/alerts/dataFiles'
import { MarksSync, drainOutbox, handOver } from '~/lib/alerts/handover'
import type { HandoverDeps } from '~/lib/alerts/handover'
import { createAppliedLedger, createVisitedApplier } from '~/lib/alerts/outbox'
import { forPlugin } from '~/lib/alerts/settings'
import { TapHandler } from '~/lib/alerts/taps'
import { WhileOpen } from '~/lib/alerts/whileOpen'
import { nativePlatform } from '~/lib/adapters/env'
import { useAccountStore } from './account'
import { useDataStore } from './data'
import { useMarksStore } from './marks'
import { useSettingsStore } from './settings'
import { useUiStore } from './ui'

/** What opens a screen when a notification is tapped; the boot plugin gives these (it owns the router and the link opener). */
export interface AlertsNavigation {
  openPlace(id: string): Promise<void>
  openPlaces(ids: string[]): void
  openWay(id: string): void
  openAlerts(): void
  /** The map is the screen in front (read in a watcher, so it should be reactive). For the offer (I-27); without it, no offer. */
  onMap?(): boolean
  /** A link opened the app or a place in it during this start (the offer is then not shown, I-27). */
  openedByLink?(): boolean
}

export const useAlertsStore = defineStore('alerts', () => {
  const services = useServices()
  const { alerts, prefs, log, clock, position, appLife, config } = services
  const data = useDataStore()
  const marks = useMarksStore()
  const settings = useSettingsStore()
  const ui = useUiStore()
  /** Decision I-25: "Mark visited" on an alert, in the notification and on the card, only while signed in. */
  const account = useAccountStore()
  const canMark = (): boolean => account.canWrite
  /** Decision I-36: the account a visit marked on a notification now belongs to (its sync id), or null while none may write. */
  const markAccount = (): string | null => (account.canWrite ? (account.account?.syncId ?? null) : null)

  const userAgent = config.userAgentToken
  const markIds = () => ({ visited: marks.visitedIds, wanted: marks.wantedIds, hidden: new Set<string>() as ReadonlySet<string> })

  const whileOpen = new WhileOpen({
    position,
    alerts,
    clock,
    log,
    loadPoints: () => data.loadPoints(),
    places: () => data.places,
    meta: () => ({ dataVersion: data.dataVersion, contentHash: data.places?.info.contentHash ?? '' }),
    settings: (): AlertSettings => forPlugin(controller.prefsView().settings, settings.units),
    marks: markIds,
    onAlert: (m) => controller.showCard(m),
    // A beacon per decided fix (never a position): the browser tests wait for it, and so do the emulator scripts.
    // The card's driving line follows the session fix by fix (trips.md 6.2).
    onFixHandled: (reason) => {
      controller.fixHandled()
      services.beacon.emit('alerts-fix', { reason: reason ?? 'alert' })
    },
    onProblem: (c) => {
      if (c === 'denied') void controller.refresh()
    },
  })

  const controller: AlertsController = new AlertsController({
    alerts,
    prefs,
    log,
    whileOpen,
    handover: { alerts, log, userAgent, prefs: () => controller.prefsView(), units: () => settings.units, canMark, markAccount },
    markVisited: (snap) => marks.markVisited(snap),
    clock,
  })

  const state = shallowRef<AlertsState>(controller.state)
  controller.subscribe((s) => {
    state.value = s
  })
  /** One tap does the whole set-up (decision I-28): the screens call the chain, which drives the controller. */
  const chain = new SetupChain(controller)

  const marksSync = new MarksSync(alerts, log)
  const nav = shallowRef<AlertsNavigation | null>(null)
  let navigation: AlertsNavigation | null = null
  let taps: TapHandler | null = null
  let handles: ListenerHandle[] = []
  /** Stage B has run: the plugin has been given the settings, the places and the marks. */
  const handedOver = ref(false)
  /** What the phone can do and whether exploring runs have been read: enough for the map's button, seconds before the places. */
  const known = ref(false)

  function handoverDeps(): HandoverDeps {
    return {
      alerts,
      log,
      userAgent,
      prefs: () => controller.prefsView(),
      units: () => settings.units,
      canMark,
      markAccount,
      // Paths only for Android's plugin; an iPhone's port, like a browser's, reads the page's own data (I-22).
      dataFiles: () => resolveDataFiles({ installer: services.installer, native: nativePlatform() === 'android', pathsSource: loadPathsSource }),
      marks: markIds,
      applyVisited: async (rows) => {
        const user = data.user
        if (user === null) return []
        const apply = createVisitedApplier({
          user,
          place: async (id) => {
            const row = await data.places?.byId(id)
            return row ? { row, layerKey: data.layers.find((l) => l.idx === row.layer)?.key ?? '' } : null
          },
          clock,
          log,
          applied: createAppliedLedger(prefs, clock, log),
          canWrite: canMark,
          account: markAccount,
          // The marks store reads the user database again so the map and the lists show the visit at once.
          written: () => marks.load(),
        })
        return apply(rows)
      },
    }
  }

  /** Gives the boot plugin's openers to the tap handler. */
  function attachNavigation(n: AlertsNavigation): void {
    navigation = n
    nav.value = n
    taps = new TapHandler({
      alerts,
      log,
      openPlace: (id) => n.openPlace(id),
      openPlaces: (ids) => n.openPlaces(ids),
      openWay: (id) => n.openWay(id),
      openAlerts: () => n.openAlerts(),
    })
  }

  async function listen(): Promise<void> {
    if (!alerts.available || handles.length > 0) return
    try {
      handles = [
        await alerts.addListener('statusChanged', (s) => controller.statusChanged(s)),
        await alerts.addListener('outboxChanged', () => void applyOutbox()),
        await alerts.addListener('notificationTapped', (tap: NotificationTap) => {
          fromNotification = true
          void taps?.handle(tap)
        }),
        // While exploring runs and the app is on screen, the card replaces the notification (D-ALERT-15).
        await alerts.addListener('alertShown', (e) => controller.showCard(e.model)),
      ]
    } catch (e) {
      log.warn('alerts', 'plugin events could not be listened to', { error: e instanceof Error ? e.message : String(e) })
    }
  }

  /** What the plugin must be told about marking: '' while nobody may mark, else the account's sync id. */
  function markingKey(): string {
    return markAccount() ?? ''
  }

  /** Tells the plugin the marking rule as it is now and, when marking is allowed, applies the waiting visits. Never throws. */
  async function followMarking(): Promise<void> {
    try {
      await controller.markingChanged()
      if (canMark() && alerts.available) await applyOutbox()
    } catch (e) {
      log.warn('alerts', 'the change of sign-in could not be handed to the plugin', { error: e instanceof Error ? e.message : String(e) })
    }
  }

  /** The outbox gained a row while the page was alive: apply it, tell the plugin the new marks. */
  function applyOutbox(): Promise<void> {
    // One at a time (an event, a return to the front and a new account's marks can ask together): two drains at once would
    // both meet the same rows before either acknowledged them.
    const run = async (): Promise<void> => {
      await drainOutbox(handoverDeps())
      await marksSync.sync(markIds())
    }
    outboxQueue = outboxQueue.then(run, run)
    return outboxQueue
  }
  let outboxQueue: Promise<void> = Promise.resolve()

  /**
   * The saved choices, what the phone can do and allows, and whether it explores: read once per start, as the map comes up.
   * Quick, asks nothing and changes nothing, and all the map's button needs, so that it is there with the map and not when
   * the places have been handed over, which takes seconds.
   */
  let phoneRead: Promise<void> | null = null
  function readPhone(): Promise<void> {
    phoneRead ??= (async () => {
      await controller.load()
      offer.value = await loadOffer(prefs, log)
      await controller.refresh()
      known.value = true
    })()
    return phoneRead
  }

  /**
   * Start-up stage B (architecture.md 6.1 step 8): read the saved choices, the phone and the status; give the plugin the
   * settings, the places and the marks; drain the outbox exactly once into visited marks; take pending notification taps
   * and open them. Never prompts: exploring that the phone stopped starts again without a question (I-27), and the
   * first-start offer is decided once the Welcome sheet is out of the way. Never throws.
   */
  async function stageB(): Promise<void> {
    await readPhone()
    // The hand-over comes first, in the design's order (alerts.md 2.2); reading the phone's state follows it. What the plugin
    // is told about marking is read as the hand-over starts: the account side runs beside this in stage B, and a sign-in it
    // restores before handedOver is set is followed below (the watcher skips it until then; EM-ALERT-05).
    const told = markingKey()
    const r = await handOver(handoverDeps(), marksSync)
    controller.adopt({ status: r.status, dataReady: alerts.available ? r.dataReady : data.open })
    await controller.refresh()
    if (r.taps.length > 0) fromNotification = true
    await resumeExploring()
    handedOver.value = true
    if (startWaits.value && state.value.setup.state === 'needs_data') {
      // The places could not be given to the phone, so what was tapped cannot happen: Nearby alerts says so.
      startWaits.value = false
      navigation?.openAlerts()
    }
    if (markingKey() !== told) await followMarking()
    await listen()
    if (taps !== null) await taps.handleAll(r.taps)
    else if (r.taps.length > 0) log.warn('alerts', 'notification taps arrived before the screens could open them', { n: r.taps.length })
    await controller.syncWhileOpen()
  }

  /** Decision I-27: exploring that was on when the app or the phone stopped starts again on opening. Never throws. */
  async function resumeExploring(): Promise<void> {
    try {
      if (await chain.resumeOnOpen()) log.info('alerts', 'exploring resumed on opening')
    } catch (e) {
      log.warn('alerts', 'exploring could not be resumed on opening', { error: e instanceof Error ? e.message : String(e) })
    }
  }

  // ---- the first-start offer (decision I-27) ----
  /** The stored answer to the offer; null until stage B has read it. */
  const offer = ref<OfferRecord | null>(null)
  /** The small card of the first Locate after "Not now". */
  const offerCard = ref(false)
  // Reactive: the network's advertisement waits for the offer to be decided and closed (decision I-38).
  const offerDecided = ref(false)
  let fromNotification = false
  const exploringAvailable = (): boolean => state.value.capabilities?.backgroundService === true
  /**
   * What the offer turns on: exploring where the phone can; on an iPhone, which cannot explore until Swift of its own
   * exists, the while-open mode, with words that say so (decision I-22); in a browser, nothing (no offer).
   */
  const offerModeNow = (): 'exploring' | 'whileOpen' | null =>
    exploringAvailable() ? 'exploring' : state.value.capabilities?.platform === 'ios' ? 'whileOpen' : null
  const offerMode = computed(offerModeNow)
  const onIphone = (): boolean => state.value.capabilities?.platform === 'ios'
  /**
   * An iPhone that will ask its location question next (decision I-100): the message before it has Continue alone, since
   * Apple allows no way out between the two. Not known yet counts as asking.
   */
  const asksPlainly = computed(() => onIphone() && ['prompt', 'prompt-with-rationale', undefined].includes(state.value.permissions?.location))
  /** An iPhone where the person has said no to location: nothing is offered by itself (I-100). */
  const saidNo = (): boolean => onIphone() && ['denied', 'approximate'].includes(state.value.permissions?.location ?? '')

  async function setOffer(r: OfferRecord): Promise<void> {
    offer.value = r
    try {
      await saveOffer(prefs, r)
    } catch (e) {
      log.warn('alerts', 'the answer to the alerts offer could not be saved', { error: e instanceof Error ? e.message : String(e) })
    }
  }

  /** Decided once per start, at the first moment the Welcome sheet is out of the way. */
  function considerOffer(): void {
    const n = nav.value
    if (offerDecided.value || !handedOver.value || offer.value === null || n === null) return
    const d = decideOffer({
      record: offer.value,
      exploringAvailable: offerModeNow() !== null && !saidNo(),
      mode: state.value.prefs.mode,
      welcomeSeen: settings.welcomeSeen && !ui.has(LAYER.WELCOME),
      layers: ui.depth,
      onMap: n.onMap?.() ?? false,
      fromOutside: fromNotification || (n.openedByLink?.() ?? false),
    })
    if (d === 'wait') return
    offerDecided.value = true
    // Said once per start, for the emulator scripts (which cannot read the screen) and the browser tests.
    services.beacon.emit('alerts-offer', { decision: d })
    if (d === 'settled') void setOffer('done')
    else if (d === 'offer') ui.openLayer(LAYER.OFFER)
  }
  watch(() => [handedOver.value, settings.welcomeSeen, ui.depth, offer.value, nav.value?.onMap?.()] as const, () => considerOffer())
  // The card belongs to the map: it goes when the person leaves it.
  watch(
    () => nav.value?.onMap?.(),
    (on) => {
      if (on === false) offerCard.value = false
    },
  )

  /** Start was tapped before the places were ready: it follows by itself (chain.ts), and the map's button says so meanwhile. */
  const startWaits = ref(false)
  watch(
    () => [state.value.setup.state, state.value.visible] as const,
    ([s, visible]) => {
      if (s !== 'needs_data' || !visible) startWaits.value = false
    },
  )
  /** After the set-up from the offer or its card: a refusal opens Nearby alerts, whose card says what is missing. */
  function afterOffer(end: ChainEnd): ChainEnd {
    if (end === 'refused') navigation?.openAlerts()
    startWaits.value = end === 'data'
    return end
  }
  /**
   * Turns on what was offered. On an iPhone a no to the phone's question, just given, is the answer to the offer: alerts go
   * back to off and no screen asks the person to think again (I-100).
   */
  async function turnOnOffered(): Promise<ChainEnd> {
    const asking = asksPlainly.value
    const end = await (offerModeNow() === 'whileOpen' ? chain.turnOn('whileOpen') : chain.turnOnExploring())
    if (asking && end === 'refused') {
      await chain.choose('off')
      return 'refused'
    }
    return afterOffer(end)
  }

  const offerActions = {
    /** "Turn it on" (or Continue, from the card): the offer was the explanation; the rest of the chain follows. */
    async turnOn(): Promise<ChainEnd> {
      ui.closeLayer(LAYER.OFFER)
      if (offer.value !== 'done') await setOffer('done')
      return turnOnOffered()
    },
    /** "Not now", Back, or the offer leaving the screen unanswered: the card at the first Locate stays due. */
    notNow(): void {
      ui.closeLayer(LAYER.OFFER)
      if (offer.value === 'new') void setOffer('not_now')
    },
    /** A tap on Locate (the map calls this when the tap has finished): the card, once, if it is due. */
    locateUsed(): void {
      if (offer.value === null || !handedOver.value) return
      if (!cardDue({ record: offer.value, exploringAvailable: offerModeNow() !== null, mode: state.value.prefs.mode })) return
      offerCard.value = true
      void setOffer('done')
    },
    /** The card's "Turn it on": straight to the chain when the explanation was agreed to before, else the explanation first. */
    async cardTurnOn(): Promise<ChainEnd | null> {
      offerCard.value = false
      if (state.value.prefs.disclosureVersion >= REQUIRED_DISCLOSURE_VERSION) {
        return turnOnOffered()
      }
      if (onIphone()) await controller.refresh()
      ui.openLayer(LAYER.OFFER, { props: { again: true } })
      return null
    },
    cardNo(): void {
      offerCard.value = false
    },
    /**
     * "Start exploring" on the map (ux.md S-03; Edward, 28 December 2026: "The button to start exploring should be visible on
     * the map"): the explanation first when it was never agreed to, else the rest of the set-up at once. Who starts it from
     * here needs no offer any more. A refusal opens Nearby alerts, whose card says what is missing.
     */
    async startFromMap(): Promise<ChainEnd | null> {
      offerCard.value = false
      if (offer.value !== 'done') await setOffer('done')
      const open = offerModeNow() === 'whileOpen'
      const p = state.value.prefs
      const agreed = p.disclosureVersion >= REQUIRED_DISCLOSURE_VERSION || (open && p.disclosureOpenVersion >= REQUIRED_DISCLOSURE_VERSION)
      if (!agreed) {
        // Which buttons it has hangs on whether the phone will ask; Locate may have been answered since the start.
        if (onIphone()) await controller.refresh()
        ui.openLayer(LAYER.OFFER, { props: { again: true } })
        return null
      }
      return afterOffer(await (open ? chain.choose('whileOpen') : chain.choose('exploring')))
    },
    /**
     * "Stop exploring" on the map: exploring stops and stays the mode; the while-open mode of an iPhone is switched off. It
     * is never silent: if the phone would not stop it, that is said.
     */
    async stopFromMap(): Promise<void> {
      if (state.value.setup.state === 'open') await chain.choose('off')
      else if (!(await controller.stop())) ui.toast(t('alerts.stop_failed'))
    },
  }

  // ---- what changes while the app runs ----
  // The nearby card says a place is near. With that place's own card open, by a tap or by itself on reaching it, the same
  // place would be on the screen twice, one over the other (Edward's screenshot, 28 December 2026): the nearby card goes.
  watch(
    () => [state.value.card, ui.layers] as const,
    ([c]) => {
      const p = c?.kind === 'single' ? c.places[0] : undefined
      if (p !== undefined && ui.has(LAYER.CARD, p.placeId)) controller.dismissCard()
    },
  )
  watch(
    () => marks.revision,
    () => {
      if (!handedOver.value) return
      // Only the phone's plugin keeps marks of its own; a page holds them itself. The marks read again may be a new
      // account's (I-36): its visits marked on notifications, which waited for the phone to hold its marks, are applied.
      if (alerts.available) void (canMark() ? applyOutbox() : marksSync.sync(markIds())).catch((e: unknown) => log.warn('alerts', 'the marks could not be handed to the plugin', { error: e instanceof Error ? e.message : String(e) }))
      void controller.marksChanged()
    },
  )
  watch(
    () => settings.units,
    () => {
      if (handedOver.value) void controller.unitsChanged()
    },
  )
  // Signed in or out, or another account signed in (I-25, I-36; also when stage B restores a sign-in): the plugin is told
  // whether alerts carry "Mark visited" and for which account, and once marking is allowed the visits waiting in the outbox
  // are applied. Before the hand-over has finished stage B follows the change itself.
  watch(markingKey, () => {
    if (handedOver.value) void followMarking()
  })
  watch(
    () => data.changes,
    () => {
      if (!handedOver.value) return
      whileOpen.stop()
      void (async () => {
        if (alerts.available) {
          const r = await handOver(handoverDeps(), marksSync)
          controller.adopt({ status: r.status, dataReady: r.dataReady })
        } else controller.setDataReady(data.open)
        await controller.syncWhileOpen()
      })()
    },
  )
  /**
   * Back at the front (alerts.md 7.3 step 5): apply and acknowledge what the notifications left in the outbox, and act on
   * any tap nobody took, since the page may have been unable to hear the plugin's events while it was away. Taps already
   * acted on are skipped by the handler, so a repeat is harmless. Never throws.
   */
  async function resume(): Promise<void> {
    await controller.setVisible(true)
    if (!alerts.available || !handedOver.value) return
    await resumeExploring()
    try {
      await applyOutbox()
    } catch (e) {
      log.warn('alerts', 'the outbox could not be applied on resume', { error: e instanceof Error ? e.message : String(e) })
    }
    try {
      const found = (await alerts.takeTaps()).taps
      if (taps !== null) await taps.handleAll(found)
    } catch (e) {
      log.warn('alerts', 'notification taps could not be read on resume', { error: e instanceof Error ? e.message : String(e) })
    }
  }
  appLife.onForeground(() => void resume())
  appLife.onBackground(() => void controller.setVisible(false))

  const mode = computed(() => state.value.prefs.mode)
  const setup = computed(() => state.value.setup)
  const card = computed(() => state.value.card)
  /** On an iPhone, which cannot explore with the app closed yet (decision I-22), exploring is its while-open mode. */
  const exploring = computed(() => {
    // The phone's service may be running before the page has given it the places again (the app opened while it explores).
    const service = state.value.status?.state
    return setup.value.state === 'running' || service === 'running' || service === 'starting' || (offerMode.value === 'whileOpen' && setup.value.state === 'open')
  })
  /** What the menu row says (menuRows.ts): what is happening now, not the mode chosen. */
  const menuState = computed<MenuAlertsState>(() => alertsMenuState(state.value.prefs.mode, state.value.setup.state))

  return {
    state, mode, setup, card, menuState, handedOver,
    attachNavigation, readPhone, stageB, controller, chain,
    /** The first-start offer (I-27): the stored answer, the Locate card, and what their buttons do. */
    offer, offerCard, offerActions,
    /** The offer has been decided this start and is not open (decision I-38: no network advert before then). */
    offerSettled: computed(() => offerDecided.value && !ui.has(LAYER.OFFER)),
    /** What the offer turns on: 'exploring', 'whileOpen' on an iPhone (I-22), or null where nothing is offered. */
    offerMode,
    /** An iPhone whose location question comes next: the message before it has Continue alone (I-100). */
    asksPlainly,
    /** The map's one button (ux.md S-03): "Stop exploring", or "Start exploring" where the phone can, once the phone has been read. */
    exploring: computed(() => known.value && exploring.value),
    canStart: computed(() => known.value && offerMode.value !== null && !exploring.value),
    /** What a tap on it is doing. */
    turning: computed(() => (state.value.busy === 'stopping' ? ('stopping' as const) : state.value.busy !== null || startWaits.value ? ('starting' as const) : null)),
    /** "Mark visited" on the card: true once the visit is written. The confirmation is the caller's (nearby.visited_done). */
    async cardVisited(): Promise<string | null> {
      const name = await controller.cardVisited()
      if (name !== null) void ui.toast(t('nearby.visited_done', { name }))
      return name
    },
    hasNavigation: () => navigation !== null,
  }
})
