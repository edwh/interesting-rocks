<template>
  <div>
    <div class="calls" :class="{ centre }" data-testid="install-calls">
      <a v-if="android.state === 'link'" class="call" :href="android.href" data-testid="call-android" rel="noopener">
        <PhoneIcon />
        <span class="l"><small>Android</small><b>Get the app on Google Play</b></span>
      </a>
      <div v-else class="call soon" data-testid="call-android" role="group" aria-label="Android app, coming soon to Google Play">
        <PhoneIcon />
        <span class="l"><small>Android</small><b>Coming soon to Google Play</b></span>
      </div>
      <div class="call soon" data-testid="call-iphone">
        <PhoneIcon />
        <span class="l"><small>iPhone</small><b>iPhone app to follow</b></span>
      </div>
    </div>
    <p v-if="note && android.state === 'soon'" class="calls-note" data-testid="calls-note">
      The Android app is in private testing and is not yet on Google Play. The iPhone app is still to be made.
    </p>
  </div>
</template>

<script setup lang="ts">
import { androidCall } from '~/lib/store'
withDefaults(defineProps<{ centre?: boolean; note?: boolean }>(), { centre: false, note: false })
const config = useRuntimeConfig()
const android = androidCall(String(config.public.androidStoreUrl ?? ''))
</script>
