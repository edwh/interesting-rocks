<template>
  <footer class="site-footer">
    <div class="wrap">
      <div>
        <p>Interesting Rocks is a map of {{ fmt(PLACE_TOTAL) }} interesting places in Britain, and a phone app to carry it.</p>
        <p>The code is free software under the GNU Affero General Public License, version 3. Each source of places and photos is credited on the <NuxtLink to="/credits/">credits and licences page</NuxtLink>. This site sets no cookies and has no analytics.</p>
      </div>
      <nav aria-label="Footer">
        <NuxtLink to="/map/">Map</NuxtLink>
        <NuxtLink to="/credits/">Credits and licences</NuxtLink>
        <a href="/privacy">Privacy</a>
        <a href="/account/delete">Delete your account</a>
        <a href="https://github.com/edwh/interesting-rocks" rel="noopener">Source code</a>
      </nav>
    </div>
  </footer>
</template>

<script setup lang="ts">
import { PLACE_TOTAL, fmt } from '~/lib/layers'
</script>
