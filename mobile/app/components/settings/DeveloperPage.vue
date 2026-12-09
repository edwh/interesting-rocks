<script setup lang="ts">
// S-23 Developer corner, the container (ux.md section C, P; architecture.md sections 4 and 10). Reads and keeps the
// address overrides (they take effect at the next start), works out where each address in effect came from, tests
// the connection, shows the log and hands the diagnostics over through FilesPort.exportFile. Checking for new
// places and putting the bundled places back belong to the data store: they go out as events, and the page passes
// the answer back in `dataStatus`.
import { onMounted, ref, shallowRef, watch } from 'vue'
import { t } from '@rocks/core/text'
import type { AddressKey, AddressOverrides } from '@rocks/core/config'
import type { LogEntry } from '@rocks/core/ports'
import { useServices } from '~/composables/useServices'
import { buildDefaults } from '~/lib/build'
import DeveloperView from './DeveloperView.vue'
import { diagnosticsText, effectiveAddresses, loadOverrides, saveOverride, testConnection } from './devCorner'
import type { EffectiveAddress } from './devCorner'

const props = defineProps<{ dataVersion: string | null; dataStatus: string | null; busy: boolean }>()
const emit = defineEmits<{ 'check-data': []; 'reset-places': [] }>()

const { config, prefs, http, log, files } = useServices()
const overrides = ref<AddressOverrides>({})
const effective = shallowRef<EffectiveAddress[]>([])
const entries = shallowRef<readonly LogEntry[]>([])
const status = ref<string | null>(null)
const testing = ref(false)

function refreshLog(): void {
  entries.value = [...log.entries()]
}

onMounted(async () => {
  overrides.value = await loadOverrides(prefs)
  effective.value = effectiveAddresses(config, buildDefaults(), overrides.value)
  refreshLog()
})

watch(
  () => props.dataStatus,
  (s) => {
    if (s) status.value = s
    refreshLog()
  },
)

async function save(c: { key: AddressKey; value: string }): Promise<void> {
  const r = await saveOverride(prefs, c.key, c.value, config.build)
  if (r.ok) {
    overrides.value = { ...overrides.value, [c.key]: r.url }
    log.info('dev', 'address saved for the next start', { key: c.key })
  }
}

async function test(): Promise<void> {
  testing.value = true
  const r = await testConnection(http, config.serverUrl)
  testing.value = false
  status.value = r.ok ? t('dev.test_ok', { v: r.version }) : t('dev.test_fail', { url: config.serverUrl })
  refreshLog()
}

async function copyLog(): Promise<void> {
  refreshLog()
  const text = diagnosticsText(config, props.dataVersion, entries.value)
  try {
    const r = await files.exportFile({ fileName: 'interesting-rocks-diagnostics.txt', mime: 'text/plain', text })
    if (r !== 'cancelled') status.value = t('dev.copied')
  } catch (e) {
    log.warn('dev', 'could not hand over the diagnostics', { error: e instanceof Error ? e.message : String(e) })
    status.value = t('error.unknown')
  }
}
</script>

<template>
  <DeveloperView
    :build="config.build"
    :overrides="overrides"
    :effective="effective"
    :entries="entries"
    :status="status"
    :busy="busy || testing"
    @save="save"
    @test="test"
    @check-data="emit('check-data')"
    @reset-places="emit('reset-places')"
    @copy-log="copyLog"
  />
</template>
