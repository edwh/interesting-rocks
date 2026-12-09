<script setup lang="ts">
// The rows and headings of the list, drawn a window at a time (ux.md S-07: virtualised, no cap). Heights are set in
// rem so they follow the text size; the window and the sticky heading come from lib/list/model. The heading that
// has scrolled off stays at the top as an overlay, and the in-flow copy of it is kept as an empty block of the same
// height so nothing jumps and the same switch is never in the page twice.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { stickyHeadingAt, windowItems } from '~/lib/list/model'
import type { HeadingView, ListItem } from '~/lib/list/model'
import LayerHeading from './LayerHeading.vue'
import PlaceRow from './PlaceRow.vue'

const ROW_REM = 3.5
const HEADING_REM = 2.75
/** Used until the real height is measured, and in a test where nothing has a height. */
const FALLBACK_VIEWPORT = 640

const props = defineProps<{ items: readonly ListItem[] }>()
const emit = defineEmits<{ open: [id: string]; toggle: [key: string, on: boolean]; visible: [ns: number[]] }>()

const scroller = ref<HTMLElement | null>(null)
const scrollTop = ref(0)
const viewport = ref(0)
const rem = ref(16)
let observer: ResizeObserver | null = null

const heights = computed(() => ({ row: ROW_REM * rem.value, heading: HEADING_REM * rem.value }))
const win = computed(() => windowItems(props.items, heights.value, scrollTop.value, viewport.value || FALLBACK_VIEWPORT))
const sticky = computed(() => stickyHeadingAt(props.items, heights.value, scrollTop.value))

/** Top of an item in pixels, for deciding whether the sticky heading has left the view. */
function topOf(index: number): number {
  let y = 0
  for (let i = 0; i < index; i++) y += props.items[i]?.kind === 'heading' ? heights.value.heading : heights.value.row
  return y
}
const overlay = computed<HeadingView | null>(() => {
  const i = sticky.value
  const item = props.items[i]
  return i >= 0 && item?.kind === 'heading' && topOf(i) < scrollTop.value ? item : null
})
const drawn = computed(() => props.items.slice(win.value.start, win.value.end).map((item, k) => ({ item, index: win.value.start + k })))

// Which rows are drawn, so the sheet can read what the rows do not carry (the artist) for those and no others.
watch(
  drawn,
  (d) => emit('visible', d.flatMap((x) => (x.item.kind === 'row' ? [x.item.n] : []))),
  { immediate: true },
)

function measure(): void {
  const el = scroller.value
  if (el === null) return
  viewport.value = el.clientHeight
  rem.value = parseFloat(getComputedStyle(el.ownerDocument.documentElement).fontSize) || 16
}
function onScroll(): void {
  scrollTop.value = scroller.value?.scrollTop ?? 0
}
onMounted(() => {
  measure()
  if (scroller.value !== null && typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(measure)
    observer.observe(scroller.value)
  }
})
onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <div class="body">
    <div v-if="overlay" class="overlay" data-testid="sticky-heading">
      <LayerHeading :heading="overlay" @toggle="(k, on) => emit('toggle', k, on)" />
    </div>
    <div ref="scroller" class="scroller" data-testid="list-scroller" @scroll.passive="onScroll">
      <div :style="{ height: `${win.before}px` }" aria-hidden="true" />
      <template v-for="d in drawn" :key="d.item.kind === 'row' ? d.item.id : `h-${d.index}`">
        <PlaceRow v-if="d.item.kind === 'row'" :row="d.item" @open="(id) => emit('open', id)" />
        <div v-else-if="d.index === sticky && overlay" :style="{ height: `${heights.heading}px` }" aria-hidden="true" />
        <LayerHeading v-else :heading="d.item" @toggle="(k, on) => emit('toggle', k, on)" />
      </template>
      <div :style="{ height: `${win.after}px` }" aria-hidden="true" />
    </div>
  </div>
</template>

<style scoped>
/* The rows keep some height of their own: at large text the search and the count lines fill the sheet, and the sheet
   then scrolls (ListSheet) instead of leaving the rows no room at all. */
.body { position: relative; flex: 1 0 auto; min-height: 12rem; display: flex; flex-direction: column; }
.overlay { position: absolute; top: 0; left: 0; right: 0; z-index: 1; }
.scroller { flex: 1; min-height: 0; overflow: auto; overscroll-behavior: contain; }
</style>
