<script setup lang="ts">
// Places that buzz (ux.md S-16, ROUTE.ALERTS_LAYERS): the layer groups with their own saved set.
import { t } from '@rocks/core/text'
import AlertLayerPicker from '~/components/alerts/AlertLayerPicker.vue'
import { goBack } from '~/components/alerts/back'
import RoutePage from '~/components/settings/RoutePage.vue'
import { ROUTE } from '~/lib/routes'

const router = useRouter()
const back = () => goBack(router, ROUTE.ALERTS_LAYERS, window.history.state?.back)
</script>

<template>
  <RoutePage :title="t('alerts.layers.title')" testid="alerts-layers" @back="back">
    <AlertLayerPicker />
  </RoutePage>
</template>
