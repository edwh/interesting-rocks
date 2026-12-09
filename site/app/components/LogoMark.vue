<template>
  <!-- the logo as the app's icon: the rocks and the magnifying glass on the cream tile with a hairline edge (scripts/app/brand/make-icons.py makes it) -->
  <img class="logo" src="/images/logo-mark.png" :width="size" :height="size" alt="" />
</template>

<script setup lang="ts">
withDefaults(defineProps<{ size?: number }>(), { size: 30 })
</script>
