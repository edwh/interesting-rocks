<script setup lang="ts">
// The photo block of the place card (ux.md S-08 "Photos"): the photo, the counter, the arrows that wrap round, the
// placeholder offline and the loading and failed states, and the credit under it. Photos load only when online
// (REQ-13): with no address the block shows the placeholder and the credit still shows from the database.
import { computed, ref, watch } from 'vue'
import { t } from '@rocks/core/text'
import type { CardPhoto } from '~/lib/place/card-model'
import Icon from '~/components/ui/Icon.vue'
import CreditLine from './CreditLine.vue'

const props = withDefaults(defineProps<{ photos: CardPhoto[]; index?: number }>(), { index: 0 })
const emit = defineEmits<{ 'open-viewer': [index: number]; index: [index: number] }>()

const at = ref(clamp(props.index))
watch(() => props.index, (i) => (at.value = clamp(i)))
watch(() => props.photos.length, () => (at.value = clamp(at.value)))

function clamp(i: number): number {
  return Math.min(Math.max(0, i), Math.max(0, props.photos.length - 1))
}

const current = computed(() => props.photos[at.value])
const many = computed(() => props.photos.length > 1)

/** loading until the picture fires load or error; a retry reloads it. Reset when the shown photo changes. */
type Load = 'loading' | 'loaded' | 'failed'
const load = ref<Load>('loading')
const attempt = ref(0)
watch([at, () => current.value?.url], () => {
  load.value = 'loading'
  attempt.value = 0
})

function go(step: number): void {
  const n = props.photos.length
  at.value = (at.value + step + n) % n
  emit('index', at.value)
}
function retry(): void {
  load.value = 'loading'
  attempt.value++
}
const src = computed(() => {
  const u = current.value?.url
  if (!u) return ''
  return attempt.value === 0 ? u : `${u}${u.includes('?') ? '&' : '?'}retry=${attempt.value}`
})
</script>

<template>
  <div v-if="current" class="carousel" data-testid="card-photo-block">
    <div class="frame">
      <template v-if="current.url">
        <button
          type="button"
          class="photo"
          data-testid="card-photo"
          :data-photo-key="current.people?.key"
          :aria-label="t('card.photo_full')"
          @click="emit('open-viewer', at)"
        >
          <img
            :key="`${at}-${attempt}`"
            :src="src"
            :alt="current.alt"
            loading="lazy"
            @load="load = 'loaded'"
            @error="load = 'failed'"
          />
        </button>
        <p v-if="load === 'loading'" class="state" data-testid="card-photo-loading">{{ t('card.photo_loading') }}</p>
        <div v-if="load === 'failed'" class="state failed" role="alert" data-testid="card-photo-failed">
          <span>{{ t('card.photo_failed') }}</span>
          <button type="button" class="retry" @click="retry">{{ t('card.photo_retry') }}</button>
        </div>
      </template>
      <div v-else class="placeholder" data-testid="card-photo-offline">
        <Icon name="info" :size="20" />
        <span>{{ t('card.photo_offline') }}</span>
      </div>
      <template v-if="many">
        <button type="button" class="arrow prev" data-testid="card-photo-prev" :aria-label="t('card.photo_prev')" @click="go(-1)">
          <Icon name="back" />
        </button>
        <button type="button" class="arrow next" data-testid="card-photo-next" :aria-label="t('card.photo_next')" @click="go(1)">
          <Icon name="back" class="flip" />
        </button>
        <p class="count" data-testid="card-photo-count">{{ t('card.photo_count', { i: at + 1, n: photos.length }) }}</p>
      </template>
    </div>
    <CreditLine :credit="current.credit" />
  </div>
</template>

<style scoped>
.carousel { margin: 0 calc(-1 * var(--page-pad)); }
.frame { position: relative; background: var(--bg); aspect-ratio: 3 / 2; max-height: 30dvh; width: 100%; overflow: hidden; }
.photo { display: block; width: 100%; height: 100%; padding: 0; border: 0; background: transparent; }
.photo img { width: 100%; height: 100%; object-fit: cover; display: block; }
.placeholder, .state {
  position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; gap: var(--s-3);
  margin: 0; color: var(--muted); font-size: var(--fs-small); pointer-events: none;
}
.state { background: var(--bg); }
.state.failed { flex-direction: column; pointer-events: auto; }
.retry {
  min-height: var(--target); padding: 0 var(--s-6); border: 1px solid var(--edge); border-radius: var(--r-ctl);
  background: var(--panel); color: var(--ink);
}
.arrow {
  position: absolute; top: 50%; transform: translateY(-50%); min-width: var(--target); min-height: var(--target);
  display: inline-flex; align-items: center; justify-content: center; border: 1px solid var(--edge);
  border-radius: var(--r-pill); background: var(--panel); color: var(--ink);
}
.prev { left: var(--s-3); }
.next { right: var(--s-3); }
.flip { transform: scaleX(-1); }
.count {
  position: absolute; right: var(--s-3); bottom: var(--s-3); margin: 0; padding: 0 var(--s-3); border-radius: var(--r-pill);
  background: var(--panel); color: var(--ink); font-size: var(--fs-caption); line-height: 1.8;
}
.carousel :deep(.credit) { padding: 0 var(--page-pad); }
</style>
