<template>
  <aside class="appbar" aria-label="Get the app" data-testid="appbar">
    <p><b>Get the app.</b> All {{ fmt(PLACE_TOTAL) }} places, and no signal needed.</p>
    <a v-if="android.state === 'link'" class="pillcall" :href="android.href" data-testid="bar-android" rel="noopener">Get it on Google Play</a>
    <span v-else class="pillcall" data-testid="bar-android">Android: coming soon to Google Play</span>
    <span class="pillcall" data-testid="bar-iphone">iPhone app to follow</span>
    <a class="pillcall" href="/#section-get" data-testid="bar-more">About the app</a>
  </aside>
</template>

<script setup lang="ts">
import { PLACE_TOTAL, fmt } from '~/lib/layers'
import { androidCall } from '~/lib/store'
const config = useRuntimeConfig()
const android = androidCall(String(config.public.androidStoreUrl ?? ''))
</script>
