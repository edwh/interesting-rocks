<script setup lang="ts">
// S-15 Delete my account (ux.md). The container is components/account/DeleteAccountPage.vue; this file navigates. When the
// account is gone (or the screen is reached signed out) it is replaced by the account screen, so Back cannot return to it.
import { t } from '@rocks/core/text'
import DeleteAccountPage from '~/components/account/DeleteAccountPage.vue'
import { goBack } from '~/components/account/back'
import RoutePage from '~/components/settings/RoutePage.vue'
import { ROUTE } from '~/lib/routes'

const router = useRouter()
const back = () => goBack(router, ROUTE.ACCOUNT_DELETE, window.history.state?.back)
</script>

<template>
  <RoutePage :title="t('delete.title')" testid="account-delete" @back="back">
    <DeleteAccountPage @done="router.replace(ROUTE.ACCOUNT)" />
  </RoutePage>
</template>
