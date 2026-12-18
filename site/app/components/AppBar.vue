<template>
  <aside class="appbar" aria-label="Get the app" data-testid="appbar">
    <p><a href="/#section-get" data-testid="bar-more"><b>Get the app.</b></a> All {{ fmt(PLACE_TOTAL) }} places, no signal needed.</p>
    <!-- The stores' badges: the App Store first, as Apple asks; the same height, as Google asks. -->
    <a v-if="ios.state === 'link'" class="badge" :href="ios.href" data-testid="bar-iphone" rel="noopener"><img src="/images/badge-app-store.svg" alt="Download on the App Store" width="120" height="40"></a>
    <a v-if="android.state === 'link'" class="badge" :href="android.href" data-testid="bar-android" rel="noopener"><img src="/images/badge-google-play.png" alt="Get it on Google Play" width="564" height="168"></a>
    <a v-else-if="android.state === 'beta'" class="pillcall" :href="android.href" data-testid="bar-android" rel="noopener">Join the Android beta</a>
    <a v-else class="pillcall" href="/#section-get" data-testid="bar-android">Android beta: ask to join</a>
    <a v-if="ios.state === 'beta'" class="pillcall" :href="ios.href" data-testid="bar-iphone" rel="noopener">Join the iPhone and iPad beta</a>
    <span v-else-if="ios.state === 'soon'" class="pillcall" data-testid="bar-iphone">iPhone app to follow</span>
  </aside>
</template>

<script setup lang="ts">
import { PLACE_TOTAL, fmt } from '~/lib/layers'
import { androidCallFrom, iosCallFrom } from '~/lib/store'
const android = androidCallFrom(useRuntimeConfig().public)
const ios = iosCallFrom(useRuntimeConfig().public)
</script>
