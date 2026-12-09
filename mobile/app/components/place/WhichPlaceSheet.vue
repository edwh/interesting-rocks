<script setup lang="ts">
// The "Which place?" chooser (ux.md D-UX-18, S-03): a small sheet of up to 8 rows, the nearest to the touch first,
// shown when a tap lands where two or more pins' targets overlap. A row opens that place's card, which replaces
// this sheet (only one sheet is open at a time). The map gives the ids (`placeIds`, or `ids`) and, if it has it,
// the point that was touched (`at`, latitude and longitude); without that point the ids keep the order they came in.
import { computed, ref, watch } from 'vue'
import { LAYER } from '@rocks/core/nav'
import { distanceMetres } from '@rocks/core/geo'
import { fmtDistance } from '@rocks/core/format'
import { t } from '@rocks/core/text'
import type { PlaceRow } from '@rocks/core/ports'
import { useServices } from '~/composables/useServices'
import { useBrowseStore } from '~/lib/list/browse'
import { useUiStore } from '~/stores/ui'
import BottomSheet from '~/components/ui/BottomSheet.vue'

const props = defineProps<{ placeIds?: string[]; ids?: string[]; at?: [number, number] | null; layerKey?: string }>()
const emit = defineEmits<{ close: [] }>()

/** At most this many rows (D-UX-18). */
const MAX_ROWS = 8

const { log } = useServices()
const ui = useUiStore()
const browse = useBrowseStore()

const wanted = computed(() => [...new Set(props.placeIds ?? props.ids ?? [])])
const rows = ref<PlaceRow[]>([])

async function read(): Promise<void> {
  const places = browse.source?.places() ?? null
  if (places === null || wanted.value.length === 0) {
    rows.value = []
    return
  }
  try {
    const found = await places.byIds(wanted.value)
    const order = new Map(wanted.value.map((id, i) => [id, i]))
    const from = props.at ?? null
    const dist = (r: PlaceRow): number => (from ? distanceMetres(from, [r.lat5 / 1e5, r.lon5 / 1e5]) : 0)
    rows.value = found
      .slice()
      .sort((a, b) => dist(a) - dist(b) || (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
      .slice(0, MAX_ROWS)
  } catch (e) {
    log.warn('place', 'the places to choose from could not be read', { error: e instanceof Error ? e.message : String(e) })
    rows.value = []
  }
}
watch([wanted, () => browse.source], () => void read(), { immediate: true })

function layerName(r: PlaceRow): string {
  return browse.source?.layers().find((l) => l.idx === r.layer)?.name ?? ''
}
function distanceText(r: PlaceRow): string {
  const here = browse.source?.position() ?? null
  return here ? fmtDistance(distanceMetres(here, [r.lat5 / 1e5, r.lon5 / 1e5]), browse.source?.units() ?? 'mi') : ''
}
function open(id: string): void {
  ui.openLayer(LAYER.CARD, { key: id, props: { placeId: id } })
}
</script>

<template>
  <BottomSheet :title="t('chooser.title')" snap="half" testid="chooser" @close="emit('close')">
    <p class="hint" data-testid="chooser-hint">{{ t('chooser.hint') }}</p>
    <ul class="rows" data-testid="chooser-rows">
      <li v-for="r in rows" :key="r.id">
        <button type="button" class="row" :data-testid="`chooser-row-${r.id}`" @click="open(r.id)">
          <span class="main">
            <span class="name">{{ r.name }}</span>
            <span class="sub">{{ [layerName(r), r.place].filter(Boolean).join(' · ') }}</span>
          </span>
          <span v-if="distanceText(r)" class="dist">{{ distanceText(r) }}</span>
        </button>
      </li>
    </ul>
  </BottomSheet>
</template>

<style scoped>
.hint { margin: 0 0 var(--s-3); color: var(--muted); font-size: var(--fs-small); }
.rows { list-style: none; margin: 0; padding: 0; }
.row {
  display: flex; justify-content: space-between; align-items: center; gap: var(--s-4); width: 100%; min-height: var(--row);
  padding: var(--s-3) 0; border: 0; border-bottom: 1px solid var(--rule); background: transparent; color: inherit; font: inherit; text-align: left;
}
.main { display: flex; flex-direction: column; gap: var(--s-1); }
.name { font-weight: 600; overflow-wrap: anywhere; }
.sub, .dist { font-size: var(--fs-small); color: var(--muted); }
.dist { flex: none; }
</style>
