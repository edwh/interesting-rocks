<script setup lang="ts">
// S-21 Privacy notice (ux.md). Minimal first version.
import { t } from '@rocks/core/text'
import RoutePage from '~/components/settings/RoutePage.vue'
import { goBack } from '~/components/settings/back'
import { ROUTE } from '~/lib/routes'

const router = useRouter()
const back = () => goBack(router, ROUTE.SETTINGS_PRIVACY, window.history.state?.back)
</script>

<template>
  <RoutePage :title="t('about.privacy')" testid="settings-privacy" @back="back" />
</template>
