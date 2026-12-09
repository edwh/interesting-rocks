<template>
  <div class="page">
    <div class="wrap narrow">
      <h1>Help and support</h1>
      <p class="lede">How to get help with the Interesting Rocks app on Android, iPhone and iPad, how to delete your account, and where to read about your privacy and the places on the map.</p>

      <section>
        <h2 id="help">Getting help</h2>
        <p>Write to <a href="mailto:hello@interesting-rocks.org">hello@interesting-rocks.org</a>. Tell us which phone or tablet you use, the version of the app (Menu, Settings, About) and what happened. A person reads every message.</p>
        <p>The same address is for a place that is missing, wrongly placed or gone, a photo credit that is wrong, or a source of places you think we should use.</p>
      </section>

      <section>
        <h2 id="using">Using the app</h2>
        <ul>
          <li>You do not need an account to look around: the map, search, the layers and filters, the place cards and nearby alerts all work without one.</li>
          <li>A free account lets you mark places as visited, keep a list of places to visit and log a visit. To sign in, open the menu, choose Sign in and type your email address. We send you a link: open it on the same phone or tablet. There is no password.</li>
          <li>The places are kept on your phone or tablet, so the map works with no signal. With online map detail on (Menu, Settings), the map pictures are more detailed when you have a connection.</li>
          <li>On Android, nearby alerts can keep watching while you are out exploring, with the screen off. On iPhone and iPad, nearby alerts work only while the app is open.</li>
        </ul>
      </section>

      <section>
        <h2 id="delete">Deleting your account</h2>
        <p>In the app: Menu, Account, then delete your account. You can download your data there first.</p>
        <p>Without the app: go to <a href="/account/delete">interesting-rocks.org/account/delete</a> and type the address you signed in with. We email you a link to confirm.</p>
        <p>Your account and your reports are deleted. Counts and corrections already used on the map stay, with nothing linking them to you.</p>
      </section>

      <section>
        <h2 id="privacy">Your privacy</h2>
        <p>The <a href="/privacy">privacy notice</a> says what stays on your phone, what leaves it and when, and what we keep.</p>
      </section>

      <section>
        <h2 id="data">Where the places come from</h2>
        <p>Every place comes from an open source whose licence allows reuse: Wikidata, OpenStreetMap and open government lists among them. Photos come from Wikimedia Commons and Geograph. Each source and photo is credited; the <NuxtLink to="/credits/">credits and licences page</NuxtLink> lists them all.</p>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
useHead({ title: 'Help and support · Interesting Rocks', link: [{ rel: 'canonical', href: 'https://interesting-rocks.org/support/' }] })
useSeoMeta({ description: 'Help with the Interesting Rocks app: how to get in touch, how to delete your account, the privacy notice and where the places come from.' })
</script>
