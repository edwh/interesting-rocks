<script setup lang="ts">
// S-15 Account (ux.md): who is signed in, the devices, Download my data, Sign out and Delete my account; signed out, a short
// prompt to sign in. Pure: values arrive as props and choices go out as events; AccountPage.vue owns the store.
import { t } from '@rocks/core/text'
import type { DeviceView } from '~/lib/account/side'
import AcctButton from './AcctButton.vue'
import DeviceRow from './DeviceRow.vue'
import EmailSentence from '~/components/ui/EmailSentence.vue'

withDefaults(
  defineProps<{
    configured: boolean
    signedIn: boolean
    email: string | null
    /** null while not read (or when reading failed). This phone first. */
    devices: DeviceView[] | null
    devicesError?: string | null
    downloading?: boolean
    downloadError?: string | null
  }>(),
  { devicesError: null, downloading: false, downloadError: null },
)
const emit = defineEmits<{
  signIn: []
  signOutDevice: [device: DeviceView]
  download: []
  signOut: []
  delete: []
}>()
</script>

<template>
  <div class="account" data-testid="account">
    <template v-if="!signedIn">
      <h2 class="account-title" data-testid="account-out-title">{{ t('account.out_title') }}</h2>
      <p class="account-body">{{ t('account.out_body') }}</p>
      <p v-if="!configured" class="account-note" data-testid="account-noserver">{{ t('signin.err.noserver') }}</p>
      <AcctButton v-else variant="primary" testid="account-signin" @press="emit('signIn')">{{ t('signin.title') }}</AcctButton>
    </template>

    <template v-else>
      <div class="account-panel">
        <p class="account-who" data-testid="account-email"><EmailSentence text-key="account.signed_in_as" :email="email ?? ''" /></p>
        <!-- the credit name of the person's photos, filled only while the server has photos on (photos.md section 7) -->
        <slot name="credit" />
      </div>

      <h2 class="account-head">{{ t('account.devices') }}</h2>
      <p v-if="devicesError" class="account-error" role="alert" data-testid="account-devices-error">{{ devicesError }}</p>
      <ul v-if="devices" class="account-panel account-devices">
        <DeviceRow v-for="d in devices" :key="d.id" :device="d" @sign-out="emit('signOutDevice', d)" />
      </ul>

      <AcctButton testid="account-signout" @press="emit('signOut')">{{ t('signin.out') }}</AcctButton>

      <!-- Your data last and apart from Sign out, which is what people come here for (Edward, 30 December 2026: "Layout here needs love"). -->
      <h2 class="account-head account-data">{{ t('account.data') }}</h2>
      <AcctButton testid="account-download" :disabled="downloading" @press="emit('download')">
        {{ downloading ? t('account.download_busy') : t('account.download') }}
      </AcctButton>
      <p class="account-note">{{ t('account.download_hint') }}</p>
      <p v-if="downloadError" class="account-error" role="alert" data-testid="account-download-error">{{ downloadError }}</p>
      <AcctButton class="account-delete" variant="danger-quiet" testid="account-delete" @press="emit('delete')">{{ t('account.delete') }}</AcctButton>
      <p class="account-note">{{ t('account.delete_hint') }}</p>
    </template>
  </div>
</template>

<style scoped>
.account { font-size: var(--fs-body); line-height: var(--lh-body); }
.account-title { margin: 0 0 var(--s-4); font-family: var(--serif); font-size: var(--fs-place-name); line-height: var(--lh-place-name); }
.account-body { margin: 0 0 var(--s-5); }
.account-panel { margin: 0; padding: 0 var(--s-5); border: 1px solid var(--rule); border-radius: var(--r-panel); background: var(--panel); }
/* The address in it breaks only after the @ or before a dot (EmailSentence). */
.account-who { margin: 0; padding: var(--s-5) 0; }
.account-head {
  margin: var(--s-8) 0 var(--s-3); color: var(--muted); font-family: var(--sans); font-size: var(--fs-label); line-height: var(--lh-label);
  font-weight: 500; letter-spacing: var(--ls-label); text-transform: uppercase;
}
.account-devices { margin: 0 0 var(--s-5); list-style: none; }
.account-data { margin-top: var(--s-9); }
.account .account-delete { margin-top: var(--s-7); }
.account-note { margin: var(--s-2) 0 0; color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small); }
.account-error { margin: var(--s-3) 0 0; padding: var(--s-3) var(--s-5); border-left: 3px solid var(--danger); color: var(--danger); font-weight: 600; }
</style>
