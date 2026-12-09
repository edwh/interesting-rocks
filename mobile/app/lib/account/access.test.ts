import { describe, expect, it } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'
import { useAccountAccess } from './access'
import type { AccountAccess } from './access'
import { createFakeAccountAccess, provideAccess } from './fake'

function seen(provide: Record<symbol, AccountAccess>): AccountAccess {
  let got: AccountAccess | null = null
  const C = defineComponent({
    setup() {
      got = useAccountAccess()
      return () => h('div')
    },
  })
  mount(C, { global: { provide } })
  return got as unknown as AccountAccess
}

describe('account access', () => {
  it('AU-ACCOUNT-01 a screen gets what was provided, and asking without a provider says so [REQ-07]', () => {
    const fake = createFakeAccountAccess({ signedIn: true, email: 'p@example.org' })
    const a = seen(provideAccess(fake))
    expect(a).toBe(fake)
    expect(a.signedIn.value).toBe(true)
    expect(a.email.value).toBe('p@example.org')
    expect(() => mount(defineComponent({ setup: () => (useAccountAccess(), () => h('div')) }))).toThrow(/no account access provided/)
  })

  it('AU-ACCOUNT-02 requireSignIn is true at once when signed in, false at once with no server, and otherwise follows the screen [REQ-07]', async () => {
    const inn = createFakeAccountAccess({ signedIn: true })
    expect(await inn.requireSignIn('report')).toBe(true)

    const none = createFakeAccountAccess({ configured: false })
    expect(none.api).toBeNull()
    expect(await none.requireSignIn('report')).toBe(false)

    const out = createFakeAccountAccess({ signInResult: false })
    expect(await out.requireSignIn('reports')).toBe(false)
    expect(out.signedIn.value).toBe(false)
    out.signInResult = true
    expect(await out.requireSignIn('reports')).toBe(true)
    expect(out.signedIn.value).toBe(true)
    expect(out.signInRequests).toEqual(['reports', 'reports'])
  })

  it('AU-ACCOUNT-03 the fake api fails loudly until scripted, and jobs can be registered and removed [REQ-07]', async () => {
    const fake = createFakeAccountAccess()
    await expect(fake.api!.me()).rejects.toThrow(/not scripted/)
    const job = { name: 'x', needsNetwork: false, needsSignIn: false, run: async () => undefined }
    const off = fake.sync.registerJob(job)
    expect(fake.jobs).toEqual([job])
    off()
    expect(fake.jobs).toEqual([])
    fake.sync.trigger('enqueue')
    expect(fake.triggers).toEqual(['enqueue'])
  })
})
