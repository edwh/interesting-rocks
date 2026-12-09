<script setup lang="ts">
// S-15 Account (ux.md). The container is components/account/AccountPage.vue; this file navigates. It replaces the stand-in
// that Settings led to (components/settings/later.ts sends the row here once this route exists).
import { t } from '@rocks/core/text'
import AccountPage from '~/components/account/AccountPage.vue'
import { goBack } from '~/components/account/back'
import RoutePage from '~/components/settings/RoutePage.vue'
import { ROUTE } from '~/lib/routes'

const router = useRouter()
const back = () => goBack(router, ROUTE.ACCOUNT, window.history.state?.back)
</script>

<template>
  <RoutePage :title="t('account.title')" testid="account" @back="back">
    <AccountPage @sign-in="router.push({ path: ROUTE.SIGNIN, query: { for: 'account' } })" @delete="router.push(ROUTE.ACCOUNT_DELETE)" />
  </RoutePage>
</template>
