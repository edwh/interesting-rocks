<script setup lang="ts">
// The frame of a full-screen route under Settings (ux.md 1.1: routes are full screens; Back pops one). A back
// arrow, the page heading (focused on arrival so a screen reader starts there) and the scrolling body.
// The Android back button reaches the same place through the router, so the arrow only pops one route.
import { onMounted, ref, useId } from 'vue'
import { t } from '@rocks/core/text'
import Icon from '~/components/ui/Icon.vue'

const props = defineProps<{ title: string; testid: string }>()
const emit = defineEmits<{ back: [] }>()

const heading = ref<HTMLElement | null>(null)
const titleId = `route-title-${useId()}`
onMounted(() => heading.value?.focus({ preventScroll: true }))
</script>

<template>
  <section class="route" :aria-labelledby="titleId" :data-testid="`page-${props.testid}`">
    <header class="route-head">
      <button type="button" class="route-back" data-testid="route-back" :aria-label="t('common.back')" @click="emit('back')">
        <Icon name="back" />
      </button>
      <h1 :id="titleId" ref="heading" class="route-title" tabindex="-1">{{ title }}</h1>
    </header>
    <div class="route-body"><slot /></div>
  </section>
</template>

<style scoped>
.route {
  position: fixed; inset: 0; z-index: 30; display: flex; flex-direction: column;
  background: var(--bg); color: var(--ink);
  padding: var(--safe-top) var(--safe-right) 0 var(--safe-left);
}
.route-head { display: flex; align-items: center; gap: var(--s-3); min-height: var(--target); padding: 0 var(--s-3); flex: none; border-bottom: 1px solid var(--rule); }
.route-back {
  min-width: var(--target); min-height: var(--target); display: inline-flex; align-items: center; justify-content: center;
  border: 0; background: transparent; color: inherit; border-radius: var(--r-ctl);
}
.route-title { flex: 1; margin: 0; font-family: var(--serif); font-size: var(--fs-page-title); line-height: var(--lh-page-title); outline: none; }
.route-body { flex: 1; overflow: auto; padding: var(--s-3) var(--page-pad) calc(var(--s-5) + var(--safe-bottom)); overscroll-behavior: contain; }
</style>
