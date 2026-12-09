<template>
  <div>
    <SiteHeader />
    <main id="main" class="wrap notfound" data-testid="not-found">
      <h1>Page not found</h1>
      <p class="lede">There is nothing at this address. It may have moved, or the link may have a typing mistake.</p>
      <p><NuxtLink to="/">Go to the home page</NuxtLink> or <NuxtLink to="/map/">open the map</NuxtLink>.</p>
    </main>
    <SiteFooter />
  </div>
</template>

<script setup lang="ts">
useHead({ title: 'Page not found · Interesting Rocks', meta: [{ name: 'robots', content: 'noindex' }] })
</script>
