<script setup lang="ts">
// S-01: the plain screen before the map, and the screen when the places cannot be opened (architecture.md 6.2).
// The failure words say what happened and that nothing is lost; the technical text is behind "Show details".
import { computed, ref } from 'vue'
import { t } from '@rocks/core/text'
import type { Fatal } from '~/lib/boot/boot'
import icon from '~/assets/brand/icon-192.png'

const props = withDefaults(
  defineProps<{
    fatal: Fatal | null
    /** 0 up to 1 while the first start copies the bundled places; null when there is nothing to report. */
    progress: number | null
    /** "Get the places again" is running. */
    working?: boolean
  }>(),
  { working: false },
)
const emit = defineEmits<{ retry: []; reinstall: [] }>()

const showDetails = ref(false)
const pct = computed(() => (props.progress === null ? null : Math.round(Math.min(1, Math.max(0, props.progress)) * 100)))
const status = computed(() => {
  if (props.working) return t('start.failed_reinstalling')
  if (pct.value === null) return t('start.opening')
  return pct.value > 0 ? t('start.preparing_pct', { pct: pct.value }) : t('start.preparing')
})
</script>

<template>
  <main class="start" data-testid="start-screen">
    <img class="start-mark" :src="icon" width="96" height="96" alt="" data-testid="start-mark" />
    <h1 class="start-title">{{ t('start.title') }}</h1>

    <template v-if="fatal">
      <div class="start-fail" role="alert">
        <h2 class="start-fail-title">{{ t('start.failed_title') }}</h2>
        <p>{{ t('start.failed_body') }}</p>
      </div>
      <p v-if="working" class="start-status" aria-live="polite">{{ status }}</p>
      <div class="start-actions">
        <button type="button" class="start-btn start-btn-main" data-testid="start-retry" :disabled="working" @click="emit('retry')">
          {{ t('start.failed_retry') }}
        </button>
        <button type="button" class="start-btn" data-testid="start-reinstall" :disabled="working" @click="emit('reinstall')">
          {{ t('start.failed_reinstall') }}
        </button>
      </div>
      <p class="start-help">{{ t('start.failed_help') }}</p>
      <button type="button" class="start-link" data-testid="start-details-toggle" :aria-expanded="showDetails" @click="showDetails = !showDetails">
        {{ t('error.details') }}
      </button>
      <pre v-if="showDetails" class="start-details" data-testid="start-details">{{ fatal.code }}: {{ fatal.detail }}</pre>
    </template>

    <template v-else>
      <p class="start-status" aria-live="polite">{{ status }}</p>
      <div
        v-if="pct !== null"
        class="start-bar"
        role="progressbar"
        aria-valuemin="0"
        aria-valuemax="100"
        :aria-valuenow="pct"
        :aria-label="status"
      >
        <span class="start-bar-fill" :style="{ width: `${pct}%` }" />
      </div>
    </template>
  </main>
</template>

<style scoped>
.start {
  position: fixed; inset: 0; z-index: 70; display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: var(--s-5); padding: calc(var(--s-8) + var(--safe-top)) var(--s-8) calc(var(--s-8) + var(--safe-bottom));
  background: var(--panel); color: var(--ink); text-align: center;
}
.start-mark { display: block; width: 96px; height: 96px; margin-bottom: calc(var(--s-5) * -1 + var(--s-3)); }
.start-title { margin: 0; font-family: var(--serif); font-size: var(--fs-app-title); line-height: var(--lh-app-title); font-weight: 500; }
.start-status { margin: 0; font-size: var(--fs-progress); line-height: var(--lh-progress); }
.start-bar { width: min(100%, 320px); height: 6px; border-radius: var(--r-pill); background: var(--rule); overflow: hidden; }
.start-bar-fill { display: block; height: 100%; background: var(--sand); transition: width var(--dur-fast) linear; }
.start-fail { max-width: 420px; }
.start-fail-title { margin: 0 0 var(--s-3); font-family: var(--serif); font-size: var(--fs-page-title); line-height: var(--lh-page-title); }
.start-fail p { margin: 0; }
.start-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: var(--s-4); }
.start-btn {
  min-height: var(--target); padding: 0 var(--s-6); border-radius: var(--r-ctl); font: inherit;
  border: 1px solid var(--edge); background: var(--panel); color: var(--ink);
}
.start-btn-main { background: var(--open); border-color: var(--open); color: var(--on-open); }
.start-btn:disabled { opacity: 0.55; }
.start-help { margin: 0; color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small); max-width: 420px; }
.start-link { border: 0; background: transparent; color: var(--sand); text-decoration: underline; min-height: var(--target); font: inherit; }
.start-details {
  max-width: 100%; overflow: auto; margin: 0; padding: var(--s-4); text-align: left; white-space: pre-wrap; word-break: break-word;
  font-family: var(--mono); font-size: var(--fs-caption); border: 1px solid var(--rule); border-radius: var(--r-panel);
}
</style>
