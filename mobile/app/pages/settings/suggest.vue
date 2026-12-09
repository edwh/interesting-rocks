<script setup lang="ts">
// S-22 Suggest a data source (ux.md). SEAM: the form comes with the server (decisions.md M4); until then the page
// says why it does nothing. Reached only from the last row of About (D-UX-12).
import { t } from '@rocks/core/text'
import LaterVersion from '~/components/settings/LaterVersion.vue'
import RoutePage from '~/components/settings/RoutePage.vue'
import { goBack } from '~/components/settings/back'
import { ROUTE } from '~/lib/routes'

const router = useRouter()
const back = () => goBack(router, ROUTE.SETTINGS_SUGGEST, window.history.state?.back)
</script>

<template>
  <RoutePage :title="t('suggest.title')" testid="settings-suggest" @back="back">
    <LaterVersion what="suggest" />
  </RoutePage>
</template>
