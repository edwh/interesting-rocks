<script setup lang="ts">
// The in-app log (architecture.md section 10) as the developer corner shows it: newest first, one line each, the
// way it would be shared (already redacted).
import { computed } from 'vue'
import type { LogEntry } from '@rocks/core/ports'
import { logLine } from './devCorner'

const props = withDefaults(defineProps<{ entries: readonly LogEntry[]; max?: number }>(), { max: 300 })
const lines = computed(() =>
  props.entries
    .slice(-props.max)
    .reverse()
    .map((e, i) => ({ id: `${e.t}-${i}`, level: e.level, text: logLine(e) })),
)
</script>

<template>
  <ol class="log" data-testid="dev-log">
    <li v-for="l in lines" :key="l.id" :class="`log-${l.level}`">{{ l.text }}</li>
  </ol>
</template>

<style scoped>
.log {
  list-style: none; margin: 0; padding: var(--s-2); max-height: 50vh; overflow: auto; border: 1px solid var(--rule);
  border-radius: var(--r-ctl); font-family: var(--mono); font-size: var(--fs-mono); line-height: var(--lh-mono);
}
.log li { padding: var(--s-1) 0; overflow-wrap: anywhere; border-bottom: 1px solid var(--rule); }
.log-error { color: var(--danger); }
.log-warn { font-weight: 500; }
</style>
