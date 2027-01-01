<template>
  <div>
    <section class="hero">
      <div class="wrap">
        <div>
          <p class="eyebrow" data-testid="eyebrow">{{ eyebrowLine(android, ios) }}</p>
          <h1>Interesting Rocks</h1>
          <p class="lede" data-testid="promise">
            Land art, holy wells, standing stones, follies and {{ fmt(PLACE_TOTAL) }} other odd corners of Britain, on a map that sits on your phone and works with no signal.
          </p>
          <InstallCalls note />
          <p class="alt">Want a look first? <NuxtLink to="/map/">Try a simpler version of the map in your browser</NuxtLink>.</p>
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
        <p class="sub">All of this works in the app today.</p>
        <div class="grid3">
          <article class="card">
            <h3>The whole map, on your phone</h3>
            <p>All {{ fmt(PLACE_TOTAL) }} places and the whole map are stored on your phone. It is fully offline: find your way to any place, down to the gates and paths around it, with no signal at all.</p>
            <PhoneShot class="shot" name="app-map" alt="The app's map of Britain, with the places gathered into numbered groups." />
          </article>
          <article class="card">
            <h3>Layers and filters</h3>
            <p>{{ LAYER_TOTAL }} layers, from land art and prehistoric sites to holy wells and plaques. Switch each one on or off, and choose between just the highlights and all of them.</p>
            <PhoneShot class="shot" name="app-layers" alt="The Layers and filters sheet in the app, with a switch for each layer and its number of places." />
          </article>
          <article class="card">
            <h3>A buzz when you walk near something</h3>
            <p>Turn on nearby alerts and your phone buzzes when you get close to a place, and shows you its picture. You choose which layers alert you, and how close you need to be.</p>
            <p v-if="ios.state !== 'soon'" data-testid="buzz-iphone">On iPhone and iPad it buzzes only while the app is open.</p>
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
              <p>With a free account, mark a place as visited once you have been, and look back at your list of visited places whenever you like.</p>
            </div>
            <div class="feature">
              <span class="ic"><svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.8l2.7 5.8 6.3.7-4.7 4.3 1.3 6.3L12 16.6l-5.6 3.3 1.3-6.3L3 9.3l6.3-.7z" /></svg></span>
              <h3>A wishlist</h3>
              <p>Save the places you want to see, then show only those on the map.</p>
            </div>
            <div class="feature">
              <span class="ic"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4l10-10-4-4L4 16z" /><path d="M13.5 6.5l4 4" /></svg></span>
              <h3>Say what you found</h3>
              <p data-testid="log-line">Mark a place as visited, then add photos and say what state it is in and whether the pin is in the right spot. If you couldn't find it, say that too. You can do this with no signal, and it is sent when you are back online. Nothing changes on the map for everyone until it has been checked.</p>
              <p data-testid="log-position-line">A report includes where your phone was, which helps get the pin in the right place. You can untick this if you prefer.</p>
              <p data-testid="log-photo-line">Add your own photos to a visit log. Each one is checked before anyone else sees it, then shown on the place with your name.</p>
            </div>
            <div class="feature">
              <span class="ic"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-6-5.6-6-10a6 6 0 0 1 12 0c0 4.4-6 10-6 10z" /><path d="M12 8v6M9 11h6" /></svg></span>
              <h3>Add a place the map is missing</h3>
              <p data-testid="add-place-line">Found something that isn't on the map? Add it, saying where it is, what it is and how to find it. It appears on your own map straight away, and on everyone's once it has been checked.</p>
            </div>
            <div class="feature">
              <span class="ic"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 5h14v10H10l-5 4z" /><path d="M9 9h6M9 12h4" /></svg></span>
              <h3>Comment on a place</h3>
              <p data-testid="comment-line">Say what a place is like now, how to find it or what to look out for. Each comment is checked before anyone else sees it, then shown on the place with the name you choose.</p>
            </div>
            <div class="feature">
              <span class="ic"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg></span>
              <h3>Look around without an account</h3>
              <p data-testid="account-line">You do not need an account to look around. You only need one to keep track of the places you visit, and it is free.</p>
            </div>
          </div>
        </div>
        <PhoneShot class="keepshot" name="app-places" alt="Your places in the app: a Want to visit list with the Angel of the North, Arbor Low and The Kelpies." />
      </div>
    </section>

    <section id="section-places" class="section">
      <div class="wrap">
        <h2>Where the places come from</h2>
        <p class="sub">{{ fmt(PLACE_TOTAL) }} places in {{ LAYER_TOTAL }} layers. <template v-if="SOCIETY_COUNT">They come from open data that may be reused, and from the records of the Milestone Society, which lets us use them.</template><template v-else>All of them come from open data that may be reused.</template> Every photo is credited with its author and licence.</p>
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
          <li>Journeys: places worth a short detour on your way somewhere.</li>
          <li v-if="ios.state === 'soon'">An iPhone app. Until it is ready, you can use this website or the Android app.</li>
        </ul>
      </div>
    </section>

    <!-- The owner's own account of it (REQ-24), in the manner of the same section on the site of his other app. The
         words are his: he reviewed and changed them on 10 December 2026. Change them only at his word. -->
    <section id="section-why" class="section">
      <div class="wrap">
        <div class="why">
          <img class="me" src="/images/edward.webp" alt="Edward" width="128" height="128" loading="lazy" decoding="async" />
          <div>
            <h2>Why I'm building this</h2>
            <p>I'm Edward. I like going to find things: a sculpture up on a fell, a stone circle in a field, a milestone in a verge, a manicule (the pointing hand) on an old signpost, a faded advertisement still clinging to the end of a terrace. This began as a map of Andy Goldsworthy's works, so that I could plan days out to see them.</p>
            <p>A map is fine for planning. But I also wanted to stumble across things when I was out anyway. So the app keeps the whole map on the phone, where it works with no signal, and buzzes when I walk near something.</p>
            <p>These things fade, fall over and get moved. Don't we all? I'd like Interesting Rocks to grow into a way of keeping an eye on them, a bit like geocaching: the people who go and look say whether a thing is still there and what state it is in.</p>
            <p>It all rests on the patient and generous mapping that many people have done over the years. Thank you. If you have a dataset of things like these, I'd like to hear from you: <a href="mailto:hello@interesting-rocks.org">hello@interesting-rocks.org</a>.</p>
            <p>I build things like this in my spare time. Another of my projects is <a href="https://www.ilovefreegle.org" target="_blank" rel="noopener">Freegle</a>, which helps people give away things they no longer need instead of throwing them out.</p>
          </div>
        </div>
      </div>
    </section>

    <section id="section-get" class="section">
      <div class="wrap">
        <div class="cta">
          <h2>Get Interesting Rocks</h2>
          <p data-testid="get-line">{{ getLine(android, ios) }}</p>
          <InstallCalls centre note />
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { LAYERS, LAYER_TOTAL, PLACE_TOTAL, fmt } from '~/lib/layers'
import { SOCIETY_COUNT } from '~/lib/society-count'
import { androidCallFrom, eyebrowLine, getLine, iosCallFrom } from '~/lib/store'

const android = androidCallFrom(useRuntimeConfig().public)
const ios = iosCallFrom(useRuntimeConfig().public)

const TITLE = "Interesting Rocks: an app and a map of Britain's odd corners"
const BLURB = `A phone app with ${fmt(PLACE_TOTAL)} interesting places in Britain: land art, prehistoric sites, holy wells, follies, plaques and more. Works offline.`
const IMAGE_ALT = 'The Interesting Rocks app: a map of Britain and the card for the Angel of the North.'
useHead({ title: TITLE, link: [{ rel: 'canonical', href: 'https://interesting-rocks.org/' }] })
useSeoMeta({
  description: BLURB,
  ogTitle: TITLE,
  ogDescription: BLURB,
  ogType: 'website',
  ogUrl: 'https://interesting-rocks.org/',
  ogSiteName: 'Interesting Rocks',
  // Facebook keeps a picture by its address: raise v when og.jpg changes, or it goes on showing the old one
  ogImage: 'https://interesting-rocks.org/images/og.jpg?v=3',
  ogImageWidth: 1200,
  ogImageHeight: 630,
  ogImageAlt: IMAGE_ALT,
  twitterCard: 'summary_large_image',
  twitterTitle: TITLE,
  twitterDescription: BLURB,
  twitterImage: 'https://interesting-rocks.org/images/og.jpg?v=3',
})

// The app shares a place as <site>/#<place id>. A link of that kind that lands here goes to the map before anything is drawn.
useHead({
  script: [{ innerHTML: "(function(){var h=location.hash;if(/^#[a-z0-9_-]{1,80}$/.test(h)&&h.indexOf('#section-')!==0)location.replace('/map/'+h)})()", tagPosition: 'head' }],
})
</script>

<style scoped>
.keep { display: grid; gap: 32px; align-items: center }
.keep h2 { text-align: left; margin-bottom: 24px }
.features { display: grid; gap: 22px }
/* A second paragraph of a feature sits under the first, beside the icon, not beneath it. */
.feature p + p { grid-column: 2; margin-top: 6px }
.keepshot { justify-self: center }
@media (min-width: 860px) { .keep { grid-template-columns: 1.4fr 1fr } }
.coming h2 { margin-bottom: 10px }
/* Why I'm building this: his picture beside a column of plain text, the picture above it on a narrow screen. */
.why { display: grid; gap: 22px; max-width: 760px; margin: 0 auto; justify-items: start }
.why h2 { text-align: left; margin-bottom: 14px }
.why p { max-width: 62ch }
.why p:last-child { margin-bottom: 0 }
.why .me { width: 104px; height: 104px; border-radius: 50%; object-fit: cover; box-shadow: 0 1px 5px rgba(0, 0, 0, .25) }
@media (min-width: 640px) {
  .why { grid-template-columns: auto minmax(0, 1fr); gap: 32px }
  .why .me { width: 128px; height: 128px }
}
</style>
