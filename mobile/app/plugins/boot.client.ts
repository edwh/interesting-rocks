// Starts the app (architecture.md section 6): stage A runs at once so the start screen can report progress; stage B
// starts when the app has mounted and stage A is over. Also wires the back button, the link handling, the debug
// commands and the test seam's handles.
import { computed, h, render } from 'vue'
import type { Router } from 'vue-router'
import NearbyHost from '~/components/alerts/NearbyHost.vue'
import { ALERTS_CHROME_KEY } from '~/composables/useAlertsChrome'
import { REQUIRED_DISCLOSURE_VERSION } from '~/lib/alerts/setup'
import { createAnsweredLinks } from '~/lib/account/answeredLinks'
import { createLinkOpener, isPersonLink } from '~/lib/boot/links'
import { buildTestApi } from '~/lib/boot/api'
import { Boot } from '~/lib/boot/boot'
import { watchInsets } from '~/lib/boot/insets'
import { wireBoot } from '~/lib/boot/wire'
import { LAYER, pressBack } from '~/lib/layers'
import { takeMenuMark } from '~/lib/menuReturn'
import { ROUTE } from '~/lib/routes'
import { delays, setApi } from '~/lib/testhooks'
import { ACCOUNT_ACCESS_KEY } from '~/lib/account/access'
import { createAccountAccess } from '~/lib/account/createAccess'
import { useAccountStore } from '~/stores/account'
import { useAlertsStore } from '~/stores/alerts'
import { useAppStore } from '~/stores/app'
import { useDataStore } from '~/stores/data'
import { useLocationStore } from '~/stores/location'
import { useMapStore } from '~/stores/map'
import { useMarksStore } from '~/stores/marks'
import { useSettingsStore } from '~/stores/settings'
import { useSyncStore } from '~/stores/sync'
import { useUiStore } from '~/stores/ui'
import { useUpgradeStore } from '~/stores/upgrade'
import type { Services } from '@rocks/core/ports'
import { todayLocal } from '@rocks/core/places'
import { t } from '@rocks/core/text'

// Replaced by the build: 'release' removes the debug commands from the bundle altogether.
declare const __IR_BUILD__: string

export default defineNuxtPlugin({
  name: 'boot',
  dependsOn: ['services'],
  async setup(nuxtApp) {
    const services = nuxtApp.$services as Services
    const router = nuxtApp.$router as Router
    const pinia = nuxtApp.$pinia
    const app = useAppStore(pinia)
    const ui = useUiStore(pinia)
    app.setConfig(services.config)
    // A version the server has refused opens on the Update screen (S-28, REQ-26), before anything else and with no connection.
    const upgrade = useUpgradeStore(pinia)
    await upgrade.load()

    // Layers belong to the page they were opened on: going to another route closes them all (architecture.md 7.2).
    router.beforeEach(() => {
      ui.closeAll()
    })
    router.afterEach((to) => {
      const state = window.history.state as { position?: number } | null
      ui.setRouteDepth(state?.position ?? 0)
      // Back to a map entry left through a Menu row opens the Menu again, as the person left it (lib/menuReturn.ts).
      if (to.path === ROUTE.MAP && takeMenuMark(window.history)) ui.openLayer(LAYER.MENU)
    })

    const wired = await wireBoot({
      services,
      pinia,
      delays: delays(),
      router: { replace: (p) => router.replace(p), currentRoutePath: () => router.currentRoute.value.path },
    })

    let debug: ((command: string, params: Record<string, string>) => Promise<void>) | undefined
    if (__IR_BUILD__ !== 'release' && services.config.build !== 'release') {
      const { createDebugCommands } = await import('~/lib/debug/DebugCommands')
      debug = createDebugCommands({
        prefs: services.prefs,
        links: services.links,
        beacon: services.beacon,
        log: services.log,
        config: services.config,
        openLayer: (kind, key) => ui.openLayer(kind, { key }),
        openLink: (u) => openLink(u),
        snapshot: () => ({ stage: boot.stage(), route: router.currentRoute.value.path, layerDepth: ui.depth }),
        resetPlaces: wired.resets.resetPlaces,
        resetUser: wired.resets.resetUser,
        // The emulator scripts cannot tap the card (a WebView is not readable by uiautomator), so they mark by id.
        markPlace: async (id, as) => {
          const dataStore = useDataStore(pinia)
          const marks = useMarksStore(pinia)
          const row = await dataStore.places?.byId(id)
          if (!row) throw new Error(`mark: no place ${id}`)
          const snap = { placeId: row.id, name: row.name, layer: dataStore.layers.find((l) => l.idx === row.layer)?.key ?? '', lat5: row.lat5, lon5: row.lon5 }
          if (useAccountStore(pinia).canWrite) {
            if (as === 'visited') await marks.markVisited(snap)
            else if (as === 'wishlist') await marks.setWanted(snap)
            else {
              await marks.clearVisited(id)
              await marks.clearWanted(id)
            }
            return
          }
          // Signed out the app writes no mark (decision I-25). A debug build can still put one on the phone as a build from
          // before the rule left it, for the tests and emulator scripts of what happens to marks already there (a data
          // update, a restart, the first sign-in).
          const user = dataStore.user
          if (user === null) throw new Error('mark: the user database is not open')
          const now = services.clock.now()
          if (as === 'visited') await user.setVisited(snap, todayLocal(services.clock), 'local', now)
          else if (as === 'wishlist') await user.setWishlist(snap, todayLocal(services.clock), now)
          else {
            await user.clearVisited(id, now)
            await user.clearWishlist(id, now)
          }
          await marks.load()
        },
        locate: async () => void (await useLocationStore(pinia).start()),
        signIn: (email) => useAccountStore(pinia).submit(email),
        marksCount: () => ({ visited: useMarksStore(pinia).visited.size, wishlist: useMarksStore(pinia).wanted.size }),
        navigate: async (path) => void (await router.push(path)),
        // The emulator scripts choose Exploring, accept the disclosure and press Start in one command; the permissions are
        // the phone's to give (the scripts grant them with adb, or the screen asks for them).
        exploreStart: async () => {
          const c = useAlertsStore(pinia).controller
          await c.setMode('exploring')
          if (c.state.prefs.disclosureVersion < REQUIRED_DISCLOSURE_VERSION) await c.acceptDisclosure() // the mode is exploring here
          await c.refresh()
          await c.start()
        },
        exploreStop: async () => void (await useAlertsStore(pinia).controller.stop()),
        alertsSettings: async (patch) => useAlertsStore(pinia).controller.changeSettings(patch),
        alertsState: () => {
          const s = useAlertsStore(pinia).state
          return { mode: s.prefs.mode, state: s.setup.state }
        },
      })
    }

    // Accounts (milestone 4): what the screens reach the server, the report outbox and the sync engine through, and the sign-in
    // link that opened the app. The side itself is built in stage B (lib/boot/wire.ts); until then actions wait for it.
    const account = useAccountStore(pinia)
    nuxtApp.vueApp.provide(ACCOUNT_ACCESS_KEY, createAccountAccess({ account, sync: useSyncStore(pinia), router: { push: (to) => router.push(to) } }))

    /** A link arrived while the app was running (for the first-start offer of alerts, I-27). */
    let linkArrived = false
    const openLink = createLinkOpener({
      config: services.config,
      log: services.log,
      toast: (text) => void ui.toast(text),
      findPlace: wired.linkDeps.findPlace,
      showPlace: wired.linkDeps.showPlace,
      // A verified sign-in link goes straight to "Signing you in…" and approves with this phone's own bearer. The
      // opener shows the screen and does not wait for the approval (lib/boot/links.ts says why).
      signIn: {
        show: async () => {
          if (router.currentRoute.value.path !== ROUTE.SIGNIN) await router.push(ROUTE.SIGNIN)
        },
        approve: (token) => account.openLink(token),
        answered: createAnsweredLinks({ prefs: services.prefs }),
      },
      debug,
    })
    wired.deps.openLink = openLink

    // Nearby alerts: what a tap on a notification (or on the in-app card) opens. The layers belong to the page they were
    // opened on, so the route is the map first (a route change closes every layer).
    const onMap = async (): Promise<void> => {
      if (router.currentRoute.value.path !== ROUTE.MAP) await router.replace(ROUTE.MAP)
    }
    const alertsNav = {
      openPlace: async (id: string): Promise<void> => {
        const at = await wired.linkDeps.findPlace(id)
        if (at === null) void ui.toast(t('link.unknown'))
        else await wired.linkDeps.showPlace(id, at)
      },
      openPlaces: (ids: string[]): void => {
        void onMap().then(() => ui.openLayer(LAYER.CHOOSER, { props: { placeIds: ids } }))
      },
      openWay: (id: string): void => {
        void onMap().then(() => ui.openLayer(LAYER.WAY, { key: id, props: { placeId: id } }))
      },
      openAlerts: (): void => void router.push(ROUTE.ALERTS),
      // The first-start offer of nearby alerts (I-27) comes only on the map, and never when a link opened the app or a
      // place in it (a notification is known to the alerts store itself).
      onMap: (): boolean => router.currentRoute.value.path === ROUTE.MAP,
      openedByLink: (): boolean => boot.openedByLink() || linkArrived || useMapStore(pinia).placeOpened,
    }
    const alertsStore = useAlertsStore(pinia)
    alertsStore.attachNavigation(alertsNav)
    // What the menu row, the Settings row and the map's button to start and stop exploring say and do about nearby alerts.
    nuxtApp.vueApp.provide(ALERTS_CHROME_KEY, {
      menuState: computed(() => alertsStore.menuState),
      exploring: computed(() => alertsStore.exploring),
      stop: () => void alertsStore.offerActions.stopFromMap(),
      canStart: computed(() => alertsStore.canStart),
      turning: computed(() => alertsStore.turning),
      start: () => void alertsStore.offerActions.startFromMap(),
      locateUsed: () => alertsStore.offerActions.locateUsed(),
    })
    // The in-app nearby card (ux.md S-17) is an overlay, not a layer: its own small root, over whatever the person is on.
    const cardHost = document.createElement('div')
    cardHost.dataset.alertsHost = ''
    document.body.appendChild(cardHost)
    // Drawn into the app's own context (its Pinia, services and router), not a second app.
    const cardVnode = h(NearbyHost, {
      openPlace: (id: string) => void alertsNav.openPlace(id),
      openPlaces: alertsNav.openPlaces,
      openWay: alertsNav.openWay,
    })
    cardVnode.appContext = nuxtApp.vueApp._context
    render(cardVnode, cardHost)

    const boot = new Boot(wired.deps)
    // What follows a start that has reached the map: the Welcome sheet on a first start, then the second stage (position
    // permission, connectivity). It follows the first start and also a start that failed and was put right from the
    // fatal screen ("Try again", "Get the places again"), which would otherwise leave the app without connectivity
    // and without its Welcome sheet.
    const mounted = new Promise<void>((resolve) => {
      nuxtApp.hook('app:mounted', () => resolve())
    })
    let linksWatched = false
    const onUrl = (url: string): void => {
      if (isPersonLink(url, services.config)) linkArrived = true
      void openLink(url)
    }
    const afterStageA = async (): Promise<void> => {
      if (boot.stage() !== 'ready') return
      if (!linksWatched) {
        linksWatched = true
        services.appLife.onUrlOpen(onUrl)
      }
      // The Welcome sheet is said once, on a first start, and never over a place a link has just opened.
      const settings = useSettingsStore(pinia)
      if (!settings.welcomeSeen && ui.depth === 0) ui.openLayer(LAYER.WELCOME)
      await mounted
      if (!insetsWatched) {
        insetsWatched = true
        watchInsets(document, window, services.beacon)
      }
      await boot.runStageB()
    }
    let insetsWatched = false
    app.registerBoot({
      retry: async () => {
        await boot.retry()
        await afterStageA()
      },
      reinstall: async () => {
        await boot.reinstall()
        await afterStageA()
      },
      retryPins: () => boot.retryPins(),
    })

    const press = () =>
      pressBack({
        layers: {
          depth: () => ui.depth,
          topKind: () => ui.top?.kind,
          topGuarded: () => ui.topGuarded(),
          closeTop: () => void ui.closeTop(),
          askGuard: () => ui.askGuard(),
        },
        route: { path: () => router.currentRoute.value.path, canGoBack: () => ui.routeDepth > 0 },
        router: { back: () => router.back(), replace: (p) => router.replace(p) },
        appLife: services.appLife,
        blocked: () => upgrade.blocked,
      })
    setApi(
      buildTestApi({
        services,
        stage: () => boot.stage(),
        ready: () => boot.ready(),
        ui,
        router: { push: (p) => router.push(p), path: () => router.currentRoute.value.path },
        pressBack: press,
        openLink,
        idle: async () => {
          await boot.pinsSettled()
          // The browser build writes the user database a moment after each change; a test that reloads waits for it.
          await (services.storage as { flushDb?: () => Promise<void> }).flushDb?.()
          await services.log.flush()
          await useSettingsStore(pinia).settled()
        },
      }),
    )

    // The phone going to the background: write what is pending while there is still time.
    services.appLife.onBackground(() => {
      void services.log.flush()
      void useSettingsStore(pinia).settled()
    })

    void boot.runStageA().then(async () => {
      // A link opens while the app is running even when the first start failed (a later retry may succeed).
      if (!linksWatched) {
        linksWatched = true
        services.appLife.onUrlOpen(onUrl)
      }
      await afterStageA()
    })
  },
})
