<script setup lang="ts">
// SEAM: the stand-in page for Nearby alerts and Account until their milestones build them (see
// components/settings/later.ts). Reached only from the Settings rows, and only while no real page exists.
import { computed } from 'vue'
import { t } from '@rocks/core/text'
import LaterVersion from '~/components/settings/LaterVersion.vue'
import RoutePage from '~/components/settings/RoutePage.vue'
import { goBack } from '~/components/settings/back'
import { LATER_WORDS, isLaterWhat } from '~/components/settings/later'
import { ROUTE } from '~/lib/routes'

const route = useRoute()
const router = useRouter()
const what = computed(() => (isLaterWhat(route.params.what) ? route.params.what : 'alerts'))
// A sibling of the data page: with nothing to pop it goes to Settings, as that one does.
const back = () => goBack(router, ROUTE.SETTINGS_DATA, window.history.state?.back)
</script>

<template>
  <RoutePage :title="t(LATER_WORDS[what].title)" :testid="`settings-later-${what}`" @back="back">
    <LaterVersion :what="what" />
  </RoutePage>
</template>
