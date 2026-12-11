<script setup lang="ts">
// An email address on the screen (ux.md section 0, "An email address"; lib/account/email.ts). Whole, it may break only
// after the @ or before a dot (a <wbr> between pieces; a piece longer than the line still breaks rather than run off).
// Short (in a row): one line that shortens in the middle when too long, the name before the @ giving way first and the
// @ with the domain staying. Either way a screen reader reads the whole address (short: from a hidden copy in one piece).
import { computed } from 'vue'
import { emailPieces, emailSplit } from '~/lib/account/email'

const props = defineProps<{ address: string; short?: boolean }>()
const pieces = computed(() => emailPieces(props.address))
const split = computed(() => emailSplit(props.address))
</script>

<template>
  <!-- the two shown halves are boxes of their own, which a screen reader would read with a gap between: it reads the
       whole address, in one piece, from the hidden copy instead -->
  <span v-if="short" class="email email-short"><span class="sr-only">{{ address }}</span><span class="email-local" :class="{ keep: split.local.length > 5 }" aria-hidden="true">{{ split.local }}</span><span v-if="split.domain" class="email-domain" aria-hidden="true">{{ split.domain }}</span></span>
  <span v-else class="email"><template v-for="(p, i) in pieces" :key="i"><wbr v-if="i > 0"><span class="email-piece">{{ p }}</span></template></span>
</template>

<style scoped>
.email:not(.email-short) { overflow-wrap: break-word; }
.email-short { display: inline-flex; min-width: 0; max-width: 100%; overflow: hidden; white-space: nowrap; vertical-align: bottom; }
.email-local, .email-domain { overflow: hidden; text-overflow: ellipsis; }
/* The name gives way; a name of more than five letters keeps the first few (a shorter one is narrower than that and would
   stand in a wider box). The domain never shrinks (shrinking by a fraction of a pixel drew an ellipsis on a whole domain),
   and only a domain wider than two thirds of the room is cut. */
.email-local { flex: 0 1 auto; min-width: 0; }
.email-local.keep { min-width: 2.5em; }
.email-domain { flex: none; max-width: 67%; }
</style>
