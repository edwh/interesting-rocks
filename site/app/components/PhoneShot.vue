<template>
  <figure class="phone">
    <img :src="`/images/${name}.webp`" :alt="alt" width="480" height="1002" :loading="eager ? 'eager' : 'lazy'" decoding="async" />
  </figure>
</template>

<script setup lang="ts">
withDefaults(defineProps<{ name: string; alt: string; eager?: boolean }>(), { eager: false })
</script>
