<script setup lang="ts">
// The busy ring. Under reduced motion it stands still (ux.md section B).
withDefaults(defineProps<{ size?: number }>(), { size: 20 })
</script>

<template>
  <span class="spinner" :style="{ width: `${size}px`, height: `${size}px` }" aria-hidden="true" data-testid="spinner" />
</template>

<style scoped>
.spinner {
  display: inline-block; box-sizing: border-box; border-radius: var(--r-pill);
  border: 2px solid var(--rule); border-top-color: var(--sand);
  animation: spin 0.9s linear infinite;
}
@keyframes spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .spinner { animation: none; } }
</style>
