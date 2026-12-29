import { describe, expect, it } from 'vitest'
import { t, tn } from '@rocks/core/text'
import type { DialogAnswer, DialogSpec } from '~/stores/ui'
import { askSignOut } from './signOut'

function fakes(o: { left: number; answer: DialogAnswer }) {
  const steps: string[] = []
  const dialogs: DialogSpec[] = []
  const ui = {
    confirm: async (spec: DialogSpec) => {
      steps.push('dialog')
      dialogs.push(spec)
      return o.answer
    },
    toast: (text: string) => void steps.push(`toast ${text}`),
  }
  const account = {
    sendRemovals: async () => {
      steps.push('send removals')
      return o.left
    },
    signOut: async () => void steps.push('sign out'),
  }
  return { ui, account, steps, dialogs }
}

describe('askSignOut', () => {
  it('AU-SIGNOUT-01 queued removals are sent before the dialog opens; with none left the dialog is the usual one [REQ-07][REQ-14]', async () => {
    const h = fakes({ left: 0, answer: 'confirm' })
    expect(await askSignOut(h.ui as never, h.account as never)).toBe(true)
    expect(h.steps).toEqual(['send removals', 'dialog', 'sign out', `toast ${t('signin.out_done')}`])
    expect(h.dialogs[0]!.body).toBe(t('signin.out_body'))
  })

  it('AU-SIGNOUT-02 removals that could not be sent are named in the dialog, and Stay signed in keeps the person signed in [REQ-07][REQ-14]', async () => {
    const h = fakes({ left: 3, answer: 'cancel' })
    expect(await askSignOut(h.ui as never, h.account as never)).toBe(false)
    expect(h.dialogs[0]!.body).toBe(`${t('signin.out_body')} ${tn('signin.out_unsent', 3)}`)
    expect(h.dialogs[0]!.body).toContain('3 things you removed')
    expect(h.steps).toEqual(['send removals', 'dialog'])
    const one = fakes({ left: 1, answer: 'confirm' })
    expect(await askSignOut(one.ui as never, one.account as never)).toBe(true)
    expect(one.dialogs[0]!.body).toContain(t('signin.out_unsent_one'))
    expect(one.steps).toContain('sign out')
  })
})
