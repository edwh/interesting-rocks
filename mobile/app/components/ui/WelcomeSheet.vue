<script setup lang="ts">
// S-01 Welcome: said once, on the first start, over the working map. It asks for no permission, no account and no
// connection (ux.md D-UX-14). Seeing it, by any way of closing it, is remembered and it does not come back.
import { onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'
import { t } from '@rocks/core/text'
import { ROUTE } from '~/lib/routes'
import { useSettingsStore } from '~/stores/settings'
import BottomSheet from './BottomSheet.vue'
import Icon from './Icon.vue'

const emit = defineEmits<{ close: [] }>()
const settings = useSettingsStore()
const router = useRouter()

function done(): void {
  settings.change({ key: 'welcomeSeen', value: true })
  emit('close')
}
// Back takes the sheet off the layer stack without its own close: that is seeing it too, or the sheet would come back on
// the next start and the offer of nearby alerts, which waits for it to be seen (I-27), would never come.
onBeforeUnmount(() => {
  if (!settings.welcomeSeen) settings.change({ key: 'welcomeSeen', value: true })
})
async function privacy(): Promise<void> {
  done()
  await router.push(ROUTE.SETTINGS_PRIVACY)
}

const points = [
  { icon: 'locate', key: 'welcome.offline' },
  { icon: 'compass', key: 'welcome.position' },
  { icon: 'check', key: 'welcome.account' },
] as const
</script>

<template>
  <BottomSheet :title="t('welcome.title')" testid="welcome" @close="done">
    <p class="welcome-lede">{{ t('welcome.lede') }}</p>
    <ul class="welcome-points">
      <li v-for="p in points" :key="p.key">
        <Icon :name="p.icon" :size="22" />
        <span>{{ t(p.key) }}</span>
      </li>
    </ul>
    <template #footer>
      <button type="button" class="welcome-go" data-testid="welcome-go" @click="done">{{ t('welcome.go') }}</button>
      <button type="button" class="welcome-privacy" data-testid="welcome-privacy" @click="privacy">{{ t('welcome.privacy') }}</button>
    </template>
  </BottomSheet>
</template>

<style scoped>
.welcome-lede { margin: 0 0 var(--s-5); font-family: var(--serif); font-size: var(--fs-progress); line-height: var(--lh-progress); }
.welcome-points { margin: 0; padding: 0; list-style: none; display: grid; gap: var(--s-4); }
.welcome-points li { display: flex; gap: var(--s-4); align-items: flex-start; color: var(--ink); }
.welcome-go {
  display: block; width: 100%; min-height: var(--target); border: 0; border-radius: var(--r-ctl);
  background: var(--open); color: var(--on-open); font-weight: 600;
}
.welcome-privacy {
  display: block; width: 100%; margin-top: var(--s-3); min-height: var(--target); border: 0; background: transparent;
  color: var(--sand); text-decoration: underline;
}
</style>
