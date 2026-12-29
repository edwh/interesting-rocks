// Signing out of this phone from the sign-in screen or the account screen (ux.md S-14, D-UX-31): one confirmation, nothing on
// the phone is deleted, and "Signed out." once it is done. Returns true when the person signed out. Removals not yet sent go
// first; any that still cannot go are named in the dialog, so the person can choose to stay signed in (decision I-79).
import { t, tn } from '@rocks/core/text'
import type { useAccountStore } from '~/stores/account'
import type { useUiStore } from '~/stores/ui'

export async function askSignOut(
  ui: Pick<ReturnType<typeof useUiStore>, 'confirm' | 'toast'>,
  account: Pick<ReturnType<typeof useAccountStore>, 'signOut' | 'sendRemovals'>,
): Promise<boolean> {
  const left = await account.sendRemovals()
  const unsent = left === 0 ? '' : tn('signin.out_unsent', left)
  const body = unsent === '' ? t('signin.out_body') : `${t('signin.out_body')} ${unsent}`
  const answer = await ui.confirm({ title: t('signin.out_title'), body, confirmLabel: t('signin.out_yes'), cancelLabel: t('signin.out_no') })
  if (answer !== 'confirm') return false
  await account.signOut()
  ui.toast(t('signin.out_done'))
  return true
}
