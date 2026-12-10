<script setup lang="ts">
// S-21 About, the container (ux.md section C, P): the version from the configuration, whether the developer corner
// is on (always in debug builds; in release once the version is tapped seven times, remembered), the snackbar that
// says so, and "Source code and corrections", which opens the website. Other rows go out as `open`.
import { computed, inject, onMounted, ref } from 'vue'
import { ACCOUNT_ACCESS_KEY } from '~/lib/account/access'
import { t } from '@rocks/core/text'
import { useServices } from '~/composables/useServices'
import { useUiStore } from '~/stores/ui'
import { isDevOn, setDevOn } from '~/components/settings/devCorner'
import AboutView from './AboutView.vue'
import type { AboutTarget } from './AboutView.vue'

defineProps<{ dataDate: string | null }>()
const emit = defineEmits<{ open: [target: Exclude<AboutTarget, 'source'>] }>()

const { config, prefs, clock, links, log } = useServices()
const ui = useUiStore()
const devOn = ref(config.build !== 'release')
// the rules for photos, comments and places, only while the server has one of them on (photos.md 9.2, ux.md 1.4, comments.md 4.2)
const access = inject(ACCOUNT_ACCESS_KEY, null)
const rules = computed(() => access?.photosOn.value === true || access?.placesOn.value === true || access?.commentsOn.value === true)

onMounted(async () => {
  devOn.value = await isDevOn(prefs, config.build)
})

async function turnOn(): Promise<void> {
  devOn.value = true
  ui.toast(t('about.dev_on'))
  await setDevOn(prefs).catch((e: unknown) => log.warn('about', 'could not remember the developer corner', { error: String(e) }))
}

function open(target: AboutTarget): void {
  if (target === 'source') {
    void links.openExternal(config.websiteUrl).catch((e: unknown) => log.warn('about', 'could not open the website', { error: String(e) }))
    return
  }
  emit('open', target)
}
</script>

<template>
  <AboutView :version="config.version" :data-date="dataDate" :dev-on="devOn" :rules="rules" :now="() => clock.monotonic()" @open="open" @dev-on="turnOn" />
</template>
