<script setup lang="ts">
// S-21 Privacy notice (ux.md): core/text/privacy.en-GB.md with the owner's values, filled at build
// (mobile/modules/privacy.ts).
import notice from '#rocks-privacy'
import { t } from '@rocks/core/text'
import PrivacyNotice from '~/components/about/PrivacyNotice.vue'
import RoutePage from '~/components/settings/RoutePage.vue'
import { goBack } from '~/components/settings/back'
import { ROUTE } from '~/lib/routes'

const router = useRouter()
const back = () => goBack(router, ROUTE.SETTINGS_PRIVACY, window.history.state?.back)
</script>

<template>
  <RoutePage :title="t('about.privacy')" testid="settings-privacy" @back="back">
    <PrivacyNotice :md="notice" />
  </RoutePage>
</template>
