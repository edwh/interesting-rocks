<template>
  <div class="page">
    <div class="wrap narrow">
      <h1>Credits and licences</h1>
      <p class="lede">Every place in Interesting Rocks comes from a source whose licence allows reuse, or whose owner has given us permission. Here is each layer with its source, its licence and the credit it asks for.</p>

      <h2 id="milestone-society">With thanks to the Milestone Society</h2>
      <SocietyCredit big :revised="societyRevised(milestones)">
        <p><strong>Most of the milestones and fingerposts on the map, and all of its boundary stones, wayside crosses and toll houses, come from the records of {{ SOCIETY.name }}.</strong></p>
        <p><template v-if="SOCIETY_COUNT">The Society's members have recorded {{ fmt(SOCIETY_COUNT) }} of these across Britain and Ireland</template><template v-else>The Society's members record these across Britain and Ireland</template>, from milestones, canal mileposts and fingerposts to boundary markers and old toll houses. They have surveyed and photographed many of them, and they keep the records up to date. The Society kindly lets us show its records here and in the app.</p>
        <p>It works to find, record, research and look after milestones and other old waymarkers. To find out more, see its records for yourself, or join, visit <a :href="SOCIETY.url" rel="noopener">{{ SOCIETY.shortUrl }}</a>. Registered charity {{ SOCIETY.charity }}.</p>
      </SocietyCredit>
      <p>Where the Society and another source record the same milestone, the map shows the Society's record. Many of its records have a photo on Geograph. The map shows that photo from Geograph's own server, with the photographer's name and a link to the photo's page on Geograph.</p>

      <h2 id="layers">Places, layer by layer</h2>
      <ul class="layerlist" data-testid="credit-layers">
        <li v-for="l in LAYERS" :id="`layer-${l.key}`" :key="l.key" :data-layer="l.key">
          <h3><PinDot :layer="l" /> {{ l.name }}</h3>
          <p class="d">{{ l.description }}</p>
          <dl>
            <dt>Source</dt><dd>{{ l.source }}</dd>
            <dt>Licence</dt><dd>{{ l.licence }}</dd>
            <template v-if="l.attribution"><dt>Credit</dt><dd>{{ l.attribution }}</dd></template>
            <dt>Places</dt><dd>{{ fmt(l.count) }}</dd>
          </dl>
        </li>
      </ul>

      <h2 id="photos">Photos</h2>
      <p>Photos come from <a href="https://commons.wikimedia.org/" rel="noopener">Wikimedia Commons</a> and <a href="https://www.geograph.org.uk/" rel="noopener">Geograph</a>. Each one is shown with its author and licence (CC BY, CC BY-SA, CC0 or public domain) and a link to where it came from. Most Geograph photos on the map are kept on this site's own server. The photos for the Milestone Society's records are shown from Geograph's own server, as Geograph allows, each linked to its page on Geograph. CC BY and CC BY-SA photos with no named author, and photos with a non-commercial or no-derivatives licence, are left out. A public-domain photo may have an unknown author, and is credited that way.</p>
      <p>The pictures of the app on this site show photos from Wikimedia Commons: the Angel of the North by David Wilson Clarke (CC BY 2.5) and Arbor Low by MichaelMaggs (CC BY-SA 4.0).</p>
      <p data-testid="credit-people-photos">In the app, people can add their own photos to a place. Each one is checked before anyone else sees it, then shown with the name its sender chose, under the licence CC BY-SA 4.0. We added one ourselves, to show how this looks: the <a href="https://commons.wikimedia.org/wiki/File:Angel_of_The_North.jpg" rel="noopener">Angel of the North by Nadia Wahab</a> (CC BY-SA 4.0), from Wikimedia Commons, reduced in size.</p>

      <h2 id="tiles">Map tiles</h2>
      <p>The map is drawn on tiles from <a href="https://www.openstreetmap.org/copyright" rel="noopener">OpenStreetMap</a>. Map &copy; OpenStreetMap contributors, available under the <a href="https://opendatacommons.org/licenses/odbl/" rel="noopener">Open Database Licence</a>. The tiles are fetched from tile.openstreetmap.org when you open the map page.</p>

      <h2 id="fonts">Fonts</h2>
      <p>The fonts are bundled with this site and are not fetched from a font service. All three are under the SIL Open Font Licence 1.1.</p>
      <ul>
        <li>Newsreader, for headings. <a href="/fonts/LICENSES/Newsreader-OFL.txt">Licence text</a>.</li>
        <li>IBM Plex Sans, for text. <a href="/fonts/LICENSES/IBM-Plex-Sans-OFL.txt">Licence text</a>.</li>
        <li>IBM Plex Mono, for figures and coordinates. <a href="/fonts/LICENSES/IBM-Plex-Mono-OFL.txt">Licence text</a>.</li>
      </ul>

      <h2 id="code">The code</h2>
      <p>The code for the site, the map and the app is free software under the GNU Affero General Public License, version 3. The source is on GitHub at <a href="https://github.com/edwh/interesting-rocks" rel="noopener">github.com/edwh/interesting-rocks</a>. The data files keep their sources' licences, as listed above.</p>

      <h2 id="stores">The app stores</h2>
      <p>App Store is a service mark of Apple Inc. Google Play and the Google Play logo are trademarks of Google LLC.</p>

      <h2 id="not-used">Not used</h2>
      <p>We do not use some well-known collections, because their terms do not allow it: Atlas Obscura, the Woodland Trust Ancient Tree Inventory, the Megalithic Portal, the Ghostsigns archive and English Heritage's blue plaque data.</p>
      <p>If you look after one of these collections and would like its places on the map, we would be glad to hear from you: <a href="mailto:hello@interesting-rocks.org">hello@interesting-rocks.org</a>.</p>

      <h2 id="privacy">Your privacy</h2>
      <p>This site sets no cookies and has no analytics. Only the map and the page of a single place load anything from another address. The map gets its tiles from tile.openstreetmap.org (OpenStreetMap), the photos of a place you open from upload.wikimedia.org and thumb.wikimedia.org (Wikimedia Commons), and, when you open one of the Milestone Society's records, the photo's details from api.geograph.org.uk. Both show Geograph's photos from Geograph's picture servers (such as s0.geograph.org.uk). Your browser asks them directly, so they see your internet address and which tiles or photos it asks for, and so which places you are looking at. Every other page loads only from this site.</p>
      <p>The app's privacy notice is at <a href="/privacy">/privacy</a>, and you can delete an account at <a href="/account/delete">/account/delete</a>.</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { LAYERS, fmt } from '~/lib/layers'
import { SOCIETY, societyRevised } from '~/lib/society'
import { SOCIETY_COUNT } from '~/lib/society-count'
// The revision dates are the same for every Society layer's spreadsheets; the milestones layer's credit has the widest range.
const milestones = LAYERS.find((l) => l.key === 'milestones')
useHead({ title: 'Credits and licences · Interesting Rocks', link: [{ rel: 'canonical', href: 'https://interesting-rocks.org/credits/' }] })
useSeoMeta({ description: 'Every source of places and photos in Interesting Rocks, with its licence and the credit it asks for. Map tiles, fonts and code.' })
</script>
