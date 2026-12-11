<script setup lang="ts">
// Draws the layer stack (ux.md 1.4, architecture.md 7.2). Each layer kind has one component, loaded on demand
// from the file its owner writes; a kind whose file does not exist yet draws nothing, so the app builds while
// the screens are being written. Escape closes the top layer in a browser, as Back does on the phone.
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted } from 'vue'
import type { Component } from 'vue'
import { storeToRefs } from 'pinia'
import { LAYER, asideForPick } from '@rocks/core/nav'
import { useUiStore } from '~/stores/ui'
import ConfirmDialog from './ConfirmDialog.vue'

/** The file name (without .vue) of each layer kind's component. */
const FILE_OF: Readonly<Record<string, string>> = {
  [LAYER.WELCOME]: 'WelcomeSheet',
  [LAYER.MENU]: 'MenuSheet',
  [LAYER.FILTERS]: 'FiltersSheet',
  [LAYER.LIST]: 'ListSheet',
  [LAYER.CARD]: 'PlaceCardSheet',
  [LAYER.CHOOSER]: 'WhichPlaceSheet',
  [LAYER.VIEWER]: 'PhotoViewer',
  [LAYER.WAY]: 'WhichWay',
  [LAYER.LOG]: 'LogVisitLayer',
  [LAYER.PICK]: 'PickPositionBar',
  [LAYER.OFFER]: 'OfferLayer',
  [LAYER.AGREE]: 'PhotoAgreeLayer',
  [LAYER.FLAG]: 'PhotoFlagLayer',
  [LAYER.PROPOSE]: 'AddPlaceLayer',
  [LAYER.COMMENT]: 'AddCommentLayer',
}

const loaders = import.meta.glob(
  '../**/{WelcomeSheet,MenuSheet,FiltersSheet,ListSheet,PlaceCardSheet,WhichPlaceSheet,PhotoViewer,WhichWay,LogVisitLayer,PickPositionBar,OfferLayer,PhotoAgreeLayer,PhotoFlagLayer,AddPlaceLayer,AddCommentLayer}.vue',
) as Record<string, () => Promise<{ default: Component }>>

const loaderOf = (kind: string): (() => Promise<{ default: Component }>) | undefined => {
  const file = FILE_OF[kind]
  if (file === undefined) return undefined
  const path = Object.keys(loaders).find((p) => p.endsWith(`/${file}.vue`))
  return path === undefined ? undefined : loaders[path]
}

const cache = new Map<string, Component>()
function componentFor(kind: string): Component | undefined {
  const hit = cache.get(kind)
  if (hit) return hit
  const load = loaderOf(kind)
  if (!load) return undefined
  const c = defineAsyncComponent(load)
  cache.set(kind, c)
  return c
}

const ui = useUiStore()
const { layers, dialog } = storeToRefs(ui)

// Pick mode (review 7, ux.md section B "Choose on the map"): every layer under it is hidden, still open, so the whole map
// is there to move under the cross; useModalFocus has them hold nothing inert meanwhile. They come back as it closes.
const drawn = computed(() => {
  const shown = layers.value.filter((l) => l.kind !== LAYER.DIALOG)
  const aside = asideForPick(shown.map((l) => l.kind))
  return shown.map((l, i) => ({ ...l, id: `${l.kind}:${l.key ?? ''}`, component: componentFor(l.kind), aside: aside[i] === true }))
})

function onKey(e: KeyboardEvent): void {
  if (e.key !== 'Escape' || ui.depth === 0) return
  if (ui.dialog) ui.answerDialog('cancel')
  else if (ui.topGuarded()) void ui.askGuard()
  else ui.closeTop()
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <div class="layer-host" data-testid="layer-host">
    <template v-for="l in drawn" :key="l.id">
      <component
        :is="l.component"
        v-if="l.component"
        v-show="!l.aside"
        v-bind="l.props"
        :layer-key="l.key"
        @close="ui.closeLayer(l.kind, l.key)"
      />
    </template>
    <ConfirmDialog
      v-if="dialog"
      :title="dialog.title"
      :body="dialog.body"
      :confirm-label="dialog.confirmLabel"
      :cancel-label="dialog.cancelLabel"
      :third-label="dialog.thirdLabel"
      :destructive="dialog.destructive"
      @confirm="ui.answerDialog('confirm')"
      @cancel="ui.answerDialog('cancel')"
      @third="ui.answerDialog('third')"
    />
  </div>
</template>
