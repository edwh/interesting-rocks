<script setup lang="ts">
// "Log a visit" beside "Want to visit" on the place card (ux.md S-08): opens the Log a visit layer over the card. It works
// signed out, offline and with no server: the report is then kept on the phone (D-UX-29).
import { t } from '@rocks/core/text'
import { openLogVisit, type LogPlace } from '~/lib/reports/openLog'
import { useUiStore } from '~/stores/ui'

const props = defineProps<{ placeId: string; place: LogPlace | null }>()
const ui = useUiStore()

function open(): void {
  openLogVisit(ui, props.place === null ? { placeId: props.placeId } : { placeId: props.placeId, place: props.place })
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
