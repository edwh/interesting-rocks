<script setup lang="ts">
// The drawn part of a switch: 38 by 22 px. The control around it (a button with role=switch) is the 48 px target and
// carries the name and the state; this only shows it. Decorative.
defineProps<{ on: boolean }>()
</script>

<template>
  <span class="pill" :class="{ on }" aria-hidden="true"><span class="knob" /></span>
</template>

<style scoped>
.pill {
  position: relative; flex: none; width: 38px; height: 22px; box-sizing: border-box;
  border: 1px solid var(--edge); border-radius: var(--r-pill); background: var(--panel);
}
.knob {
  position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: var(--r-pill);
  background: var(--edge); transition: transform var(--dur-fast) ease-out;
}
.on { background: var(--sand); border-color: var(--sand); }
.on .knob { background: var(--on-sand); transform: translateX(16px); }
@media (prefers-reduced-motion: reduce) { .knob { transition: none; } }
</style>
