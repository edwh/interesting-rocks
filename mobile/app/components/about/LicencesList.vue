<script setup lang="ts">
// Open-source licences (ux.md S-21): one row per part the app is built from, with its version and licence; a row
// opens its licence text below it.
import { ref } from 'vue'
import { t } from '@rocks/core/text'
import Icon from '~/components/ui/Icon.vue'
import type { LicenceFile } from './licences'

defineProps<{ file: LicenceFile | null; loading: boolean }>()
const open = ref<string | null>(null)

function toggle(key: string): void {
  open.value = open.value === key ? null : key
}
</script>

<template>
  <div class="licences" data-testid="licences">
    <p v-if="loading" role="status">{{ t('common.loading') }}</p>
    <p v-else-if="file === null" role="alert">{{ t('error.unknown') }}</p>
    <ul v-else class="licence-rows">
      <li v-for="p in file.packages" :key="`${p.name}@${p.version}`" class="licence-row">
        <button
          type="button"
          class="licence-head"
          :aria-expanded="open === `${p.name}@${p.version}`"
          :data-testid="`licence-${p.name}`"
          @click="toggle(`${p.name}@${p.version}`)"
        >
          <span class="licence-name">{{ p.name }}</span>
          <span class="licence-meta">{{ p.version }} · {{ p.licence }}</span>
          <Icon :name="open === `${p.name}@${p.version}` ? 'chevron-up' : 'chevron-down'" />
        </button>
        <pre v-if="open === `${p.name}@${p.version}`" class="licence-text" data-testid="licence-text">{{ file.texts[p.textId] ?? '' }}</pre>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.licence-rows { list-style: none; margin: 0; padding: 0; }
.licence-row { border-bottom: 1px solid var(--rule); }
.licence-head {
  display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-1) var(--s-3); width: 100%; min-height: var(--row);
  padding: var(--s-2) 0; border: 0; background: transparent; color: var(--ink); font: inherit; text-align: left;
}
.licence-name { flex: 1 1 auto; font-size: var(--fs-body); line-height: var(--lh-body); }
.licence-meta { color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small); }
.licence-text {
  margin: 0 0 var(--s-3); padding: var(--s-3); white-space: pre-wrap; overflow-wrap: anywhere;
  font-family: var(--mono); font-size: var(--fs-mono); line-height: var(--lh-mono); background: var(--panel); border-radius: var(--r-ctl);
}
</style>
