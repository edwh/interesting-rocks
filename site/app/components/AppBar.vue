<template>
  <aside class="appbar" aria-label="Get the app" data-testid="appbar">
    <p><a href="/#section-get" data-testid="bar-more"><b>Get the app.</b></a> All {{ fmt(PLACE_TOTAL) }} places, no signal needed.</p>
    <a v-if="android.state === 'link'" class="pillcall" :href="android.href" data-testid="bar-android" rel="noopener">Get it on Google Play</a>
    <span v-else class="pillcall" data-testid="bar-android">Coming soon to Google Play</span>
    <span class="pillcall" data-testid="bar-iphone">iPhone app to follow</span>
  </aside>
</template>

<script setup lang="ts">
import { PLACE_TOTAL, fmt } from '~/lib/layers'
import { androidCall } from '~/lib/store'
const config = useRuntimeConfig()
const android = androidCall(String(config.public.androidStoreUrl ?? ''))
</script>
