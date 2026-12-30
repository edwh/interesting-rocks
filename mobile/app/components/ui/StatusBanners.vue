<script setup lang="ts">
// The persistent notes start-up can raise over the map (architecture.md 6.2): the user database is running in memory,
// the places layer could not be loaded (with Retry), data that needs a newer app, a newer version of the app that the
// server recommends (S-28, put away for that version), the layers an update added (S-19, there until it is closed), and
// the thank you for a correction that is on the map (S-13, there until it is closed).
// None of them blocks anything.
import { ref } from 'vue'
import { t, tn } from '@rocks/core/text'
import { BOOT_WORDS, bootText } from '~/lib/boot/words'
import type { Banner, Notice } from '~/lib/boot/boot'
import type { Thanks } from '~/lib/reports/thanks'

/** The layers an update added, and whether any of them is still switched off. */
export interface NewLayersNote {
  names: readonly string[]
  off: boolean
}

defineProps<{
  banners: Record<Banner, boolean>
  notices: Record<Notice, boolean>
  /** A newer version people are told to update to (S-28), or null. */
  newer?: string | null
  /** "New on the map" (S-19), or null. */
  newLayers?: NewLayersNote | null
  /** The corrections that are on the map and not thanked for yet (S-13), or null. */
  thanks?: Thanks | null
}>()
const emit = defineEmits<{ 'retry-pins': []; update: []; 'dismiss-newer': []; 'close-new-layers': []; 'close-thanks': []; 'see-place': [placeId: string] }>()
const noticeHidden = ref(false)
</script>

<template>
  <div class="banners" data-testid="status-banners">
    <p v-if="banners.userdb_memory" class="banner" role="status" data-testid="banner-userdb">
      {{ bootText(BOOT_WORDS.userdb_memory) }}
    </p>
    <p v-if="banners.pins_failed" class="banner" role="status" data-testid="banner-pins">
      <span>{{ bootText(BOOT_WORDS.pins_failed) }}</span>
      <button type="button" class="banner-btn" data-testid="banner-pins-retry" @click="emit('retry-pins')">
        {{ bootText(BOOT_WORDS.pins_retry) }}
      </button>
    </p>
    <p v-if="notices.data_needs_newer_app && !noticeHidden" class="banner" role="status" data-testid="banner-newer-app">
      <span>{{ t('data.incompatible') }}</span>
      <button type="button" class="banner-btn" data-testid="banner-newer-app-close" @click="noticeHidden = true">
        {{ t('common.close') }}
      </button>
    </p>
    <p v-if="newer" class="banner" role="status" data-testid="banner-update">
      <span>{{ t('update.newer') }}</span>
      <span class="banner-btns">
        <button type="button" class="banner-btn" data-testid="banner-update-open" @click="emit('update')">{{ t('update.button') }}</button>
        <button type="button" class="banner-btn" data-testid="banner-update-close" @click="emit('dismiss-newer')">{{ t('common.close') }}</button>
      </span>
    </p>
    <section v-if="thanks" class="banner banner-list" role="status" data-testid="banner-thanks">
      <div class="banner-head">
        <strong>{{ t('thanks.title') }}</strong>
        <button type="button" class="banner-btn" data-testid="banner-thanks-close" @click="emit('close-thanks')">{{ t('common.close') }}</button>
      </div>
      <template v-if="thanks.places.length === 1">
        <p class="banner-first">{{ t(thanks.here ? 'thanks.here' : 'thanks.web', { place: thanks.places[0]!.name }) }}</p>
        <button v-if="thanks.here" type="button" class="banner-main" data-testid="banner-thanks-see" @click="emit('see-place', thanks.places[0]!.placeId)">{{ t('thanks.see') }}</button>
      </template>
      <template v-else>
        <p class="banner-first">{{ t(thanks.here ? 'thanks.here_many' : 'thanks.web_many') }}</p>
        <ul>
          <li v-for="p in thanks.places" :key="p.placeId">
            <button v-if="thanks.here" type="button" class="banner-link" @click="emit('see-place', p.placeId)">{{ p.name }}</button>
            <template v-else>{{ p.name }}</template>
          </li>
        </ul>
      </template>
    </section>
    <section v-if="newLayers" class="banner banner-list" role="status" data-testid="banner-new-layers">
      <div class="banner-head">
        <strong>{{ t('data.new_layers') }}</strong>
        <button type="button" class="banner-btn" data-testid="banner-new-layers-close" @click="emit('close-new-layers')">{{ t('common.close') }}</button>
      </div>
      <ul>
        <li v-for="name in newLayers.names" :key="name">{{ name }}</li>
      </ul>
      <p v-if="newLayers.off" data-testid="banner-new-layers-off">{{ tn('data.new_layers_on', newLayers.names.length) }}</p>
    </section>
  </div>
</template>

<style scoped>
/* Above the map's bottom row (Filters, List, Locate) and the credit over it, and beside the zoom buttons, so that the
   note covers no control and never the credit (D-UX-19). It grows up from there, and never as far as the search bar and
   "Start exploring" under it; in a low window (a phone on its side) it may cover that button, until it is closed. */
.banners {
  position: fixed; left: var(--cover-left, 0px); right: calc(var(--target) + var(--s-5) + var(--s-3) + var(--safe-right)); z-index: 20;
  bottom: calc(var(--bottom-clear, 0px) + var(--safe-bottom) + var(--s-5) + var(--target) + var(--s-3) + var(--s-3) + 2.25rem + var(--s-3));
  top: calc(var(--safe-top) + var(--s-3) + var(--target) + var(--s-3) + var(--target) + var(--s-3)); display: flex; flex-direction: column; justify-content: flex-end; gap: var(--s-2);
  padding: 0 var(--s-3) var(--s-3); pointer-events: none;
}
@media (max-height: 480px) { .banners { top: calc(var(--safe-top) + var(--s-3) + var(--target) + var(--s-5)); } }
/* A wide window (ux.md 1.5): beside an open side panel (left above), and no wider than a line reads well. */
.is-wide .banners { max-width: 36rem; padding-left: calc(var(--s-3) + var(--safe-left)); }
.banner {
  flex: none; pointer-events: auto; display: flex; align-items: center; justify-content: space-between; gap: var(--s-4);
  margin: 0; padding: var(--s-3) var(--s-5); min-height: var(--target);
  background: var(--panel); color: var(--ink); border: 1px solid var(--edge); border-radius: var(--r-panel);
  box-shadow: var(--shadow-float); font-size: var(--fs-small); line-height: var(--lh-small);
}
.banner-btns { display: flex; gap: var(--s-2); }
/* A list under its heading, with Close beside the heading. Where there is not the room (a small phone, large text) the
   list scrolls, and the heading and Close stay in reach. */
.banner-list { flex: 0 1 auto; display: block; min-height: 0; padding-top: 0; padding-bottom: 0; overflow-y: auto; }
/* The room under the last line. While there is more to scroll to it lies over the text at the foot and fades it. */
.banner-list::after {
  content: ''; position: sticky; bottom: 0; display: block; height: var(--s-5); pointer-events: none;
  background: linear-gradient(transparent, var(--panel));
}
.banner-head { position: sticky; top: 0; padding-top: var(--s-2); display: flex; align-items: center; justify-content: space-between; gap: var(--s-4); background: var(--panel); }
.banner-list ul { margin: 0; padding: 0 0 0 1.1em; }
.banner-list p { margin: var(--s-3) 0 0; }
.banner-list .banner-first { margin-top: 0; }
.banner-main {
  display: block; width: 100%; min-height: var(--target); margin-top: var(--s-4); padding: 0 var(--s-5); border: 0; border-radius: var(--r-panel);
  background: var(--open); color: var(--on-open); font: inherit; font-weight: 600;
}
.banner-link { min-height: var(--target); padding: 0; border: 0; background: transparent; color: var(--sand); font: inherit; font-weight: 600; text-align: left; }
.banner-btn { border: 0; background: transparent; color: var(--sand); font-weight: 600; min-height: var(--target); }
</style>
