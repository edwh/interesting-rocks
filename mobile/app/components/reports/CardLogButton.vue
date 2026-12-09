<script setup lang="ts">
// "Log a visit" beside "Want to visit" on the place card (ux.md S-08): opens the Log a visit layer over the card. It works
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
  <button type="button" class="act" data-testid="card-log" @click="open">{{ t('card.log') }}</button>
</template>

<style scoped>
.act {
  min-height: var(--target); padding: 0 var(--s-5); border: 1px solid var(--edge); border-radius: var(--r-ctl);
  background: var(--panel); color: var(--ink); font: inherit;
}
</style>
