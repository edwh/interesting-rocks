// The one place that decides whether the window is wide (ux.md 1.5): the rule is core's isWide, read from the app's
// own window size, never from the kind of device. It follows every change of size at once (a turn of the device, an
// iPad's Split View or Slide Over, a browser window dragged wider), and nothing open closes when it changes: the
// layers are drawn in another shape from the same stack. The frame puts the answer on its root (class is-wide,
// data-layout) and the variables --side-w and --cover-left; the shells read shapeOf.
import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { SIDE_PANEL_WIDTH, isWide, layerShape, sidePanelOpen } from '@rocks/core/nav'
import type { LayerShape } from '@rocks/core/nav'
import { readInsets } from '~/lib/boot/insets'
import { useUiStore } from './ui'

export const useLayoutStore = defineStore('layout', () => {
  const ui = useUiStore()
  const width = ref(0)
  const height = ref(0)
  /** The left safe area in px (a phone on its side with its camera at the left): a side panel's own width is inside it. */
  const insetLeft = ref(0)

  function measure(): void {
    if (typeof window === 'undefined') return
    width.value = window.innerWidth
    height.value = window.innerHeight
    insetLeft.value = typeof document === 'undefined' || document.body === null ? 0 : readInsets(document, window).left
  }
  if (typeof window !== 'undefined') {
    measure()
    window.addEventListener('resize', measure)
    window.addEventListener('orientationchange', measure)
  }

  const wide = computed(() => isWide({ width: width.value, height: height.value }))
  const shapeOf = (kind: string): LayerShape => layerShape(kind, wide.value)
  /** A side panel shows at the left of the map: the map's controls and the pins it brings into view keep clear of it. */
  const sideOpen = computed(() => sidePanelOpen(ui.layers.map((l) => l.kind), wide.value))
  /** How many px at the left of the map the open side panel covers (0 when none is open). */
  const coverLeft = computed(() => (sideOpen.value ? SIDE_PANEL_WIDTH + insetLeft.value : 0))

  return { width, height, wide, sideOpen, coverLeft, shapeOf, measure }
})
