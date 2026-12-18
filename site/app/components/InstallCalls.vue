<template>
  <div>
    <div class="calls" :class="{ centre }" data-testid="install-calls">
      <!-- The stores' own badges, unchanged. Apple asks for the App Store badge first in a row of badges, at least 40 px
           high; Google asks for the Google Play badge to be as large as the others. -->
      <a v-if="ios.state === 'link'" class="badge" :href="ios.href" data-testid="call-iphone" rel="noopener">
        <img src="/images/badge-app-store.svg" alt="Download on the App Store" width="120" height="40">
      </a>
      <a v-if="android.state === 'link'" class="badge" :href="android.href" data-testid="call-android" rel="noopener">
        <img src="/images/badge-google-play.png" alt="Get it on Google Play" width="564" height="168">
      </a>
      <a v-else-if="android.state === 'beta'" class="call" :href="android.href" data-testid="call-android" rel="noopener">
        <PhoneIcon />
        <span class="l"><small>Android beta</small><b>Join the Android beta</b></span>
      </a>
      <a v-else class="call" :href="android.href" data-testid="call-android">
        <PhoneIcon />
        <span class="l"><small>Android beta</small><b>Ask to join by email</b></span>
      </a>
      <a v-if="ios.state === 'beta'" class="call" :href="ios.href" data-testid="call-iphone" rel="noopener">
        <PhoneIcon />
        <span class="l"><small>iPhone and iPad beta</small><b>Join the iPhone and iPad beta</b></span>
      </a>
      <div v-else-if="ios.state === 'soon'" class="call soon" data-testid="call-iphone">
        <PhoneIcon />
        <span class="l"><small>iPhone</small><b>iPhone app to follow</b></span>
      </div>
    </div>
    <p v-if="note && android.state === 'invite'" class="calls-note" :class="{ centre }" data-testid="calls-note">
      To join the beta, email us the Google account address your Android phone uses. We will add you to the testers and
      send you a link to install the app. We use your address for nothing else.
    </p>
    <p v-else-if="note && android.state === 'beta'" class="calls-note" :class="{ centre }" data-testid="calls-note">
      Join the beta on Google Play, then install the app from there.
    </p>
    <p v-if="note && ios.state === 'beta'" class="calls-note" :class="{ centre }" data-testid="calls-note-iphone">
      To join the iPhone and iPad beta on TestFlight, install Apple's TestFlight app, then open the link on your iPhone or iPad.
    </p>
  </div>
</template>

<script setup lang="ts">
import { androidCallFrom, iosCallFrom } from '~/lib/store'
withDefaults(defineProps<{ centre?: boolean; note?: boolean }>(), { centre: false, note: false })
const android = androidCallFrom(useRuntimeConfig().public)
const ios = iosCallFrom(useRuntimeConfig().public)
</script>
