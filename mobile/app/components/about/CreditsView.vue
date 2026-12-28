<script setup lang="ts">
// Credits and sources (ux.md S-21, REQ-13): one scrolling page. Every layer of the places is listed, on or off,
// with its attribution, licence and fetch date (from the places, so right after an update); then the photo, map
// and search credits. Links leave the app through the page (`open-link`), never by themselves.
import { t } from '@rocks/core/text'
import { fmtDate } from '@rocks/core/format'
import type { Credits } from '@rocks/core/credits'
import { SOCIETY } from '@rocks/core/places'
import SocietyCredit from '~/components/place/SocietyCredit.vue'
import SettingRow from '~/components/settings/SettingRow.vue'

defineProps<{ credits: Credits }>()
const emit = defineEmits<{ 'open-link': [url: string]; 'open-source': [] }>()
</script>

<template>
  <div class="credits" data-testid="credits">
    <section>
      <h2 class="credits-head">{{ t('credits.places_head') }}</h2>
      <p>{{ t('credits.places_body') }}</p>
      <p v-if="credits.licenceNotice" class="credits-small">{{ credits.licenceNotice }}</p>
    </section>

    <section v-if="credits.society" data-testid="credits-society">
      <h2 class="credits-head">{{ t('credits.society_head', { society: SOCIETY.name }) }}</h2>
      <SocietyCredit big :revised="credits.society.revised">
        <p><strong>{{ t('credits.society_what', { society: SOCIETY.name }) }}</strong></p>
        <p>{{ t('credits.society_work') }}</p>
        <p>{{ t('credits.society_more', { charity: SOCIETY.charity }) }}</p>
        <template #link><a :href="SOCIETY.url" @click.prevent="emit('open-link', SOCIETY.url)">{{ SOCIETY.shortUrl }}</a></template>
      </SocietyCredit>
    </section>

    <section>
      <h2 class="credits-head">{{ t('credits.layers_head') }}</h2>
      <ul class="credits-layers">
        <li v-for="l in credits.layers" :key="l.key" class="credits-layer" :data-testid="`credit-layer-${l.key}`">
          <p class="credits-line">{{ t('credits.layer_line', { layer: l.name, attribution: l.attribution }) }}</p>
          <p class="credits-small">
            <span>{{ l.licence }}</span>
            <template v-for="link in l.licenceLinks" :key="link.url">
              · <a :href="link.url" @click.prevent="emit('open-link', link.url)">{{ link.name }}</a>
            </template>
          </p>
          <p v-if="l.source.trim()" class="credits-small" data-testid="credit-source">{{ t('credits.source_line', { source: l.source }) }}</p>
          <p v-if="l.fetched" class="credits-small">{{ t('credits.fetched', { date: fmtDate(l.fetched, 'long') }) }}</p>
        </li>
      </ul>
    </section>

    <section>
      <h2 class="credits-head">{{ t('credits.photos_head') }}</h2>
      <p>{{ t('credits.photos_body') }}</p>
    </section>

    <section>
      <h2 class="credits-head">{{ t('credits.map_head') }}</h2>
      <p>
        <a :href="credits.map.onMap.href" @click.prevent="emit('open-link', credits.map.onMap.href)">{{ credits.map.onMap.text }}</a>
      </p>
      <p>{{ t('credits.map_body') }}</p>
      <p class="credits-small">{{ credits.map.overview }}</p>
    </section>

    <section>
      <h2 class="credits-head">{{ t('credits.search_head') }}</h2>
      <p>{{ t('credits.search_body') }}</p>
    </section>

    <SettingRow :label="t('credits.source')" testid="credits-source" @open="emit('open-source')" />
  </div>
</template>

<style scoped>
.credits { font-size: var(--fs-body); line-height: var(--lh-body); }
.credits p { margin: 0 0 var(--s-2); }
.credits-head { margin: var(--s-5) 0 var(--s-2); font-family: var(--serif); font-size: var(--fs-place-name); line-height: var(--lh-place-name); }
.credits-layers { list-style: none; margin: 0; padding: 0; }
.credits-layer { padding: var(--s-2) 0; border-bottom: 1px solid var(--rule); }
.credits-line { margin: 0; }
.credits-small { color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small); }
.credits a { color: inherit; display: inline-block; min-height: var(--target); min-width: var(--target); line-height: var(--target); }
</style>
