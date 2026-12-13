<script setup lang="ts">
// "Couldn't find it, or spotted a problem?" under the card's buttons (ux.md S-08, decision I-70): opens the whole Log a visit
// form over the card, with its "What happened?" question. Finding it is "Mark as visited", which opens the visit flow. It works
// offline as before; signed out it asks for sign-in first and opens once the person is back signed in (I-25).
import { t } from '@rocks/core/text'
import { useAccountAccess } from '~/lib/account/access'
import { openLogVisit, type LogPlace } from '~/lib/reports/openLog'
import { useUiStore } from '~/stores/ui'

const props = defineProps<{ placeId: string; place: LogPlace | null }>()
const ui = useUiStore()
const access = useAccountAccess()

function open(): void {
  void openLogVisit(ui, props.place === null ? { placeId: props.placeId } : { placeId: props.placeId, place: props.place }, access)
}
</script>

<template>
  <button type="button" class="link" data-testid="card-log" @click="open">{{ t('card.log') }}</button>
</template>

<style scoped>
.link {
  display: block; min-height: var(--target); margin: var(--s-2) 0 0; padding: 0; border: 0; background: none;
  color: var(--link, var(--ink)); font: inherit; text-decoration: underline; text-align: left;
}
</style>
