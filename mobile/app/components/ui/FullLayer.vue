<script setup lang="ts">
// A full-height layer over the map or the card (Log a visit, Which way?, the photo viewer). Dismissed back to what
// is underneath: the back arrow, and the Back button through the layer stack, both raise `close`.
// On a wide window (ux.md 1.5) it still covers the screen, but its heading, body and footer are a column of readable
// width in the middle; the dark one (the photo viewer) keeps the whole width for the photo.
import { computed, ref, useId } from 'vue'
import { t } from '@rocks/core/text'
import { useModalFocus } from '~/composables/useModalFocus'
import { useLayoutStore } from '~/stores/layout'
import Icon from './Icon.vue'

/** `fill`: the body does not scroll or pad itself; its content lays itself out in the whole height (Which way?). */
const props = withDefaults(defineProps<{ title: string; testid?: string; dark?: boolean; fill?: boolean }>(), { testid: 'full', dark: false, fill: false })
const emit = defineEmits<{ close: [] }>()
const layout = useLayoutStore()
const column = computed(() => layout.wide && !props.dark)

const root = ref<HTMLElement | null>(null)
const heading = ref<HTMLElement | null>(null)
const titleId = `full-title-${useId()}`
useModalFocus(root, heading)
</script>

<template>
  <section
    ref="root"
    class="full"
    :class="{ 'full-dark': dark, 'full-column': column }"
    :data-shape="column ? 'column' : 'full'"
    role="dialog"
    aria-modal="true"
    :aria-labelledby="titleId"
    :data-testid="`layer-${testid}`"
  >
    <header class="full-head">
      <button type="button" class="full-back" data-testid="layer-back" :aria-label="t('common.back')" @click="emit('close')">
        <Icon name="back" />
      </button>
      <h2 :id="titleId" ref="heading" class="full-title" tabindex="-1">{{ title }}</h2>
      <slot name="actions" />
    </header>
    <div class="full-body" :class="{ 'full-fill': fill }"><slot /></div>
    <footer v-if="$slots.footer" class="full-foot"><slot name="footer" /></footer>
  </section>
</template>

<style scoped>
.full {
  position: fixed; inset: 0; z-index: 40; display: flex; flex-direction: column;
  background: var(--panel); color: var(--ink);
  padding: var(--safe-top) var(--safe-right) 0 var(--safe-left);
}
.full-dark { background: var(--visited-badge); color: var(--on-visited-badge); }
.full-head { display: flex; align-items: center; gap: var(--s-3); min-height: var(--target); padding: 0 var(--s-3); flex: none; }
.full-back {
  min-width: var(--target); min-height: var(--target); display: inline-flex; align-items: center; justify-content: center;
  border: 0; background: transparent; color: inherit; border-radius: var(--r-ctl);
}
.full-title { flex: 1; margin: 0; font-family: var(--serif); font-size: var(--fs-page-title); line-height: var(--lh-page-title); outline: none; }
.full-body { flex: 1; overflow: auto; padding: var(--s-3) var(--page-pad); overscroll-behavior: contain; }
.full-body:last-child { padding-bottom: calc(var(--s-3) + var(--safe-bottom)); }
.full-body.full-fill { display: flex; flex-direction: column; overflow: hidden; padding: 0; }
.full-foot { flex: none; padding: var(--s-3) var(--page-pad) calc(var(--s-3) + var(--safe-bottom)); border-top: 1px solid var(--rule); }
/* The column: --col-w (app.css) in the middle; the heading lines up with it, the scroll stays the whole layer's. */
.full-column .full-head { padding-inline: max(var(--s-3), calc((100% - var(--col-w)) / 2 - var(--page-pad) + var(--s-3))); }
.full-column .full-body:not(.full-fill), .full-column .full-foot { padding-inline: max(var(--page-pad), calc((100% - var(--col-w)) / 2)); }
</style>
