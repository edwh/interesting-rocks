<script setup lang="ts">
// S-20 Settings (ux.md): distances, the map's online detail, look, stronger contrast, text size, then the rows that
// lead to Nearby alerts, Account, Places on this phone and About. Every control raises `change` at once; the page
// applies and remembers it.
import { computed } from 'vue'
import { t, tn } from '@rocks/core/text'
import SegmentedControl from './SegmentedControl.vue'
import SettingRow from './SettingRow.vue'
import SwitchRow from './SwitchRow.vue'
import type { SettingsChange, SettingsTarget, SettingsValues, TextSize, Theme, Units } from './settingsModel'

// `adChoices`: the advertising network's consent kit says the person must be able to change their choice (decision I-38);
// the row opens Google's own form (`adChoices`). Never shown where the network is absent.
// `hiddenPeople`: how many people's photos are hidden on this phone (photos.md 9.2), with "Show them again" (`unhide`); null
// (photos off, or nobody hidden) draws no row at all.
// `onlineMap`: this build has a server for online map pictures; without one (decision I-99) there is nothing to switch.
// `email`: the signed-in address, when the Account row's summary is that address (it then shortens in the middle, SettingRow).
withDefaults(
  defineProps<{
    values: SettingsValues
    summaries: { alerts: string; account: string; data: string }
    adChoices?: boolean
    hiddenPeople?: number | null
    onlineMap?: boolean
    email?: string | null
  }>(),
  { adChoices: false, hiddenPeople: null, onlineMap: false, email: null },
)
const emit = defineEmits<{ change: [change: SettingsChange]; open: [target: SettingsTarget]; adChoices: []; unhide: [] }>()

const units = computed(() => [
  { value: 'mi' as Units, label: t('settings.units_mi') },
  { value: 'km' as Units, label: t('settings.units_km') },
])
const themes = computed(() => [
  { value: 'system' as Theme, label: t('settings.theme_system') },
  { value: 'light' as Theme, label: t('settings.theme_light') },
  { value: 'dark' as Theme, label: t('settings.theme_dark') },
])
const sizes = computed(() => [
  { value: 'normal' as TextSize, label: t('settings.text_normal') },
  { value: 'larger' as TextSize, label: t('settings.text_larger') },
  { value: 'largest' as TextSize, label: t('settings.text_largest') },
])
</script>

<template>
  <div class="settings" data-testid="settings">
    <SegmentedControl
      :legend="t('settings.units')"
      :options="units"
      :model-value="values.units"
      testid="settings-units"
      @update:model-value="(v) => emit('change', { key: 'units', value: v })"
    />

    <h2 v-if="onlineMap" class="settings-head">{{ t('settings.map') }}</h2>
    <SwitchRow
      v-if="onlineMap"
      :label="t('settings.online')"
      :hint="t('settings.online_hint')"
      :on="values.onlineTiles"
      testid="settings-online"
      @toggle="(on) => emit('change', { key: 'onlineTiles', value: on })"
    />

    <h2 class="settings-head">{{ t('settings.display') }}</h2>
    <SegmentedControl
      :legend="t('settings.theme')"
      :options="themes"
      :model-value="values.theme"
      testid="settings-theme"
      @update:model-value="(v) => emit('change', { key: 'theme', value: v })"
    />
    <SwitchRow
      :label="t('settings.contrast')"
      :hint="t('settings.contrast_hint')"
      :on="values.contrast"
      testid="settings-contrast"
      @toggle="(on) => emit('change', { key: 'contrast', value: on })"
    />
    <SegmentedControl
      :legend="t('settings.text_size')"
      :options="sizes"
      :model-value="values.textSize"
      testid="settings-text-size"
      @update:model-value="(v) => emit('change', { key: 'textSize', value: v })"
    />
    <p class="settings-hint">{{ t('settings.text_hint') }}</p>

    <nav class="settings-rows">
      <SettingRow :label="t('settings.alerts')" :summary="summaries.alerts" testid="settings-row-alerts" @open="emit('open', 'alerts')" />
      <SettingRow
        :label="t('settings.account')" :summary="summaries.account" :email="email !== null && summaries.account === email"
        testid="settings-row-account" @open="emit('open', 'account')"
      />
      <SettingRow :label="t('settings.data')" :summary="summaries.data" testid="settings-row-data" @open="emit('open', 'data')" />
      <div v-if="hiddenPeople" class="hidden-row" data-testid="settings-row-hidden">
        <span class="hidden-label">{{ tn('settings.hidden_people', hiddenPeople) }}</span>
        <button type="button" class="hidden-unhide" data-testid="settings-unhide" @click="emit('unhide')">{{ t('settings.unhide') }}</button>
      </div>
      <SettingRow
        v-if="adChoices"
        :label="t('settings.ad_choices')"
        :summary="t('settings.ad_choices_summary')"
        testid="settings-row-ad-choices"
        @open="emit('adChoices')"
      />
      <SettingRow :label="t('settings.about')" testid="settings-row-about" @open="emit('open', 'about')" />
    </nav>
  </div>
</template>

<style scoped>
.settings-head {
  margin: var(--s-4) 0 var(--s-2); font-size: var(--fs-label); line-height: var(--lh-label); letter-spacing: var(--ls-label);
  text-transform: uppercase; color: var(--muted); font-weight: 500;
}
.settings-hint { margin: calc(-1 * var(--s-2)) 0 var(--s-4); color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small); }
.settings-rows { margin-top: var(--s-4); border-top: 1px solid var(--rule); }
.hidden-row {
  display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2) var(--s-3); min-height: var(--row); padding: var(--s-2) 0;
  border-bottom: 1px solid var(--rule); font-size: var(--fs-body); line-height: var(--lh-body);
}
.hidden-label { flex: 1; }
.hidden-unhide {
  min-height: var(--target); padding: 0 var(--s-4); border: 1px solid var(--edge); border-radius: var(--r-ctl); background: var(--panel);
  color: var(--ink); font: inherit; font-size: var(--fs-small);
}
</style>
