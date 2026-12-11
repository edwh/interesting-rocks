<script setup lang="ts">
// A row that leads to another screen: its name, an optional summary on the right and a chevron (ux.md S-20). A summary
// that is an email address (`email`) stays on one line and shortens in the middle, so a long one never pushes the
// chevron off (release check of 0.7.2; EmailAddress).
import EmailAddress from '~/components/ui/EmailAddress.vue'
import Icon from '~/components/ui/Icon.vue'

defineProps<{ label: string; summary?: string; testid?: string; email?: boolean }>()
const emit = defineEmits<{ open: [] }>()
</script>

<template>
  <button type="button" class="setting-row" :data-testid="testid" @click="emit('open')">
    <span class="setting-row-label">{{ label }}</span>
    <EmailAddress v-if="summary && email" short :address="summary" class="setting-row-summary setting-row-email" />
    <span v-else-if="summary" class="setting-row-summary">{{ summary }}</span>
    <Icon name="chevron-right" />
  </button>
</template>

<style scoped>
.setting-row {
  display: flex; align-items: center; gap: var(--s-3); width: 100%; min-height: var(--row);
  padding: var(--s-2) 0; border: 0; border-bottom: 1px solid var(--rule); background: transparent; color: var(--ink);
  font: inherit; font-size: var(--fs-body); line-height: var(--lh-body); text-align: left;
}
.setting-row-label { flex: 1; }
.setting-row-summary { color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small); text-align: right; }
/* The address gives way to the row's name and chevron, never the other way round. */
.setting-row-email { flex: 0 1 auto; }
</style>
