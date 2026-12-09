<script setup lang="ts">
// The top bar of the map (ux.md S-03): the Menu button and the Places near field, inside the status-bar inset.
// The field and its suggestion panel come in through the slot (FromBar), so this holds only the layout and the
// Menu button.
import { t } from '@rocks/core/text'
import Icon from '~/components/ui/Icon.vue'

const emit = defineEmits<{ 'open-menu': [] }>()
</script>

<template>
  <header class="bar" data-testid="map-top-bar">
    <button type="button" class="menu" data-testid="map-menu" :aria-label="t('menu.open_label')" @click="emit('open-menu')"><Icon name="menu" /></button>
    <slot />
  </header>
</template>

<style scoped>
.bar {
  display: flex; align-items: flex-start; gap: var(--s-3);
  padding: calc(var(--safe-top) + var(--s-3)) calc(var(--s-5) + var(--safe-right)) 0 calc(var(--s-5) + var(--safe-left));
  pointer-events: none;
}
.bar > * { pointer-events: auto; }
.menu {
  flex: none; min-width: var(--target); min-height: var(--target); display: inline-flex; align-items: center; justify-content: center;
  border: 1px solid var(--edge); border-radius: var(--r-panel); background: var(--panel); color: var(--ink); box-shadow: var(--shadow-float);
}
</style>
