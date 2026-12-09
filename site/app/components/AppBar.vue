<template>
  <aside class="appbar" aria-label="Get the app" data-testid="appbar">
    <p><a href="/#section-get" data-testid="bar-more"><b>Get the app.</b></a> All {{ fmt(PLACE_TOTAL) }} places, no signal needed.</p>
    <a v-if="android.state === 'link'" class="pillcall" :href="android.href" data-testid="bar-android" rel="noopener">Get it on Google Play</a>
    <a v-else-if="android.state === 'beta'" class="pillcall" :href="android.href" data-testid="bar-android" rel="noopener">Join the Android beta</a>
    <a v-else class="pillcall" href="/#section-get" data-testid="bar-android">Android beta: ask to join</a>
    <span class="pillcall" data-testid="bar-iphone">iPhone app to follow</span>
  </aside>
</template>

<script setup lang="ts">
import { PLACE_TOTAL, fmt } from '~/lib/layers'
import { androidCallFrom } from '~/lib/store'
const android = androidCallFrom(useRuntimeConfig().public)
</script>
