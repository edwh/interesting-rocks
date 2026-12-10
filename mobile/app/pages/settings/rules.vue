<script setup lang="ts">
// S-21 Rules for photos (photos.md 9.3; ux.md 1.4 SETTINGS_RULES), reached from About while the server has photos on.
import { inject } from 'vue'
import { t } from '@rocks/core/text'
import { ACCOUNT_ACCESS_KEY } from '~/lib/account/access'
import RulesView from '~/components/about/RulesView.vue'
import RoutePage from '~/components/settings/RoutePage.vue'
import { goBack } from '~/components/settings/back'
import { ownerContact } from '~/lib/photos/contact'
import { ROUTE } from '~/lib/routes'

const router = useRouter()
const back = () => goBack(router, ROUTE.SETTINGS_RULES, window.history.state?.back)
// the parts for places and comments while the server has each on (comments.md 6)
const access = inject(ACCOUNT_ACCESS_KEY, null)
</script>

<template>
  <RoutePage :title="t('page.rules.title')" testid="settings-rules" @back="back">
    <RulesView :contact="ownerContact()" :places="access?.placesOn.value === true" :comments="access?.commentsOn.value === true" />
  </RoutePage>
</template>
