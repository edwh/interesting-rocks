<script setup lang="ts">
// S-28: the Update screen (REQ-26). This version of the app is older than the oldest the server works with, so this is
// the only thing on screen: the app under it is inert, the back button sends the app to the background, and Update opens
// the store's page for the app. It stays, even with no connection, until the app is updated or the server lets this
// version through again. Nothing on the phone is lost: what waits to be sent waits.
import { onMounted, ref } from 'vue'
import { t } from '@rocks/core/text'
import icon from '~/assets/brand/icon-192.png'

const emit = defineEmits<{ update: [] }>()
const button = ref<HTMLButtonElement | null>(null)
onMounted(() => button.value?.focus())
</script>

<template>
  <div class="update" role="alertdialog" aria-modal="true" aria-labelledby="update-title" aria-describedby="update-body" data-testid="update-screen">
    <img class="update-mark" :src="icon" width="96" height="96" alt="" />
    <h1 id="update-title" class="update-title">{{ t('update.title') }}</h1>
    <p id="update-body" class="update-body">{{ t('update.body') }}</p>
    <button ref="button" type="button" class="update-btn" data-testid="update-button" @click="emit('update')">{{ t('update.button') }}</button>
  </div>
</template>

<style scoped>
/* Above everything the app draws, the start screen and the advertisement slot included. */
.update {
  position: fixed; inset: 0; z-index: 1000; display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: var(--s-5); padding: calc(var(--s-8) + var(--safe-top)) var(--s-8) calc(var(--s-8) + var(--safe-bottom));
  background: var(--panel); color: var(--ink); text-align: center;
}
.update-mark { display: block; width: 96px; height: 96px; }
.update-title { margin: 0; font-family: var(--serif); font-size: var(--fs-page-title); line-height: var(--lh-page-title); font-weight: 500; }
.update-body { margin: 0; max-width: 420px; }
.update-btn {
  min-height: var(--target); padding: 0 var(--s-8); border-radius: var(--r-ctl); font: inherit; font-weight: 600;
  border: 1px solid var(--open); background: var(--open); color: var(--on-open);
}
</style>
