<script setup lang="ts">
// The name the person's photos are credited with, in Account (ux.md S-15 account.credit_*, photos.md section 7 "Public
// name"): shown once there is an agreement; Change opens the name field with the credit rule; Done keeps the new name in
// the agreement on the phone (its version and time stay), so it is used for photos sent from now on. Photos already sent
// keep the name they were sent with. AccountPage shows this only while the server has photos on.
import { onMounted, ref, useId } from 'vue'
import { AGREEMENT_PREF, checkCredit, needsAgreement, type PhotoAgreement } from '@rocks/core/photos'
import { t } from '@rocks/core/text'
import { useServices } from '~/composables/useServices'
import AcctButton from './AcctButton.vue'

const { prefs, log } = useServices()
const uid = useId()
const agreement = ref<PhotoAgreement | null>(null)
const editing = ref(false)
const typed = ref('')
const tried = ref(false)

onMounted(async () => {
  const kept = await prefs.get<unknown>(AGREEMENT_PREF, null)
  agreement.value = needsAgreement(kept) ? null : (kept as PhotoAgreement)
})

function change(): void {
  typed.value = agreement.value?.name ?? ''
  tried.value = false
  editing.value = true
}
async function done(): Promise<void> {
  tried.value = true
  const c = checkCredit(typed.value)
  const a = agreement.value
  if (!c.ok || a === null) return
  const next: PhotoAgreement = { ...a, name: c.credit }
  try {
    await prefs.set(AGREEMENT_PREF, next)
    agreement.value = next
    editing.value = false
  } catch (e) {
    log.warn('photos', 'the credit name could not be kept', { error: String(e) })
  }
}
</script>

<template>
  <section v-if="agreement" class="credit" data-testid="account-credit">
    <template v-if="!editing">
      <p class="line" data-testid="account-credit-name">{{ t('account.credit_name', { name: agreement.name }) }}</p>
      <AcctButton testid="account-credit-change" @press="change">{{ t('account.credit_change') }}</AcctButton>
    </template>
    <template v-else>
      <label class="field" :for="`${uid}-name`">
        <span class="label">{{ t('photo_agree.name_label') }}</span>
        <input :id="`${uid}-name`" v-model="typed" type="text" autocomplete="name" maxlength="80" data-testid="account-credit-input" :aria-invalid="tried && !checkCredit(typed).ok" />
        <span v-if="tried && !checkCredit(typed).ok" class="warn" role="alert" data-testid="account-credit-bad">{{ t('photo_agree.name_bad') }}</span>
      </label>
      <div class="btns">
        <AcctButton variant="primary" testid="account-credit-done" @press="done">{{ t('common.done') }}</AcctButton>
        <AcctButton testid="account-credit-cancel" @press="editing = false">{{ t('common.cancel') }}</AcctButton>
      </div>
    </template>
    <p class="note">{{ t('account.credit_hint') }}</p>
  </section>
</template>

<style scoped>
.credit { margin: 0 0 var(--s-5); }
.line { margin: 0 0 var(--s-2); overflow-wrap: anywhere; }
.field { display: flex; flex-direction: column; gap: var(--s-1); margin: 0 0 var(--s-3); }
.label { font-weight: 600; }
.field input {
  font: inherit; padding: var(--s-3); border: 1px solid var(--edge); border-radius: var(--r-ctl); background: var(--panel); color: var(--ink);
}
.warn { color: var(--limited-text); font-size: var(--fs-small); }
.btns { display: flex; flex-direction: column; gap: var(--s-2); }
.note { margin: var(--s-2) 0 0; color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small); }
</style>
