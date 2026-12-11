<template>
  <div class="wrap notfound" data-testid="not-found">
    <h1>Page not found</h1>
    <p class="lede">There is nothing at this address. The page may have moved, or there may be a mistake in the link.</p>
    <p><NuxtLink to="/">Go to the home page</NuxtLink> or <NuxtLink to="/map/">open the map</NuxtLink>.</p>
  </div>
</template>

<script setup lang="ts">
useHead({ title: 'Page not found · Interesting Rocks', meta: [{ name: 'robots', content: 'noindex' }] })
</script>
