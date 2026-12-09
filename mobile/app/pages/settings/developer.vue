<script setup lang="ts">
// S-23 Developer corner (ux.md). Minimal first version.
import { t } from '@rocks/core/text'
import RoutePage from '~/components/settings/RoutePage.vue'
import { goBack } from '~/components/settings/back'
import { ROUTE } from '~/lib/routes'

const router = useRouter()
const back = () => goBack(router, ROUTE.SETTINGS_DEVELOPER, window.history.state?.back)
</script>

<template>
  <RoutePage :title="t('dev.title')" testid="settings-developer" @back="back" />
</template>
