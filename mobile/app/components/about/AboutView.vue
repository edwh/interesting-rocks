<script setup lang="ts">
// S-21 About (ux.md): the app's name, version and the date of its places, a line about it, then the rows. Tapping
// the version seven times in a row raises `dev-on` (the page turns the corner on and says so). "Suggest a data
// source" is the last row and nothing else leads to it (D-UX-12).
import { t } from '@rocks/core/text'
import { fmtDate } from '@rocks/core/format'
import SettingRow from '~/components/settings/SettingRow.vue'
import icon from '~/assets/brand/icon-192.png'
import { createDevTaps } from './devTaps'

export type AboutTarget = 'credits' | 'licences' | 'privacy' | 'rules' | 'source' | 'suggest' | 'developer'

// `rules`: the row "Rules for photos" (page.rules.title, photos.md 9.2), shown only while the server has photos on.
const props = withDefaults(defineProps<{ version: string; dataDate: string | null; devOn: boolean; now: () => number; rules?: boolean }>(), { rules: false })
const emit = defineEmits<{ open: [target: AboutTarget]; 'dev-on': [] }>()

const taps = createDevTaps(() => props.now())
function tapVersion(): void {
  if (props.devOn) return
  if (taps.tap()) emit('dev-on')
}
</script>

<template>
  <div class="about" data-testid="about">
    <div class="about-id">
      <div class="about-brand">
        <img class="about-mark" :src="icon" width="48" height="48" alt="" data-testid="about-mark" />
        <p class="about-name">{{ t('start.title') }}</p>
      </div>
      <button type="button" class="about-version" data-testid="about-version" @click="tapVersion">
        {{ t('about.version', { v: version }) }}
      </button>
    </div>
    <p v-if="dataDate" class="about-data">{{ t('data.version', { date: fmtDate(dataDate, 'long') }) }}</p>
    <p class="about-lede">{{ t('about.lede') }}</p>

    <nav class="about-rows">
      <SettingRow :label="t('about.credits')" testid="about-credits" @open="emit('open', 'credits')" />
      <SettingRow :label="t('about.licences')" testid="about-licences" @open="emit('open', 'licences')" />
      <SettingRow :label="t('about.privacy')" testid="about-privacy" @open="emit('open', 'privacy')" />
      <SettingRow v-if="rules" :label="t('page.rules.title')" testid="about-rules" @open="emit('open', 'rules')" />
      <SettingRow :label="t('about.source')" testid="about-source" @open="emit('open', 'source')" />
      <SettingRow v-if="devOn" :label="t('about.dev')" testid="about-dev" @open="emit('open', 'developer')" />
      <SettingRow :label="t('about.suggest')" testid="about-suggest" @open="emit('open', 'suggest')" />
    </nav>
  </div>
</template>

<style scoped>
.about-id { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-2); }
.about-brand { display: flex; align-items: center; gap: var(--s-3); }
.about-mark { display: block; flex: none; width: 48px; height: 48px; }
.about-name { margin: 0; font-family: var(--serif); font-size: var(--fs-app-title); line-height: var(--lh-app-title); }
.about-version {
  min-height: var(--target); padding: 0 var(--s-2); border: 0; background: transparent; color: var(--muted);
  font: inherit; font-size: var(--fs-small);
}
.about-data { margin: 0 0 var(--s-2); color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small); }
.about-lede { margin: 0 0 var(--s-4); font-size: var(--fs-body); line-height: var(--lh-body); }
.about-rows { border-top: 1px solid var(--rule); }
</style>
