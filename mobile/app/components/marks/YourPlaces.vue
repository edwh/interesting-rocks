<script setup lang="ts">
// Your places (ux.md S-11): the places the person marked, on two tabs, with or without an account or a connection.
// It draws rows built by lib/place/your-places.ts and raises events; pages/places.vue owns the stores.
import { onMounted, ref, useId } from 'vue'
import { t } from '@rocks/core/text'
import type { YourList, YourPlaceRow } from '~/lib/place/your-places'
import type { AddedRow } from '~/lib/places/rows'
import MiniPin from '~/components/list/MiniPin.vue'
import Icon from '~/components/ui/Icon.vue'

defineProps<{
  tab: YourList
  visited: YourPlaceRow[]
  wanted: YourPlaceRow[]
  /** "Kept on this phone. ..." from keptLine(). */
  kept: string
  /** Signed out (I-25): what an account gives, with Sign in; or that marking is off in this copy; null when signed in. */
  account?: 'signin' | 'noserver' | null
  /**
   * The places the person added (tab "Added by you", new-places.md 2.1 b), or null when the tab is not shown: places are off
   * on the server and none were added, and the page is as it was before.
   */
  added?: AddedRow[] | null
  /** The server has adding places on: the tab holds the button Add a place. */
  canAdd?: boolean
}>()
const emit = defineEmits<{
  back: []
  'sign-in': []
  tab: [tab: YourList]
  'open-place': [id: string]
  'show-on-map': []
  'share-gpx': [tab: YourList]
  'add-place': []
}>()

const heading = ref<HTMLElement | null>(null)
const titleId = `places-title-${useId()}`
onMounted(() => heading.value?.focus({ preventScroll: true }))
</script>

<template>
  <section class="page" :aria-labelledby="titleId" data-testid="page-places">
    <header class="head">
      <button type="button" class="back" data-testid="route-back" :aria-label="t('common.back')" @click="emit('back')">
        <Icon name="back" />
      </button>
      <h1 :id="titleId" ref="heading" class="title" tabindex="-1">{{ t('places.title') }}</h1>
    </header>

    <div v-if="account === 'signin'" class="account" data-testid="places-account">
      <p class="account-body">{{ t('places.account_body') }}</p>
      <button type="button" class="tool" data-testid="places-account-signin" @click="emit('sign-in')">{{ t('places.account_signin') }}</button>
    </div>
    <p v-else-if="account === 'noserver'" class="account account-body" data-testid="places-noserver">{{ t('places.noserver') }}</p>

    <div class="tabs" role="tablist">
      <button
        type="button"
        role="tab"
        class="tab"
        data-testid="places-tab-visited"
        :aria-selected="tab === 'visited'"
        @click="emit('tab', 'visited')"
      >
        {{ t('places.tab_visited', { n: visited.length }) }}
      </button>
      <button
        type="button"
        role="tab"
        class="tab"
        data-testid="places-tab-wanted"
        :aria-selected="tab === 'wanted'"
        @click="emit('tab', 'wanted')"
      >
        {{ t('places.tab_wanted', { n: wanted.length }) }}
      </button>
      <button
        v-if="added"
        type="button"
        role="tab"
        class="tab"
        data-testid="places-tab-added"
        :aria-selected="tab === 'added'"
        @click="emit('tab', 'added')"
      >
        {{ t('places.tab_added', { n: added.length }) }}
      </button>
    </div>

    <div v-if="tab === 'added' && added" class="body" role="tabpanel" data-testid="places-added">
      <div v-if="canAdd" class="tools">
        <button type="button" class="tool" data-testid="places-add" @click="emit('add-place')">{{ t('places.add') }}</button>
      </div>
      <p v-if="added.length === 0" class="empty" data-testid="places-empty">{{ t('places.empty_added') }}</p>
      <ul v-else class="rows" data-testid="places-rows">
        <li v-for="r in added" :key="r.id">
          <button type="button" class="row own-row" :data-testid="`places-row-${r.id}`" @click="emit('open-place', r.id)">
            <MiniPin :icon="r.look.icon" :colour="r.look.colour" :ink="r.look.ink" :square="r.square" :faded="r.faded" :size="20" />
            <span class="main">
              <span class="name">{{ r.name }}</span>
              <span class="sub">{{ r.layerName }} · {{ t('place_mine.badge') }}</span>
              <span class="sub state">{{ r.stateText }}</span>
            </span>
          </button>
        </li>
      </ul>
    </div>

    <div v-else class="body" role="tabpanel">
      <div class="tools">
        <button v-if="tab === 'wanted'" type="button" class="tool" data-testid="places-show-map" :disabled="wanted.length === 0" @click="emit('show-on-map')">
          {{ t('places.show_map') }}
        </button>
        <button type="button" class="tool" data-testid="places-gpx" :disabled="(tab === 'visited' ? visited : wanted).length === 0" @click="emit('share-gpx', tab)">
          {{ t('places.gpx') }}
        </button>
      </div>

      <p v-if="(tab === 'visited' ? visited : wanted).length === 0" class="empty" data-testid="places-empty">
        {{ tab === 'visited' ? t('places.empty_visited') : t('places.empty_wanted') }}
      </p>
      <ul v-else class="rows" data-testid="places-rows">
        <li v-for="r in tab === 'visited' ? visited : wanted" :key="r.id">
          <button type="button" class="row" :data-testid="`places-row-${r.id}`" :data-removed="r.removed" @click="emit('open-place', r.id)">
            <span class="main">
              <span class="name">{{ r.name }}</span>
              <span v-if="r.subtitle" class="sub">{{ r.subtitle }}</span>
            </span>
            <span class="side">
              <span class="date">{{ r.dateText }}</span>
              <span v-if="r.distanceText" class="dist">{{ r.distanceText }}</span>
            </span>
          </button>
        </li>
      </ul>

      <p class="kept" data-testid="places-kept">{{ kept }}</p>
    </div>
  </section>
</template>

<style scoped>
.page {
  position: fixed; inset: 0; z-index: 30; display: flex; flex-direction: column; background: var(--bg); color: var(--ink);
  padding: var(--safe-top) var(--safe-right) 0 var(--safe-left);
}
.head { display: flex; align-items: center; gap: var(--s-3); min-height: var(--target); padding: 0 var(--s-3); border-bottom: 1px solid var(--rule); flex: none; }
.back {
  min-width: var(--target); min-height: var(--target); display: inline-flex; align-items: center; justify-content: center;
  border: 0; background: transparent; color: inherit; border-radius: var(--r-ctl);
}
.title { flex: 1; margin: 0; font-family: var(--serif); font-size: var(--fs-page-title); line-height: var(--lh-page-title); outline: none; }
.account { flex: none; margin: 0; padding: var(--s-4) var(--page-pad); border-bottom: 1px solid var(--rule); }
.account-body { max-width: 62ch; margin: 0 0 var(--s-3); line-height: var(--lh-body); }
p.account-body { margin: 0; }
.tabs { display: flex; flex: none; border-bottom: 1px solid var(--rule); }
.tab {
  flex: 1; min-height: var(--target); padding: 0 var(--s-3); border: 0; border-bottom: 3px solid transparent; background: transparent;
  color: var(--muted); font: inherit; font-weight: 600;
}
.tab[aria-selected='true'] { color: var(--ink); border-bottom-color: var(--sand); }
.body { flex: 1; overflow: auto; padding: var(--s-3) var(--page-pad) calc(var(--s-6) + var(--safe-bottom)); }
.tools { display: flex; flex-wrap: wrap; gap: var(--s-3); margin-bottom: var(--s-3); }
.tool {
  min-height: var(--target); padding: 0 var(--s-5); border: 1px solid var(--edge); border-radius: var(--r-ctl);
  background: var(--panel); color: var(--ink); font: inherit;
}
.tool:disabled { opacity: 0.5; }
.empty { margin: var(--s-6) 0; max-width: 62ch; color: var(--muted); }
.rows { list-style: none; margin: 0; padding: 0; }
.row {
  display: flex; justify-content: space-between; gap: var(--s-4); width: 100%; min-height: var(--row); padding: var(--s-3) 0;
  border: 0; border-bottom: 1px solid var(--rule); background: transparent; color: inherit; font: inherit; text-align: left;
}
.main, .side { display: flex; flex-direction: column; gap: var(--s-1); }
.side { text-align: right; flex: none; }
.name { font-weight: 600; overflow-wrap: anywhere; }
.sub, .date, .dist { font-size: var(--fs-small); color: var(--muted); }
.row[data-removed='true'] .sub { color: var(--limited-text); }
.own-row { justify-content: flex-start; align-items: center; }
.own-row .main { flex: 1; min-width: 0; }
.kept { margin: var(--s-6) 0 0; font-size: var(--fs-small); color: var(--muted); max-width: 62ch; }
/* A wide window (ux.md 1.5): the page fills the screen, its heading, tabs and rows are a column of readable width
   (--col-w, app.css) in the middle, as in every route page. */
.is-wide .head { padding-inline: max(var(--s-3), calc((100% - var(--col-w)) / 2 - var(--page-pad) + var(--s-3))); }
.is-wide .tabs, .is-wide .account, .is-wide .body { padding-inline: max(var(--page-pad), calc((100% - var(--col-w)) / 2)); }
</style>
