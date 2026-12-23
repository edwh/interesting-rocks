<template>
  <aside class="society" :class="{ big }" data-testid="society-credit">
    <a :href="SOCIETY.url" rel="noopener" class="logo"><img :src="SOCIETY.logo" :alt="SOCIETY.name" :width="big ? 62 : 26" :height="big ? 90 : 38" /></a>
    <div>
      <slot>
        <p><strong>From the database of {{ SOCIETY.name }}</strong><template v-if="record">, record {{ record }}</template>.</p>
      </slot>
      <p class="small">Data &copy; {{ SOCIETY.name }}<template v-if="revised">, revised {{ revised }}</template>. Used with permission. <a :href="SOCIETY.url" rel="noopener">{{ SOCIETY.shortUrl }}</a></p>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { SOCIETY } from '~/lib/society'
defineProps<{ record?: string; revised?: string; big?: boolean }>()
</script>

<style scoped>
.society { display: flex; gap: 12px; align-items: flex-start; margin: 0 0 16px; padding: 10px 12px; border: 1px solid var(--rule); border-radius: 8px; max-width: 62ch }
.society p { margin: 0 0 4px; font-size: .875rem }
.society .small { font-size: .75rem; color: var(--muted) }
.society .small a { color: inherit }
/* The logo stays black on white in dark mode too, as the Society's policy asks. */
.logo { flex: none; display: block; background: #fff; padding: 3px; border-radius: 4px; line-height: 0 }
.logo img { display: block; height: auto }
.big { padding: 16px 18px; gap: 18px }
.big p { font-size: 1rem }
.big .small { font-size: .875rem }
/* On a phone the big box puts the logo above its words, so the words keep the width. */
@media (max-width: 480px) { .big { flex-direction: column; gap: 12px } .big .logo img { width: 46px; height: auto } }
</style>
