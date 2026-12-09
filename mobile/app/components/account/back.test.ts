import { describe, expect, it } from 'vitest'
import { ROUTE } from '~/lib/routes'
import { goBack } from './back'

function router() {
  const calls: string[] = []
  return { calls, back: () => void calls.push('back'), replace: async (to: unknown) => void calls.push(`replace ${String(to)}`) }
}

describe('leaving an account route', () => {
  it('AU-ACCOUNT-70 pops one route when there is one below, else goes to the parent: sign-in and account to the map, delete to the account [REQ-07]', () => {
    const r = router()
    goBack(r as never, ROUTE.ACCOUNT_DELETE, '/account')
    expect(r.calls).toEqual(['back'])
    for (const [from, to] of [
      [ROUTE.SIGNIN, ROUTE.MAP],
      [ROUTE.ACCOUNT, ROUTE.MAP],
      [ROUTE.ACCOUNT_DELETE, ROUTE.ACCOUNT],
      ['/elsewhere', ROUTE.MAP],
    ] as const) {
      const x = router()
      goBack(x as never, from, null)
      expect(x.calls).toEqual([`replace ${to}`])
    }
  })
})
