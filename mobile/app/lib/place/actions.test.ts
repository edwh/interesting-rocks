import { describe, expect, it, vi } from 'vitest'
import { FakeClock } from '@rocks/core/ports'
import type { PlaceSnap } from '@rocks/core/ports'
import { t } from '@rocks/core/text'
import { PlaceActions } from './actions'
import type { ActionDeps, ActionPlace } from './actions'
import { FakeMarksUser } from './fake-marks-user'
import { FakeHaptics, FakeLinks } from './testkit'
import { Marks } from './marks'

const snap: PlaceSnap = { placeId: 'a', name: 'Sheepfold at Rydal', layer: 'sheepfolds', lat5: 5445123, lon5: -299871 }
const place: ActionPlace = { snap, moreUrl: 'https://www.wikidata.org/wiki/Q123' }

interface Toast {
  text: string
  action?: { label: string; run: () => void }
}

function setup(o: { online?: boolean; copyOk?: boolean; signedIn?: boolean; signInResult?: boolean } = {}) {
  const account = {
    signedIn: o.signedIn ?? true,
    asked: [] as string[],
    canWrite: () => account.signedIn,
    requireSignIn: async (reason: 'marks') => {
      account.asked.push(reason)
      if (o.signInResult ?? true) account.signedIn = true
      return account.signedIn
    },
  }
  const clock = new FakeClock({ nowMs: Date.UTC(2026, 11, 9, 12, 0) })
  const user = new FakeMarksUser()
  const marks = new Marks({ user, clock, onFail: () => {}, onChange: () => {} })
  const toasts: Toast[] = []
  const links = new FakeLinks()
  const haptics = new FakeHaptics()
  const copied: string[] = []
  const shown: [string, number][] = []
  const closed: string[] = []
  const deps: ActionDeps = {
    marks,
    toast: (text, action) => toasts.push({ text, action }),
    links,
    haptics,
    copy: async (text) => {
      copied.push(text)
      return o.copyOk ?? true
    },
    online: () => o.online ?? true,
    showOnMap: (id, zoom) => shown.push([id, zoom]),
    closeCard: (id) => closed.push(id),
    account,
  }
  return { deps, actions: new PlaceActions(deps), marks, user, toasts, links, haptics, copied, shown, closed, account }
}

describe('PlaceActions signed out (I-25)', () => {
  it('AU-CARDACT-11 signed out, Mark as visited and Want to visit ask for sign-in first, and the mark is made once the person is back signed in [REQ-09]', async () => {
    const s = setup({ signedIn: false })
    await s.actions.visit(place, s.marks.today())
    expect(s.account.asked).toEqual(['marks'])
    expect(s.marks.visited.get('a')?.on).toBe('2026-12-09')
    expect(s.toasts.map((x) => x.text)).toEqual([t('card.visit.marked')])
    const w = setup({ signedIn: false })
    await w.actions.want(place, true)
    expect(w.account.asked).toEqual(['marks'])
    expect(w.marks.wanted.has('a')).toBe(true)
  })

  it('AU-CARDACT-12 signed out and back without signing in: nothing is written and nothing is said [REQ-09]', async () => {
    const s = setup({ signedIn: false, signInResult: false })
    await s.actions.visit(place, s.marks.today())
    await s.actions.want(place, true)
    await s.actions.visit(place, '')
    expect(s.account.asked).toEqual(['marks', 'marks', 'marks'])
    expect(s.user.log).toEqual([])
    expect(s.toasts).toEqual([])
    expect(s.haptics.buzzes).toEqual([])
  })

  it('AU-CARDACT-13 signed in, nothing is asked [REQ-09]', async () => {
    const s = setup()
    await s.actions.visit(place, s.marks.today())
    expect(s.account.asked).toEqual([])
  })
})

describe('PlaceActions', () => {
  it('AU-CARDACT-01 marking visited writes today, buzzes, and says so [REQ-09]', async () => {
    const s = setup()
    await s.actions.visit(place, s.marks.today())
    expect(s.marks.visited.get('a')?.on).toBe('2026-12-09')
    expect(s.toasts.map((x) => x.text)).toEqual([t('card.visit.marked')])
    expect(s.haptics.buzzes).toEqual(['success'])
  })

  it('AU-CARDACT-02 removing a visit says so with Undo, and Undo brings back the same day [REQ-09]', async () => {
    const s = setup()
    await s.marks.markVisited(snap, '2026-11-02')
    await s.actions.visit(place, '')
    expect(s.marks.visited.has('a')).toBe(false)
    const toast = s.toasts[0]!
    expect(toast.text).toBe(t('card.visit.removed'))
    expect(toast.action?.label).toBe(t('card.visit.undo'))
    toast.action!.run()
    await vi.waitFor(() => expect(s.marks.visited.get('a')?.on).toBe('2026-11-02'))
  })

  it('AU-CARDACT-03 changing the date of a visit changes the day and says it is marked [REQ-09]', async () => {
    const s = setup()
    await s.marks.markVisited(snap, '2026-11-02')
    await s.actions.visit(place, '2026-10-30')
    expect(s.marks.visited.get('a')?.on).toBe('2026-10-30')
    expect(s.toasts.map((x) => x.text)).toEqual([t('card.visit.marked')])
  })

  it('AU-CARDACT-04 want to visit adds and removes with its own words, and a failed write says nothing of success [REQ-09]', async () => {
    const s = setup()
    await s.actions.want(place, true)
    expect(s.marks.wanted.has('a')).toBe(true)
    await s.actions.want(place, false)
    expect(s.marks.wanted.has('a')).toBe(false)
    expect(s.toasts.map((x) => x.text)).toEqual([t('card.want.added'), t('card.want.removed')])
    const bad = setup()
    bad.user.failWith = new Error('disk full')
    await bad.actions.want(place, true)
    expect(bad.toasts).toEqual([])
    bad.user.failWith = new Error('disk full')
    await bad.actions.visit(place, '2026-12-09')
    expect(bad.toasts).toEqual([])
  })

  it('AU-CARDACT-05 Directions goes through the links port with the name and position [REQ-06]', async () => {
    const s = setup()
    await s.actions.directions(place)
    expect(s.links.directions_).toEqual([{ lat: 54.45123, lon: -2.99871, name: 'Sheepfold at Rydal' }])
    expect(s.toasts).toEqual([])
  })

  it('AU-CARDACT-06 with no maps app the coordinates are copied and the person is told [REQ-06]', async () => {
    const s = setup()
    s.links.noMapsApp = true
    await s.actions.directions(place)
    expect(s.copied).toEqual(['54.45123, -2.99871'])
    expect(s.toasts.map((x) => x.text)).toEqual([t('card.dir_none')])
  })

  it('AU-CARDACT-07 More info opens the link when online, and refuses in words when offline [REQ-03]', async () => {
    const on = setup()
    await on.actions.more(place)
    expect(on.links.opened).toEqual(['https://www.wikidata.org/wiki/Q123'])
    const off = setup({ online: false })
    await off.actions.more(place)
    expect(off.links.opened).toEqual([])
    expect(off.toasts.map((x) => x.text)).toEqual([t('card.more_offline')])
    await setup().actions.more({ ...place, moreUrl: null })
  })

  it('AU-CARDACT-08 copying the coordinates says so, and a refused copy says nothing was copied [REQ-03]', async () => {
    const s = setup()
    await s.actions.copyCoordinates('54.45123, -2.99871')
    expect(s.copied).toEqual(['54.45123, -2.99871'])
    expect(s.toasts.map((x) => x.text)).toEqual([t('card.copied')])
    const bad = setup({ copyOk: false })
    await bad.actions.copyCoordinates('1, 2')
    expect(bad.toasts).toEqual([])
  })

  it('AU-CARDACT-10 sharing gives the share sheet the name and the link on the public site; with no share port it says unsupported [REQ-03]', async () => {
    const sent: { title?: string; url?: string }[] = []
    const s = setup()
    const withShare = new PlaceActions({
      ...s.deps,
      share: { share: async (o) => (sent.push(o), 'shared' as const) },
      siteUrl: () => 'https://edwh.github.io/interesting-rocks/',
    })
    expect(await withShare.share(place)).toBe('shared')
    expect(sent).toEqual([{ title: 'Sheepfold at Rydal', url: 'https://edwh.github.io/interesting-rocks/#a' }])
    expect(await s.actions.share(place)).toBe('unsupported')
  })

  it('AU-CARDACT-09 Show on map closes the card and centres at zoom 15 [REQ-03]', () => {
    const s = setup()
    s.actions.showOnMap(place)
    expect(s.closed).toEqual(['a'])
    expect(s.shown).toEqual([['a', 15]])
  })
})
