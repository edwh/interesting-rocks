<script setup lang="ts">
// S-14 Sign in (ux.md). The container is components/account/SignInPage.vue; this file navigates. Done and Back return the
// person to where they started (a requireSignIn caller included: leaving answers it).
import { t } from '@rocks/core/text'
import SignInPage from '~/components/account/SignInPage.vue'
import { goBack } from '~/components/account/back'
import RoutePage from '~/components/settings/RoutePage.vue'
import { ROUTE } from '~/lib/routes'

const router = useRouter()
const back = () => goBack(router, ROUTE.SIGNIN, window.history.state?.back)
</script>

<template>
  <RoutePage :title="t('signin.title')" testid="signin" @back="back">
    <SignInPage @leave="back" @privacy="router.push(ROUTE.SETTINGS_PRIVACY)" />
  </RoutePage>
</template>
