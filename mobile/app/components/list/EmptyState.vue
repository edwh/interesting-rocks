<script setup lang="ts">
// An empty or failed list in words, with an optional button (ux.md S-07). An error is announced at once (alert); an
// empty list is a polite status.
defineProps<{ message: string; actionLabel?: string; kind?: 'empty' | 'error' }>()
const emit = defineEmits<{ action: [] }>()
</script>

<template>
  <div class="empty" :role="kind === 'error' ? 'alert' : 'status'" data-testid="empty-state" :data-kind="kind ?? 'empty'">
    <p class="message">{{ message }}</p>
    <button v-if="actionLabel" type="button" class="action" data-testid="empty-action" @click="emit('action')">{{ actionLabel }}</button>
  </div>
</template>

<style scoped>
.empty { padding: var(--s-9) var(--page-pad); text-align: center; color: var(--ink); }
.message { margin: 0 0 var(--s-5); line-height: var(--lh-body); }
.action { min-height: var(--target); padding: 0 var(--s-8); border: 1px solid var(--edge); border-radius: var(--r-ctl); background: var(--panel); color: var(--ink); font: inherit; }
</style>
