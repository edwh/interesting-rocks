<template>
  <div>
    <section class="hero">
      <div class="wrap">
        <div>
          <p class="eyebrow" data-testid="eyebrow">{{ android.state === 'link' ? 'A phone app and a map' : 'A phone app and a map, in beta testing on Android' }}</p>
          <h1>Interesting Rocks</h1>
          <p class="lede" data-testid="promise">
            Land art, holy wells, standing stones, follies and {{ fmt(PLACE_TOTAL) }} other odd corners of Britain, on a map that sits on your phone and works with no signal.
          </p>
          <InstallCalls note />
          <p class="alt">Want a look first? <NuxtLink to="/map/">Try the small version of the map in your browser</NuxtLink>.</p>
        </div>
        <div class="phones">
          <PhoneShot name="app-map" eager alt="The app's map of Britain, with the places gathered into numbered groups and the Filters and List buttons at the bottom." />
          <PhoneShot name="app-card" eager alt="A place card in the app: the Angel of the North, with its photo, the photographer's credit and a short description." />
        </div>
      </div>
    </section>

    <PinBand />

    <section id="section-what" class="section">
      <div class="wrap">
        <h2>What the app does</h2>
        <p class="sub">Everything on this page works in the app today.</p>
        <div class="grid3">
          <article class="card">
            <h3>The whole map, on your phone</h3>
            <p>All {{ fmt(PLACE_TOTAL) }} places are kept on the phone. Look around the map and read about a place with no signal at all.</p>
            <PhoneShot class="shot" name="app-map" alt="The app's map of Britain, with the places gathered into numbered groups." />
          </article>
          <article class="card">
            <h3>Layers and filters</h3>
            <p>{{ LAYER_TOTAL }} layers, from land art and prehistoric sites to holy wells and plaques. Switch each on or off, and show only the best-known places or everything.</p>
            <PhoneShot class="shot" name="app-layers" alt="The Layers and filters sheet in the app, with a switch for each layer and its number of places." />
          </article>
          <article class="card">
            <h3>A buzz when you walk near something</h3>
            <p>Switch on nearby alerts and the phone buzzes when you come close to a place, with its picture on screen. You choose which layers buzz and how near.</p>
            <PhoneShot class="shot" name="app-buzz" alt="A nearby alert in the app: Arbor Low stone circle, about 70 yards south, with its photo and buttons to mark it visited or get directions." />
          </article>
        </div>
      </div>
    </section>

    <section id="section-keep" class="section muted">
      <div class="wrap keep">
        <div class="keepcopy">
          <h2>Keep track of where you have been</h2>
          <div class="features">
            <div class="feature">
              <span class="ic"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg></span>
              <h3>Visited places</h3>
              <p>With a free account, mark a place as visited when you have been, and look at your visited list whenever you like.</p>
            </div>
            <div class="feature">
              <span class="ic"><svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.8l2.7 5.8 6.3.7-4.7 4.3 1.3 6.3L12 16.6l-5.6 3.3 1.3-6.3L3 9.3l6.3-.7z" /></svg></span>
              <h3>A wishlist</h3>
              <p>Save the places you want to see, then show only those on the map.</p>
            </div>
            <div class="feature">
              <span class="ic"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg></span>
              <h3>Your position stays on your phone</h3>
              <p data-testid="account-line">You do not need an account to look around. A free account is needed to keep track of the places you visit.</p>
            </div>
          </div>
        </div>
        <PhoneShot class="keepshot" name="app-places" alt="Your places in the app: a Want to visit list with the Angel of the North, Arbor Low and The Kelpies." />
      </div>
    </section>

    <section id="section-places" class="section">
      <div class="wrap">
        <h2>Where the places come from</h2>
        <p class="sub">{{ fmt(PLACE_TOTAL) }} places in {{ LAYER_TOTAL }} layers. Each comes from open data that allows reuse, and every photo is credited with its author and licence.</p>
        <ul class="sources" data-testid="layer-counts">
          <li v-for="l in LAYERS" :key="l.key"><PinDot :layer="l" /><span>{{ l.name }}</span><span class="n">{{ fmt(l.count) }}</span></li>
        </ul>
        <p class="more"><NuxtLink to="/credits/">Every source, with its licence</NuxtLink></p>
      </div>
    </section>

    <section id="section-coming" class="section muted">
      <div class="wrap coming">
        <h2>What is coming</h2>
        <p class="sub"><span class="tag">Coming</span> These are not in the app yet.</p>
        <ul>
          <li>Logging a visit, with the day and a note.</li>
          <li>Reporting what you find: a place that has gone, a pin in the wrong spot, or a place that is missing.</li>
          <li>An iPhone app. Until it is made, this site and the Android app are the only ways in.</li>
        </ul>
      </div>
    </section>

    <section id="section-get" class="section">
      <div class="wrap">
        <div class="cta">
          <h2>Get Interesting Rocks</h2>
          <p data-testid="get-line">{{ android.state === 'link' ? 'The Android app is on Google Play. The iPhone app will follow.' : 'The Android app is in beta testing on Google Play, and you can help test it. The iPhone app will follow.' }}</p>
          <InstallCalls centre note />
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { LAYERS, LAYER_TOTAL, PLACE_TOTAL, fmt } from '~/lib/layers'
import { androidCallFrom } from '~/lib/store'

const android = androidCallFrom(useRuntimeConfig().public)

const TITLE = 'Interesting Rocks: the app and the map of odd corners of Britain'
const BLURB = `A phone app with ${fmt(PLACE_TOTAL)} interesting places in Britain: land art, prehistoric sites, holy wells, follies, plaques and more. It carries the whole map and works with no signal.`
const IMAGE_ALT = 'The Interesting Rocks app: a map of Britain and the card for the Angel of the North.'
useHead({ title: TITLE, link: [{ rel: 'canonical', href: 'https://interesting-rocks.org/' }] })
useSeoMeta({
  description: BLURB,
  ogTitle: TITLE,
  ogDescription: BLURB,
  ogType: 'website',
  ogUrl: 'https://interesting-rocks.org/',
  ogSiteName: 'Interesting Rocks',
  ogImage: 'https://interesting-rocks.org/images/og.jpg',
  ogImageWidth: 1200,
  ogImageHeight: 630,
  ogImageAlt: IMAGE_ALT,
  twitterCard: 'summary_large_image',
  twitterTitle: TITLE,
  twitterDescription: BLURB,
  twitterImage: 'https://interesting-rocks.org/images/og.jpg',
})

// The app shares a place as <site>/#<place id>. A link of that kind that lands here goes to the map before anything is drawn.
useHead({
  script: [{ innerHTML: "(function(){var h=location.hash;if(/^#[a-z0-9-]{1,80}$/.test(h)&&h.indexOf('#section-')!==0)location.replace('/map/'+h)})()", tagPosition: 'head' }],
})
</script>

<style scoped>
.keep { display: grid; gap: 32px; align-items: center }
.keep h2 { text-align: left; margin-bottom: 24px }
.features { display: grid; gap: 22px }
.keepshot { justify-self: center }
@media (min-width: 860px) { .keep { grid-template-columns: 1.4fr 1fr } }
.coming h2 { margin-bottom: 10px }
</style>
