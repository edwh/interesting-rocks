<script setup lang="ts">
// The Menu layer (ux.md S-02): the one door to everything that is not the map. Each row opens its full screen and
// the Menu closes first; Back from that screen returns to the map with the Menu open again. The alerts row follows the
// alerts chrome, the account row the account store and the reports row the reports store unless a prop gives them;
// a row whose screen does not exist is not shown.
import { computed, inject, onMounted } from 'vue'
import { ACCOUNT_ACCESS_KEY } from '~/lib/account/access'
import { markMenuUnder } from '~/lib/menuReturn'
import { useRouter } from 'vue-router'
import { t } from '@rocks/core/text'
import BottomSheet from '~/components/ui/BottomSheet.vue'
import EmailAddress from '~/components/ui/EmailAddress.vue'
import Icon from '~/components/ui/Icon.vue'
import { useAlertsChrome } from '~/composables/useAlertsChrome'
import { useAccountStore } from '~/stores/account'
import { useMarksStore } from '~/stores/marks'
import { useReportsStore } from '~/stores/reports'
import { SERVICES_KEY } from '~/composables/useServices'
import { startAddPlace } from '~/lib/places/addPlace'
import { useUiStore } from '~/stores/ui'
import { menuRows } from './menuRows'
import type { AlertsState, MenuRow } from './menuRows'

const props = withDefaults(
  defineProps<{
    layerKey?: string
    alerts?: AlertsState
    waiting?: number
    reportFailed?: boolean
    email?: string | null
    /** Counts for "Your places"; read from the marks store when not given. */
    visited?: number
    wanted?: number
  }>(),
  { layerKey: undefined, alerts: undefined, waiting: undefined, reportFailed: undefined, email: undefined, visited: undefined, wanted: undefined },
)
const emit = defineEmits<{ go: [route: string]; close: [] }>()

const router = useRouter()
const marks = useMarksStore()
/** The account row says who is signed in unless the caller gives an address. */
const account = useAccountStore()
/** The alerts row says what the app's nearby alerts are doing unless the caller gives a state. */
const chrome = useAlertsChrome()
/**
 * The reports row counts what waits and what was sent, read again whenever the Menu opens (the list is otherwise read
 * only by the screens that show reports). Only when the app provides the account side, as AdSlot does.
 */
const access = inject(ACCOUNT_ACCESS_KEY, null)
const reports = access === null ? null : useReportsStore()
onMounted(() => {
  void reports?.refresh().catch(() => undefined)
})
const ui = useUiStore()
const services = inject(SERVICES_KEY, null)

const rows = computed(() =>
  menuRows(
    {
      alerts: props.alerts ?? chrome.menuState.value,
      visited: props.visited ?? marks.visited.size,
      wanted: props.wanted ?? marks.wanted.size,
      waiting: props.waiting ?? reports?.waitingToSend ?? 0,
      sent: reports?.sent ?? 0,
      reportFailed: props.reportFailed ?? reports?.hasFailed ?? false,
      email: props.email !== undefined ? props.email : account.email,
      placesOn: access?.placesOn.value ?? false,
    },
    (path) => router.resolve(path).matched.length > 0,
  ),
)

function tap(row: MenuRow): void {
  if (row.action === 'add_place') {
    // Add a place opens over the map, not as a screen: the Menu closes and the way in begins (ux.md S-26).
    emit('close')
    if (access !== null && services !== null) void startAddPlace({ ui, access, prefs: services.prefs })
    return
  }
  go(row.route)
}

function go(route: string): void {
  emit('close')
  emit('go', route)
  // Back from the screen comes to the map with the Menu open again (lib/menuReturn.ts, boot.client.ts).
  markMenuUnder(window.history)
  void router.push(route)
}
</script>

<template>
  <BottomSheet :title="t('menu.title')" testid="menu" @close="emit('close')">
    <ul class="menu" data-testid="menu-rows">
      <li v-for="row in rows" :key="row.id">
        <button type="button" class="menu-row" :data-testid="`menu-${row.id}`" @click="tap(row)">
          <Icon :name="row.icon" class="menu-icon" />
          <span class="menu-text">
            <span class="menu-label">{{ row.label }}</span>
            <span v-if="row.sub && row.email" class="menu-sub"><EmailAddress short :address="row.sub" /></span>
            <span v-else-if="row.sub" class="menu-sub">
              <span v-if="row.problem" class="menu-dot" aria-hidden="true" />{{ row.sub }}
            </span>
          </span>
          <Icon name="chevron-right" class="menu-chevron" />
        </button>
      </li>
    </ul>
  </BottomSheet>
</template>

<style scoped>
.menu { list-style: none; margin: 0; padding: 0; }
.menu-row {
  display: flex; align-items: center; gap: var(--s-6); width: 100%; min-height: var(--row);
  padding: 0 var(--s-3); border: 0; border-bottom: 1px solid var(--rule); background: transparent;
  color: var(--ink); font: inherit; text-align: left;
}
.menu-text { flex: 1; display: flex; flex-direction: column; min-width: 0; }
.menu-label { font-weight: 500; }
/* The account line is an email address: one line, shortened in the middle when long (EmailAddress), never broken mid-word. */
.menu-sub { color: var(--muted); font-size: var(--fs-small); display: flex; align-items: center; gap: var(--s-2); min-width: 0; }
.menu-dot { width: 0.6rem; height: 0.6rem; border-radius: var(--r-pill); background: var(--limited); flex: none; }
.menu-chevron { color: var(--muted); }
</style>
