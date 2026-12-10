<template>
  <header class="site-header">
    <div class="wrap">
      <NuxtLink to="/" class="brand"><LogoMark /> <span>Interesting Rocks</span></NuxtLink>
      <nav class="nav" aria-label="Main">
        <NuxtLink to="/map/" class="outline">Map</NuxtLink>
        <!-- To the owner's own account of it on the home page (REQ-24). A plain link, not a NuxtLink: that would mark
             it as the current page all over the home page. Not on a phone: three links do not fit beside the name
             there, and the section is on the home page itself. -->
        <a href="/#section-why" class="roomy">Why</a>
        <NuxtLink to="/credits/">Credits</NuxtLink>
      </nav>
    </div>
  </header>
</template>
