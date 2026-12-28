// Share your visit (ux.md S-29): the words made for the visit and then the person's to change, the photo they added and leaving
// it out, what goes to the phone's share sheet with and without it, and the words on the clipboard before it opens, for
// Facebook. Over a small places database, the real marks store and the real outboxes for the person's comment and photos.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import type { PhotoData } from '@rocks/core/ports'
import { t } from '@rocks/core/text'
import type { AccountAccess } from '~/lib/account/access'
import { ACCOUNT_ACCESS_KEY } from '~/lib/account/access'
import { makeContainerApp } from '~/lib/place/containerKit'
import { useUiStore } from '~/stores/ui'
import ShareVisitLayer from './ShareVisitLayer.vue'

const URL_OF = 'https://interesting-rocks.org/place/wd-q123'
let wrappers: VueWrapper[] = []
let copied: string[] = []
beforeEach(() => {
  copied = []
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (s: string) => void copied.push(s) } })
})
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})

const picture = (n: number): PhotoData => new Blob([new Uint8Array([n])], { type: 'image/jpeg' })
async function open(o: { photos?: { id: string; at: number; serverState?: string; gone?: boolean }[]; comments?: { text: string; state?: string; serverState?: string }[]; visitedOn?: string } = {}) {
  const app = await makeContainerApp()
  await app.marks.markVisited({ placeId: 'wd-q123', name: 'Sheepfold at Rydal', layer: 'sheepfolds', lat5: 5445123, lon5: -299871 }, o.visitedOn)
  const provide = app.mountOptions.global.provide as Record<symbol, unknown>
  const access = provide[ACCOUNT_ACCESS_KEY as symbol] as AccountAccess
  const rows = (o.photos ?? []).map((p) => ({ clientId: p.id, createdAt: p.at, serverState: p.serverState ?? null, gone: p.gone === true }))
  const mine: AccountAccess = Object.create(access, {
    photosOn: { value: { value: rows.length > 0 } },
    photos: { value: { mine: async () => rows, picture: async (r: { clientId: string; gone: boolean }) => (r.gone ? null : picture(Number(r.clientId.slice(1)))) } },
    comments: { value: { forPlace: async () => (o.comments ?? []).map((c) => ({ state: 'queued', serverState: null, ...c })) } },
  })
  const w = mount(ShareVisitLayer, { props: { placeId: 'wd-q123' }, attachTo: document.body, global: { ...app.mountOptions.global, provide: { ...provide, [ACCOUNT_ACCESS_KEY as symbol]: mine } } })
  wrappers.push(w)
  await vi.waitFor(() => expect(w.find('[data-testid=share-text]').exists()).toBe(true))
  await flushPromises()
  return { app, w, text: () => (w.get('[data-testid=share-text]').element as HTMLTextAreaElement).value }
}
const go = async (w: VueWrapper): Promise<void> => {
  await w.get('form').trigger('submit')
  await flushPromises()
}

describe('ShareVisitLayer', () => {
  it('CT-SHARE-01 with no photo the page\'s address goes as a link, so the post gets its preview; the words are on the clipboard first; shared, it closes [REQ-09]', async () => {
    const { app, w, text } = await open({ comments: [{ text: 'Refused words.', serverState: 'rejected' }, { text: 'Best at low sun.' }] })
    expect(text()).toContain('Visited today: Sheepfold at Rydal\nRydal, Cumbria. Grid reference NY 35')
    expect(text()).toContain('\n\nBest at low sun.\n\n')
    expect(text()).not.toContain('Refused')
    expect(w.find('[data-testid=share-photos]').exists()).toBe(false)
    expect(w.get('[data-testid=share-facebook]').text()).toBe(t('share.facebook'))
    const all = text()
    await go(w)
    expect(copied).toEqual([all])
    expect(app.fakes.share.calls).toEqual([{ title: 'Visited today: Sheepfold at Rydal', text: all.slice(0, -URL_OF.length).trim(), url: URL_OF }])
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('CT-SHARE-02 the photo added on the visit goes with the words, which keep the address; a tap leaves it out [REQ-09][REQ-22]', async () => {
    const { app, w, text } = await open({ photos: [{ id: 'p7', at: 1_000 }] })
    expect(w.findAll('[data-testid=share-photo]')).toHaveLength(1)
    expect(w.get('[data-testid=share-photo-hint]').text()).toBe(t('share.photo_single'))
    app.fakes.share.result = 'cancelled'
    await go(w)
    const sent = app.fakes.share.calls[0]!
    expect([sent.text, sent.url]).toEqual([text(), undefined])
    expect(new Uint8Array(await sent.picture!.arrayBuffer())).toEqual(new Uint8Array([7]))
    // backed out of the phone's sheet: still here
    expect(w.emitted('close')).toBeUndefined()
    await w.get('[data-testid=share-photo]').trigger('click')
    expect(w.get('[data-testid=share-photo]').attributes('aria-pressed')).toBe('false')
    await go(w)
    expect(app.fakes.share.calls[1]).toMatchObject({ url: URL_OF })
    expect(app.fakes.share.calls[1]!.picture).toBeUndefined()
  })

  it('CT-SHARE-03 of several, those of the latest day in the order taken, the first chosen until another is tapped; not one refused, taken down or no longer on the phone [REQ-22]', async () => {
    const DAY = 86_400_000
    const { app, w } = await open({
      photos: [{ id: 'p5', at: 9 * DAY + 50 }, { id: 'p4', at: 9 * DAY + 40, serverState: 'rejected' }, { id: 'p3', at: 9 * DAY + 30, gone: true }, { id: 'p2', at: 9 * DAY + 20 }, { id: 'p1', at: DAY }],
    })
    const pics = w.findAll('[data-testid=share-photo]')
    expect(pics.map((p) => [p.attributes('aria-label'), p.attributes('aria-pressed')])).toEqual([[t('share.photo', { n: 1 }), 'true'], [t('share.photo', { n: 2 }), 'false']])
    expect(w.get('[data-testid=share-photo-hint]').text()).toBe(t('share.photo_choose'))
    await pics[1]!.trigger('click')
    await go(w)
    expect(new Uint8Array(await app.fakes.share.calls[0]!.picture!.arrayBuffer())).toEqual(new Uint8Array([5]))
  })

  it('CT-SHARE-04 what the person writes is what goes; with the address taken out it is not put back; with nothing left there is nothing to share [REQ-09]', async () => {
    const { app, w } = await open({ visitedOn: '2026-12-05' })
    const box = w.get('[data-testid=share-text]')
    expect((box.element as HTMLTextAreaElement).value).toContain('Visited on 5 December 2026: Sheepfold at Rydal')
    await box.setValue('My own words.')
    app.fakes.share.result = 'cancelled'
    await go(w)
    expect(app.fakes.share.calls[0]).toEqual({ title: 'Visited on 5 December 2026: Sheepfold at Rydal', text: 'My own words.' })
    await box.setValue('   ')
    expect(w.get('[data-testid=share-go]').attributes('disabled')).toBeDefined()
    await go(w)
    expect(app.fakes.share.calls).toHaveLength(1)
  })

  it('CT-SHARE-05 where there is no share sheet the words are copied and it says so; "Your visit is saved" is taken off the button [REQ-09]', async () => {
    const app0 = await makeContainerApp()
    void app0
    const { app, w, text } = await open()
    const ui = useUiStore()
    app.fakes.share.result = 'unsupported'
    await go(w)
    expect(copied.at(-1)).toBe(text())
    expect(ui.toasts.map((x) => x.text)).toEqual([t('share.copied')])
    expect(w.emitted('close')).toBeUndefined()
    ui.toast(t('visit.sent'))
    const again = mount(ShareVisitLayer, { props: { placeId: 'wd-q123' }, ...app.mountOptions })
    wrappers.push(again)
    expect(ui.toasts.map((x) => x.text)).toEqual([t('share.copied')])
  })
})
