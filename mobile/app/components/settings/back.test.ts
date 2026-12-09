import { describe, expect, it } from 'vitest'
import { ROUTE } from '~/lib/routes'
import { PARENT, goBack } from './back'

function router() {
  const calls: string[] = []
  return {
    calls,
    back: () => {
      calls.push('back')
    },
    replace: async (to: unknown) => {
      calls.push(`replace ${String(to)}`)
    },
  }
}

describe('goBack', () => {
  it('AU-BACK-01 the arrow pops one route when there is one below; reached directly it goes to the parent [REQ-03]', () => {
    const r = router()
    goBack(r as never, ROUTE.SETTINGS_CREDITS, '/settings/about')
    goBack(r as never, ROUTE.SETTINGS_CREDITS, null)
    goBack(r as never, ROUTE.SETTINGS, undefined)
    expect(r.calls).toEqual(['back', `replace ${ROUTE.SETTINGS_ABOUT}`, `replace ${ROUTE.MAP}`])
    // Every settings route has a parent.
    for (const route of [ROUTE.SETTINGS, ROUTE.SETTINGS_DATA, ROUTE.SETTINGS_ABOUT, ROUTE.SETTINGS_CREDITS, ROUTE.SETTINGS_LICENCES, ROUTE.SETTINGS_PRIVACY, ROUTE.SETTINGS_SUGGEST, ROUTE.SETTINGS_DEVELOPER]) {
      expect(PARENT[route]).toBeDefined()
    }
  })
})
