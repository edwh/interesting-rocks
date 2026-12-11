<script setup lang="ts">
// A sentence from the catalogue with an {email} in it ("Signed in as {email}"): the address is shown whole and may break
// only after the @ or before a dot (EmailAddress; ux.md section 0, "An email address").
import { computed } from 'vue'
import { tParts, type TextKey } from '@rocks/core/text'
import EmailAddress from './EmailAddress.vue'

const props = defineProps<{ textKey: TextKey; email: string }>()
const parts = computed(() => tParts(props.textKey, { email: props.email }, ['email']))
</script>

<template>
  <template v-for="(p, i) in parts" :key="i"><EmailAddress v-if="p.bold" :address="p.text" /><template v-else>{{ p.text }}</template></template>
</template>
