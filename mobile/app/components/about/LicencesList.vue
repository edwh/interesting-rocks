<script setup lang="ts">
// Open-source licences (ux.md S-21): one row per part the app is built from, with its version and licence; a row
// opens its licence text below it. A native library of the APK (review 2, AP-04) also shows its holder and the
// libraries it covers; one used under its maker's own terms (Google Play services, decision I-13) says so and links
// the terms, which leave the app through the page (`open-link`).
import { ref } from 'vue'
import { t } from '@rocks/core/text'
import Icon from '~/components/ui/Icon.vue'
import type { LicenceFile } from './licences'

defineProps<{ file: LicenceFile | null; loading: boolean }>()
const emit = defineEmits<{ 'open-link': [url: string] }>()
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
          <span class="licence-meta">{{ p.version ? `${p.version} · ${p.licence}` : p.licence }}</span>
          <span v-if="p.terms" class="licence-meta licence-terms">{{ t('licences.terms') }}</span>
          <span v-if="p.ads" class="licence-meta licence-ads" data-testid="licence-ads-only">{{ t('licences.ads_only') }}</span>
          <Icon :name="open === `${p.name}@${p.version}` ? 'chevron-up' : 'chevron-down'" />
        </button>
        <template v-if="open === `${p.name}@${p.version}`">
          <p v-if="p.holder" class="licence-meta">{{ t('licences.holder', { holder: p.holder }) }}</p>
          <p v-if="p.terms" class="licence-link-row">
            <a :href="p.homepage" data-testid="licence-link" @click.prevent="emit('open-link', p.homepage)">{{ t('licences.terms_link') }}</a>
          </p>
          <template v-if="p.parts && p.parts.length > 0">
            <p class="licence-meta">{{ t('licences.includes') }}</p>
            <ul class="licence-parts" data-testid="licence-parts">
              <li v-for="part in p.parts" :key="part">{{ part }}</li>
            </ul>
          </template>
          <pre class="licence-text" data-testid="licence-text">{{ file.texts[p.textId] ?? '' }}</pre>
        </template>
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
.licence-meta { margin: 0 0 var(--s-2); color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small); }
.licence-head .licence-meta { margin: 0; }
.licence-terms, .licence-ads { flex-basis: 100%; }
.licence-link-row { margin: 0 0 var(--s-2); }
.licence-link-row a { color: inherit; display: inline-block; min-height: var(--target); line-height: var(--target); }
.licence-parts {
  margin: 0 0 var(--s-2); padding-left: var(--s-4); font-family: var(--mono); font-size: var(--fs-mono); line-height: var(--lh-mono);
  overflow-wrap: anywhere;
}
.licence-text {
  margin: 0 0 var(--s-3); padding: var(--s-3); white-space: pre-wrap; overflow-wrap: anywhere;
  font-family: var(--mono); font-size: var(--fs-mono); line-height: var(--lh-mono); background: var(--panel); border-radius: var(--r-ctl);
}
</style>
