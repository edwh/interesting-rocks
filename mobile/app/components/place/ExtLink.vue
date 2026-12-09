<script setup lang="ts">
// A link to a page on the web. It opens in the phone's browser through the links port (ux.md S-08 "Source row"),
// never inside the app's own page. The address stays in `href` so a reader and a long press see it.
import { useServices } from '~/composables/useServices'

const props = defineProps<{ href: string }>()
const { links } = useServices()

function open(): void {
  void links.openExternal(props.href).catch(() => {})
}
</script>

<template>
  <a class="ext-link" :href="props.href" rel="noopener noreferrer" @click.prevent="open"><slot /></a>
</template>

<style scoped>
.ext-link { color: var(--sand); text-decoration: underline; text-underline-offset: 2px; overflow-wrap: anywhere; }
.ext-link:focus-visible { outline: 3px solid var(--sand); outline-offset: 2px; }
</style>
