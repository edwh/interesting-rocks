<script setup lang="ts">
// The list's search box (ux.md S-07): every typed word must match, so what is typed goes out as `search` 300 ms
// after the last key (the clock is injected, so a test moves time itself). Clearing at once is not delayed: the list
// returns to what is in view without waiting. The text lives with the page; this shows it and reports changes.
import { onBeforeUnmount, ref, watch } from 'vue'
import { t } from '@rocks/core/text'
import { useServices } from '~/composables/useServices'
import Icon from '~/components/ui/Icon.vue'
import { SEARCH_DEBOUNCE_MS } from './debounce'

const props = defineProps<{ modelValue: string }>()
const emit = defineEmits<{ search: [text: string]; 'update:modelValue': [text: string] }>()

const { clock } = useServices()
const text = ref(props.modelValue)
let cancel: (() => void) | null = null

watch(
  () => props.modelValue,
  (v) => {
    if (v !== text.value) text.value = v
  },
)

function stop(): void {
  cancel?.()
  cancel = null
}
function typed(e: Event): void {
  text.value = (e.target as HTMLInputElement).value
  emit('update:modelValue', text.value)
  stop()
  if (text.value === '') {
    emit('search', '')
    return
  }
  cancel = clock.after(SEARCH_DEBOUNCE_MS, () => {
    cancel = null
    emit('search', text.value)
  })
}
function clear(): void {
  stop()
  text.value = ''
  emit('update:modelValue', '')
  emit('search', '')
}
onBeforeUnmount(stop)
</script>

<template>
  <div class="search" data-testid="search-box">
    <Icon name="search" :size="20" class="search-icon" />
    <input
      type="search" class="search-input" data-testid="list-search" :value="text" :placeholder="t('list.search')" :aria-label="t('list.search_label')"
      autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" @input="typed"
    />
    <button v-if="text !== ''" type="button" class="search-clear" data-testid="search-clear" :aria-label="t('map.search_chip_clear')" @click="clear">
      <Icon name="close" :size="20" />
    </button>
  </div>
</template>

<style scoped>
.search {
  display: flex; align-items: center; gap: var(--s-3); min-height: var(--target); padding: 0 var(--s-3) 0 var(--s-5);
  border: 1px solid var(--edge); border-radius: var(--r-ctl); background: var(--panel); color: var(--ink);
}
.search:focus-within { outline: var(--focus-ring) solid var(--sand); outline-offset: var(--focus-offset); }
.search-icon { color: var(--muted); flex: none; }
/* Our own Clear button is the one: the browser's second one is not drawn. */
.search-input::-webkit-search-cancel-button, .search-input::-webkit-search-decoration { -webkit-appearance: none; appearance: none; display: none; }
.search-input { flex: 1; min-width: 0; min-height: var(--target); border: 0; background: transparent; color: var(--ink); font: inherit; font-size: var(--fs-input); outline: none; }
.search-clear { flex: none; min-width: var(--target); min-height: var(--target); display: inline-flex; align-items: center; justify-content: center; border: 0; background: transparent; color: var(--ink); }
</style>
