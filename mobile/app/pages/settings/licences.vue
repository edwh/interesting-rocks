<script setup lang="ts">
// S-21 Open-source licences (ux.md). Minimal first version.
import { t } from '@rocks/core/text'
import RoutePage from '~/components/settings/RoutePage.vue'
import { goBack } from '~/components/settings/back'
import { ROUTE } from '~/lib/routes'

const router = useRouter()
const back = () => goBack(router, ROUTE.SETTINGS_LICENCES, window.history.state?.back)
</script>

<template>
  <RoutePage :title="t('about.licences')" testid="settings-licences" @back="back" />
</template>
