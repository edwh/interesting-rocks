<script setup lang="ts">
// The name the person's photos and comments are credited with, in Account (ux.md S-15 account.credit_*, photos.md section 7
// "Public name", comments.md 2.3 and decision I-49: one name for both): shown once there is either agreement; Change opens the
// name field with the credit rule; Done keeps the new name in both agreements that exist on the phone (their versions and
// times stay), so it is used for photos and comments sent from now on. Those already sent keep the name they were sent with.
// AccountPage shows this only while the server has photos or comments on.
import { onMounted, ref, useId } from 'vue'
import { changeCreditName, readCreditName } from '@rocks/core/comments'
import { checkCredit } from '@rocks/core/photos'
import { t } from '@rocks/core/text'
import { useServices } from '~/composables/useServices'
import { useAccountStore } from '~/stores/account'
import AcctButton from './AcctButton.vue'

const { prefs, log } = useServices()
const account = useAccountStore()
/** The syncId of the account signed in now, or null. */
const accountId = (): string | null => account.current()?.account()?.syncId ?? null
const uid = useId()
const name = ref<string | null>(null)
const editing = ref(false)
const typed = ref('')
const tried = ref(false)

// Only the signed-in account's name is shown and changed (review 4, A2): another account's agreement, or one of no account,
// shows no name until this person has chosen one.
onMounted(async () => {
  name.value = await readCreditName(prefs, accountId())
})

function change(): void {
  typed.value = name.value ?? ''
  tried.value = false
  editing.value = true
}
async function done(): Promise<void> {
  tried.value = true
  if (!checkCredit(typed.value).ok || name.value === null) return
  try {
    const r = await changeCreditName(prefs, typed.value, accountId())
    if (!r.ok) return
    name.value = r.credit
    editing.value = false
  } catch (e) {
    log.warn('photos', 'the credit name could not be kept', { error: String(e) })
  }
}
</script>

<template>
  <section v-if="name !== null" class="credit" data-testid="account-credit">
    <template v-if="!editing">
      <div class="row">
        <p class="line">
          <span class="caption">{{ t('account.credit_label') }}</span>
          <span class="value" data-testid="account-credit-name">{{ name }}</span>
        </p>
        <button type="button" class="change" data-testid="account-credit-change" :aria-label="`${t('account.credit_change')}: ${t('account.credit_label')}`" @click="change">{{ t('account.credit_change') }}</button>
      </div>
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
.credit { padding: var(--s-4) 0; border-top: 1px solid var(--rule); }
.row { display: flex; align-items: center; gap: var(--s-4); }
.line { flex: 1; min-width: 0; margin: 0; overflow-wrap: anywhere; }
.caption { display: block; color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small); }
.value { font-weight: 600; }
.change { min-height: var(--target); padding: 0 var(--s-5); border: 1px solid var(--edge); border-radius: var(--r-ctl); background: var(--panel); color: var(--ink); font: inherit; }
.field { display: flex; flex-direction: column; gap: var(--s-1); margin: 0 0 var(--s-3); }
.label { font-weight: 600; }
.field input {
  font: inherit; padding: var(--s-3); border: 1px solid var(--edge); border-radius: var(--r-ctl); background: var(--panel); color: var(--ink);
}
.warn { color: var(--limited-text); font-size: var(--fs-small); }
.btns { display: flex; flex-direction: column; gap: var(--s-2); }
.note { margin: var(--s-2) 0 0; color: var(--muted); font-size: var(--fs-small); line-height: var(--lh-small); }
</style>
