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
import { AlertsController } from '~/lib/alerts/controller'
import type { AlertsState } from '~/lib/alerts/controller'
import { loadPathsSource, resolveDataFiles } from '~/lib/alerts/dataFiles'
import { MarksSync, drainOutbox, handOver } from '~/lib/alerts/handover'
import type { HandoverDeps } from '~/lib/alerts/handover'
import { createAppliedLedger, createVisitedApplier } from '~/lib/alerts/outbox'
import { forPlugin } from '~/lib/alerts/settings'
import { TapHandler } from '~/lib/alerts/taps'
import { WhileOpen } from '~/lib/alerts/whileOpen'
import { isNativePlatform } from '~/lib/adapters/env'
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
    onFixHandled: (reason) => services.beacon.emit('alerts-fix', { reason: reason ?? 'alert' }),
    onProblem: (c) => {
      if (c === 'denied') void controller.refresh()
    },
  })

  const controller: AlertsController = new AlertsController({
    alerts,
    prefs,
    log,
    whileOpen,
    handover: { alerts, log, userAgent, prefs: () => controller.prefsView(), units: () => settings.units, canMark },
    markVisited: (snap) => marks.markVisited(snap),
    clock,
  })

  const state = shallowRef<AlertsState>(controller.state)
  controller.subscribe((s) => {
    state.value = s
  })

  const marksSync = new MarksSync(alerts, log)
  const native = isNativePlatform()
  let navigation: AlertsNavigation | null = null
  let taps: TapHandler | null = null
  let handles: ListenerHandle[] = []
  /** Stage B has run: the plugin has been given the settings, the places and the marks. */
  const handedOver = ref(false)

  function handoverDeps(): HandoverDeps {
    return {
      alerts,
      log,
      userAgent,
      prefs: () => controller.prefsView(),
      units: () => settings.units,
      canMark,
      dataFiles: () => resolveDataFiles({ installer: services.installer, native, pathsSource: loadPathsSource }),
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
          // The marks store reads the user database again so the map and the lists show the visit at once.
          written: () => marks.load(),
        })
        return apply(rows)
      },
    }
  }

  /** Gives the boot plugin's openers to the tap handler. */
  function attachNavigation(nav: AlertsNavigation): void {
    navigation = nav
    taps = new TapHandler({
      alerts,
      log,
      openPlace: (id) => nav.openPlace(id),
      openPlaces: (ids) => nav.openPlaces(ids),
      openWay: (id) => nav.openWay(id),
      openAlerts: () => nav.openAlerts(),
    })
  }

  async function listen(): Promise<void> {
    if (!alerts.available || handles.length > 0) return
    try {
      handles = [
        await alerts.addListener('statusChanged', (s) => controller.statusChanged(s)),
        await alerts.addListener('outboxChanged', () => void applyOutbox()),
        await alerts.addListener('notificationTapped', (tap: NotificationTap) => void taps?.handle(tap)),
        // While exploring runs and the app is on screen, the card replaces the notification (D-ALERT-15).
        await alerts.addListener('alertShown', (e) => controller.showCard(e.model)),
      ]
    } catch (e) {
      log.warn('alerts', 'plugin events could not be listened to', { error: e instanceof Error ? e.message : String(e) })
    }
  }

  /** The outbox gained a row while the page was alive: apply it, tell the plugin the new marks. */
  async function applyOutbox(): Promise<void> {
    await drainOutbox(handoverDeps())
    await marksSync.sync(markIds())
  }

  /**
   * Start-up stage B (architecture.md 6.1 step 8): read the saved choices, the phone and the status; give the plugin the
   * settings, the places and the marks; drain the outbox exactly once into visited marks; take pending notification taps
   * and open them. Never throws, never prompts.
   */
  async function stageB(): Promise<void> {
    await controller.load()
    // The hand-over comes first, in the design's order (alerts.md 2.2); reading the phone's state follows it.
    const r = await handOver(handoverDeps(), marksSync)
    controller.adopt({ status: r.status, dataReady: alerts.available ? r.dataReady : data.open })
    await controller.refresh()
    handedOver.value = true
    await listen()
    if (taps !== null) await taps.handleAll(r.taps)
    else if (r.taps.length > 0) log.warn('alerts', 'notification taps arrived before the screens could open them', { n: r.taps.length })
    await controller.syncWhileOpen()
  }

  // ---- what changes while the app runs ----
  watch(
    () => marks.revision,
    () => {
      if (!handedOver.value) return
      // Only the phone's plugin keeps marks of its own; a page holds them itself.
      if (alerts.available) void marksSync.sync(markIds())
      void controller.marksChanged()
    },
  )
  watch(
    () => settings.units,
    () => {
      if (handedOver.value) void controller.unitsChanged()
    },
  )
  // Signed in or out (I-25; also when stage B restores a sign-in after the hand-over): the plugin is told whether alerts
  // carry "Mark visited", and once marking is allowed the visits waiting in the outbox are applied.
  watch(
    () => account.canWrite,
    (on) => {
      if (!handedOver.value) return
      void (async () => {
        await controller.markingChanged()
        if (on && alerts.available) await applyOutbox()
      })().catch((e: unknown) => log.warn('alerts', 'the change of sign-in could not be handed to the plugin', { error: e instanceof Error ? e.message : String(e) }))
    },
  )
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
  /** What the menu row says (menuRows.ts): off, the while-open mode, exploring, or "needs your attention". */
  const menuState = computed<'off' | 'open' | 'exploring' | 'problem'>(() => {
    const s = state.value
    if (s.prefs.mode === 'off') return 'off'
    const st = s.setup.state
    if (s.prefs.mode === 'exploring') return st === 'running' ? 'exploring' : st === 'paused' || st.endsWith('_refused') || st === 'location_approximate' || st === 'location_services_off' ? 'problem' : 'exploring'
    return st === 'location_refused' || st === 'location_approximate' ? 'problem' : 'open'
  })

  return {
    state, mode, setup, card, menuState, handedOver,
    attachNavigation, stageB, controller,
    /** "Mark visited" on the card: true once the visit is written. The confirmation is the caller's (nearby.visited_done). */
    async cardVisited(): Promise<string | null> {
      const name = await controller.cardVisited()
      if (name !== null) void ui.toast(t('nearby.visited_done', { name }))
      return name
    },
    hasNavigation: () => navigation !== null,
  }
})
