// The app's own state (architecture.md 5.2): the start-up stage, a fatal start-up error, the banners and notices that
// start-up raises, the configuration and the version. It implements the sink the boot sequence reports to. Nothing is
// saved. The rules are lib/boot/boot.ts.
import { computed, ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import type { RuntimeConfig } from '@rocks/core/config'
import type { Banner, BootSink, Fatal, Notice } from '~/lib/boot/boot'
import type { BootStage } from '~/lib/testhooks'

/** What the fatal screen's buttons and the banners' Retry call: the boot sequence registers them. */
export interface BootActions {
  retry(): Promise<void>
  reinstall(): Promise<void>
  retryPins(): Promise<void>
}

export const useAppStore = defineStore('app', () => {
  const name = ref('Interesting Rocks')
  const version = ref(typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0')
  const title = computed(() => `${name.value} ${version.value}`)

  const stage = ref<BootStage>('html')
  const fatal = ref<Fatal | null>(null)
  /** 0 up to 1 while the first start copies the bundled places; null otherwise. */
  const progress = ref<number | null>(null)
  const banners = ref<Record<Banner, boolean>>({ userdb_memory: false, pins_failed: false })
  const notices = ref<Record<Notice, boolean>>({ data_needs_newer_app: false })
  const config = shallowRef<RuntimeConfig | null>(null)
  let actions: BootActions | null = null

  /** The map and its layers can be shown: start-up has got past the places and the user database. */
  const mapVisible = computed(() => fatal.value === null && !['html', 'config', 'prefs', 'data'].includes(stage.value))
  const buildKind = computed(() => config.value?.build ?? 'debug')
  const isRelease = computed(() => buildKind.value === 'release')

  /** What the boot sequence writes to. */
  const sink: BootSink = {
    setStage: (s) => (stage.value = s),
    setProgress: (p) => (progress.value = p),
    setFatal: (f) => (fatal.value = f),
    setBanner: (b, on) => (banners.value = { ...banners.value, [b]: on }),
    setNotice: (n, on) => (notices.value = { ...notices.value, [n]: on }),
  }

  function setConfig(c: RuntimeConfig): void {
    config.value = c
    version.value = c.version
  }
  function registerBoot(a: BootActions): void {
    actions = a
  }
  const retry = () => actions?.retry() ?? Promise.resolve()
  const reinstall = () => actions?.reinstall() ?? Promise.resolve()
  const retryPins = () => actions?.retryPins() ?? Promise.resolve()

  return {
    name, version, title, stage, fatal, progress, banners, notices, config, mapVisible, buildKind, isRelease,
    sink, setConfig, registerBoot, retry, reinstall, retryPins,
  }
})
