<script setup lang="ts">
// If exploring keeps stopping (ux.md S-16, ROUTE.ALERTS_HELP): why a phone may stop an app that runs in the background,
// the route to the phone's battery settings (the app never asks to skip the battery rules by itself, D-ALERT-24), and
// what happened lately: the plugin's diagnostics, a time and a code each, never a position, with Copy.
import { onMounted, ref } from 'vue'
import { t } from '@rocks/core/text'
import { useServices } from '~/composables/useServices'
import { copyText } from '~/lib/place/clipboard'
import { useAlertsStore } from '~/stores/alerts'

const { alerts, clock } = useServices()
const store = useAlertsStore()

interface Entry { atMs: number; code: string; detail: string }
const entries = ref<Entry[]>([])
const copied = ref(false)

function when(ms: number): string {
  const d = new Date(ms + clock.offsetMinutes(ms) * 60_000)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`
}
const lines = (): string => entries.value.map((e) => `${when(e.atMs)} ${e.code}${e.detail ? ` ${e.detail}` : ''}`).join('\n')

onMounted(async () => {
  try {
    entries.value = (await alerts.getDiagnostics()).entries
  } catch {
    entries.value = []
  }
})
async function copy(): Promise<void> {
  copied.value = await copyText(lines())
}
</script>

<template>
  <div class="help" data-testid="alerts-help">
    <p class="help-body">{{ t('alerts.help.body') }}</p>
    <button v-if="alerts.available" type="button" class="help-open" data-testid="alerts-help-battery" @click="store.controller.openSettings('battery')">
      {{ t('alerts.help.open') }}
    </button>
    <p class="help-note">{{ t('alerts.help.note') }}</p>

    <h2 class="help-head">{{ t('alerts.diag.head') }}</h2>
    <p v-if="entries.length === 0" class="help-note" data-testid="alerts-diag-empty">{{ t('alerts.diag.empty') }}</p>
    <ul v-else class="diag" data-testid="alerts-diag">
      <li v-for="(e, i) in entries" :key="i"><span class="diag-when">{{ when(e.atMs) }}</span> <span class="diag-code">{{ e.code }}</span> <span v-if="e.detail">{{ e.detail }}</span></li>
    </ul>
    <button v-if="entries.length > 0" type="button" class="help-copy" data-testid="alerts-diag-copy" @click="copy">{{ t('alerts.diag.copy') }}</button>
    <p class="help-note">{{ t('alerts.diag.note') }}</p>
    <span v-if="copied" class="sr-only" role="status" data-testid="alerts-diag-copied">{{ t('common.done') }}</span>
  </div>
</template>

<style scoped>
.help-body { margin: 0 0 var(--s-4); font-size: var(--fs-body); line-height: var(--lh-body); }
.help-note { margin: 0 0 var(--s-4); color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small); }
.help-head {
  margin: var(--s-5) 0 var(--s-2); font-size: var(--fs-label); line-height: var(--lh-label); letter-spacing: var(--ls-label);
  text-transform: uppercase; color: var(--muted); font-weight: 500;
}
.help-open, .help-copy {
  display: block; width: 100%; min-height: var(--target); margin-bottom: var(--s-3); border: 1px solid var(--edge); border-radius: var(--r-ctl);
  background: transparent; color: var(--ink); font: inherit;
}
.diag { margin: 0 0 var(--s-3); padding: 0; list-style: none; font-family: var(--mono, monospace); font-size: var(--fs-small); }
.diag li { padding: var(--s-1) 0; border-bottom: 1px solid var(--rule); }
.diag-when { color: var(--muted); }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
</style>
