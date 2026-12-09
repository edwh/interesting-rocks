<script setup lang="ts">
// The four Access tick boxes (ux.md S-05, BUG-018): a tick means shown. Native checkboxes, so the state and the name
// reach a screen reader as they are. A small drawing beside each shows how that access looks on the map: a plain
// pin, a pin with a second ring, a dashed one. It is not the only signal: the words are there.
import { ACCESS_KEYS } from '@rocks/core/places'
import type { AccessKey } from '@rocks/core/places'
import { t } from '@rocks/core/text'
import type { TextKey } from '@rocks/core/text'

defineProps<{ shown: readonly AccessKey[] }>()
const emit = defineEmits<{ change: [change: { access: AccessKey; shown: boolean }] }>()

const label = (k: AccessKey): string => t(`filters.access_${k}` as TextKey)
const hint = (k: AccessKey): string => t(`filters.access_${k}_hint` as TextKey)
</script>

<template>
  <fieldset class="access" data-testid="access-checks">
    <legend class="group-head">{{ t('filters.access') }} <span class="note">{{ t('filters.access_hint') }}</span></legend>
    <label v-for="k in ACCESS_KEYS" :key="k" class="check" :data-testid="`filters-access-${k}`">
      <input
        type="checkbox" class="box" :checked="shown.includes(k)" :aria-describedby="`hint-access-${k}`"
        :data-testid="`filters-access-${k}-box`" @change="emit('change', { access: k, shown: ($event.target as HTMLInputElement).checked })"
      />
      <span class="swatch" :class="`swatch-${k}`" aria-hidden="true" />
      <span class="words">
        <span class="name">{{ label(k) }}</span>
        <span :id="`hint-access-${k}`" class="hint">{{ hint(k) }}</span>
      </span>
    </label>
  </fieldset>
</template>

<style scoped>
.access { border: 0; margin: 0 0 var(--s-4); padding: 0; min-width: 0; }
.group-head { padding: 0; font-size: var(--fs-label); letter-spacing: var(--ls-label); text-transform: uppercase; color: var(--muted); margin-bottom: var(--s-2); }
.note { text-transform: none; letter-spacing: 0; }
.check { display: flex; align-items: flex-start; gap: var(--s-4); min-height: var(--target); padding: var(--s-2) 0; }
.box { flex: none; width: 1.5rem; height: 1.5rem; margin: 0.5rem; accent-color: var(--sand); }
.swatch { flex: none; width: 16px; height: 16px; margin-top: 0.7rem; box-sizing: border-box; border-radius: var(--r-pill); background: var(--ink); border: 2px solid var(--pin-rim); }
.swatch-limited { box-shadow: 0 0 0 2px var(--ink); }
.swatch-gone { background: var(--panel); border: 2px dashed var(--ink); }
.words { display: flex; flex-direction: column; padding-top: var(--s-3); min-width: 0; }
.name { font-weight: 500; }
.hint { color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small); }
</style>
