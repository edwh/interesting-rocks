<script setup lang="ts">
// S-13 My reports (ux.md). The container is components/reports/MyReportsPage.vue; this file navigates: a place opens on the
// map with its card, and a draft opens again in Log a visit over that card.
import { LAYER } from '@rocks/core/nav'
import { t } from '@rocks/core/text'
import MyReportsPage from '~/components/reports/MyReportsPage.vue'
import RoutePage from '~/components/settings/RoutePage.vue'
import { goBack } from '~/components/settings/back'
import { useAccountAccess } from '~/lib/account/access'
import { openLogVisit } from '~/lib/reports/openLog'
import { focusComments } from '~/lib/comments/addComment'
import { ROUTE } from '~/lib/routes'
import { useUiStore } from '~/stores/ui'

const router = useRouter()
const ui = useUiStore()
const access = useAccountAccess()
const back = () => goBack(router, ROUTE.REPORTS, window.history.state?.back)

async function openPlace(placeId: string, log: boolean): Promise<void> {
  await router.push(ROUTE.MAP)
  ui.openLayer(LAYER.CARD, { key: placeId, props: { placeId } })
  if (log) await openLogVisit(ui, { placeId }, access)
}
/** A row of the Comments tab: the place's card, scrolled to its Comments section (comments.md 2.6). */
async function openComments(placeId: string): Promise<void> {
  focusComments(placeId)
  await openPlace(placeId, false)
}
</script>

<template>
  <RoutePage :title="t('reports.title')" testid="reports" @back="back">
    <MyReportsPage @open-place="openPlace($event, false)" @continue="openPlace($event, true)" @open-comments="openComments" />
  </RoutePage>
</template>
