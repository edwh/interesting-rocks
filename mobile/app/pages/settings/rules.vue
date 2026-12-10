<script setup lang="ts">
// S-21 Rules for photos (photos.md 9.3; ux.md 1.4 SETTINGS_RULES), reached from About while the server has photos on.
import { t } from '@rocks/core/text'
import RulesView from '~/components/about/RulesView.vue'
import RoutePage from '~/components/settings/RoutePage.vue'
import { goBack } from '~/components/settings/back'
import { ownerContact } from '~/lib/photos/contact'
import { ROUTE } from '~/lib/routes'

const router = useRouter()
const back = () => goBack(router, ROUTE.SETTINGS_RULES, window.history.state?.back)
</script>

<template>
  <RoutePage :title="t('page.rules.title')" testid="settings-rules" @back="back">
    <RulesView :contact="ownerContact()" />
  </RoutePage>
</template>
