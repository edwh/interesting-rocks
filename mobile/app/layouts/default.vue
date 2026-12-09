<script setup lang="ts">
// The frame everything stands in (ux.md 1.3): the page (the map or a route), the layers over it, the snackbar, the
// notes start-up can raise, and the start-up screen until the places are open. The page is hidden from readers and
// inert while a sheet or full-height layer is open (data-map-root).
import { storeToRefs } from 'pinia'
import { useBackButton } from '~/composables/useBackButton'
import { useAppStore } from '~/stores/app'
import AppToasts from '~/components/ui/AppToasts.vue'
import LayerHost from '~/components/ui/LayerHost.vue'
import StartScreen from '~/components/ui/StartScreen.vue'
import StatusBanners from '~/components/ui/StatusBanners.vue'
import { useBrowseWiring } from '~/lib/list/useBrowseWiring'

const app = useAppStore()
const { mapVisible, fatal, progress, banners, notices } = storeToRefs(app)
useBackButton()
// What the sheets and the route pages read of the app (the places, the layers, my position, the marks) for as long as
// the frame stands, whichever page is showing.
useBrowseWiring()
</script>

<template>
  <div class="app-root">
    <main class="app-main" data-map-root data-testid="main"><slot v-if="mapVisible" /></main>
    <template v-if="mapVisible">
      <StatusBanners :banners="banners" :notices="notices" @retry-pins="app.retryPins()" />
      <LayerHost />
    </template>
    <AppToasts />
    <StartScreen v-if="!mapVisible" :fatal="fatal" :progress="progress" @retry="app.retry()" @reinstall="app.reinstall()" />
  </div>
</template>

<style scoped>
.app-root { position: fixed; inset: 0; overflow: hidden; }
.app-main { position: absolute; inset: 0; overflow: auto; }
</style>
