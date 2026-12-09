<script setup lang="ts">
// "Want to visit" (ux.md S-08): a toggle with `aria-pressed`, a gold edge when on.
import { t } from '@rocks/core/text'
import Icon from '~/components/ui/Icon.vue'

defineProps<{ on: boolean }>()
const emit = defineEmits<{ toggle: [on: boolean] }>()
</script>

<template>
  <button type="button" class="want" :class="{ on }" data-testid="card-want" :aria-pressed="on" @click="emit('toggle', !on)">
    <Icon name="star" :size="20" />
    <span>{{ on ? t('card.want.on') : t('card.want.add') }}</span>
  </button>
</template>

<style scoped>
.want {
  min-height: var(--target); width: 100%; display: inline-flex; align-items: center; justify-content: center; gap: var(--s-3);
  padding: 0 var(--s-6); border: 1px solid var(--edge); border-radius: var(--r-ctl); background: var(--panel); color: var(--ink); font: inherit;
}
.want.on { border: 2px solid var(--wanted); }
</style>
