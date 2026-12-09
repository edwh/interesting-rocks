<script setup lang="ts">
// One saved place that left the map (ux.md S-19 "Places that left the map", data.md 7.3): its saved name and layer, with
// Keep (hidden from the notice and this list, never from the person's lists), Find it (the map at its saved position)
// and Relink (the person picks the place it became). For a relink the app guessed and is not sure of, the question
// "Is this the same place?" with Yes, it is and No, choose another.
import { t } from '@rocks/core/text'
import type { GonePlace } from '~/lib/data/dataService'

const props = defineProps<{ place: GonePlace; layerName: string }>()
const emit = defineEmits<{ keep: []; find: []; relink: []; confirm: []; reject: [] }>()
</script>

<template>
  <li class="gone" :data-testid="`gone-row-${props.place.id}`">
    <template v-if="place.kind === 'gone'">
      <p class="gone-name">{{ place.name }}</p>
      <p v-if="layerName" class="gone-layer">{{ layerName }}</p>
      <div class="gone-actions">
        <button type="button" class="gone-btn" data-testid="gone-keep" @click="emit('keep')">{{ t('data.gone.keep') }}</button>
        <button type="button" class="gone-btn" data-testid="gone-find" @click="emit('find')">{{ t('data.gone.find') }}</button>
        <button type="button" class="gone-btn" data-testid="gone-relink" @click="emit('relink')">{{ t('data.gone.relink') }}</button>
      </div>
    </template>
    <template v-else>
      <p class="gone-name">{{ t('data.gone.confirm_head') }}</p>
      <p class="gone-layer">{{ t('data.gone.confirm_body', { old: place.name, new: place.newName }) }}</p>
      <p v-if="layerName" class="gone-layer">{{ layerName }}</p>
      <div class="gone-actions">
        <button type="button" class="gone-btn" data-testid="gone-confirm-yes" @click="emit('confirm')">{{ t('data.gone.confirm_yes') }}</button>
        <button type="button" class="gone-btn" data-testid="gone-confirm-no" @click="emit('reject')">{{ t('data.gone.confirm_no') }}</button>
      </div>
    </template>
  </li>
</template>

<style scoped>
.gone { padding: var(--s-3) 0; border-top: 1px solid var(--edge); list-style: none; }
.gone-name { margin: 0; font-weight: 600; }
.gone-layer { margin: var(--s-1) 0 0; color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small); }
.gone-actions { display: flex; flex-wrap: wrap; gap: var(--s-2); margin-top: var(--s-2); }
.gone-btn {
  min-height: var(--target); padding: 0 var(--s-4); border: 1px solid var(--edge); border-radius: var(--r-ctl);
  background: var(--panel); color: var(--ink); font: inherit;
}
</style>
