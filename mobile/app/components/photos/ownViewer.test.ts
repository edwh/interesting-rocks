// One's own photo in the viewer (photos.md section 7, ux.md S-08: "a tap opens one in the viewer (S-09) with its state, its
// explanation and Remove"; build step 9). CT-PHOTO-03 continued.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { LAYER } from '@rocks/core/nav'
import type { NewMyPhotoRow } from '@rocks/core/ports'
import { t } from '@rocks/core/text'
import CardMyReports from '~/components/reports/CardMyReports.vue'
import PhotoViewer from '~/components/place/PhotoViewer.vue'
import { makeStoreEnv, type StoreEnv } from '~/lib/reports/storeKit'
import { useUiStore } from '~/stores/ui'

const PLACE = 'wd-q123'
const ACCOUNT = 'acct-a@example.com'
const ID = '01a2554f-7380-7a1b-9c2d-3e4f5a6b7c90'

let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})
const keep = (w: VueWrapper): VueWrapper => (wrappers.push(w), w)

async function row(env: StoreEnv, extra: Partial<NewMyPhotoRow> = {}): Promise<void> {
  await env.user.insertMyPhoto({
    clientId: ID,
    account: ACCOUNT,
    reportClientId: null,
    placeId: PLACE,
    placeSnapshot: '{}',
    file: `${ID}.jpg`,
    record: JSON.stringify({ credit: 'Jo Bloggs' }),
    sha256: 'x',
    state: 'sent',
    serverKey: 'k1',
    serverState: 'accepted',
    createdAt: env.fakes.clock.now(),
    ...extra,
  })
  await env.fakes.photoFiles.write(`${ID}.jpg`, new Blob([new Uint8Array([0xff, 0xd8, 0xff])]))
}

describe('one\'s own photo in the viewer (CT-PHOTO-03)', () => {
  it('CT-PHOTO-03 a tap on one\'s own photo on the card opens it in the viewer [REQ-22]', async () => {
    const env = await makeStoreEnv({ photos: true })
    await row(env)
    const w = keep(mount(CardMyReports, { props: { placeId: PLACE }, global: env.global }))
    await vi.waitFor(() => expect(w.find('[data-testid=own-photo-open]').exists()).toBe(true))
    await w.get('[data-testid=own-photo-open]').trigger('click')
    expect(useUiStore().layers.at(-1)).toMatchObject({ kind: LAYER.VIEWER, key: `own-${ID}`, props: { ownId: ID } })
  })

  it('CT-PHOTO-03 the viewer shows its state, the line that explains it and Remove, with no credit and no Report; removed, it closes [REQ-22]', async () => {
    const env = await makeStoreEnv({ photos: true })
    await row(env)
    const w = keep(mount(PhotoViewer, { props: { ownId: ID }, global: env.global, attachTo: document.body }))
    await vi.waitFor(() => expect(w.find('[data-testid=viewer-own]').exists()).toBe(true))
    expect(w.get('[data-testid=viewer-own-state]').text()).toBe(t('photo.state.accepted'))
    expect(w.get('[data-testid=viewer-own-explain]').text()).toBe(t('photo.explain.accepted', { name: 'Jo Bloggs' }))
    expect(w.find('[data-testid=viewer-report]').exists()).toBe(false)
    expect(w.find('[data-testid=card-credit]').exists()).toBe(false)
    await vi.waitFor(() => expect(w.get('[data-testid=viewer-photo]').attributes('src')).toMatch(/^blob:/))
    await w.get('[data-testid=viewer-own-remove]').trigger('click')
    const ui = useUiStore()
    await vi.waitFor(() => expect(ui.dialog).toMatchObject({ title: t('photo.remove_title') }))
    ui.answerDialog('confirm')
    await vi.waitFor(() => expect(w.emitted('close')).toHaveLength(1))
    expect((await env.user.getMyPhoto(ID))!.state).toBe('removing')
  })

  it('CT-PHOTO-03 an accepted photo sent from another phone is credited with the name the server holds for it, not this phone\'s agreement name [REQ-22][REQ-13]', async () => {
    const env = await makeStoreEnv({ photos: true })
    await env.services.prefs.set('ir.photos.agreement', { version: 1, atMs: 1, name: 'Name On This Phone' })
    await row(env, { file: null, record: null, credit: 'Jo B. on the tablet' })
    const w = keep(mount(CardMyReports, { props: { placeId: PLACE }, global: env.global }))
    await vi.waitFor(() => expect(w.find('[data-testid=own-photo-explain]').exists()).toBe(true))
    expect(w.get('[data-testid=own-photo-explain]').text()).toBe(t('photo.explain.accepted', { name: 'Jo B. on the tablet' }))
  })

  it('CT-PHOTO-03 with photos off, or a photo that is not the signed-in person\'s, the viewer closes at once and shows nothing [REQ-22]', async () => {
    const off = await makeStoreEnv()
    await row(off)
    const w = keep(mount(PhotoViewer, { props: { ownId: ID }, global: off.global }))
    await flushPromises()
    expect(w.emitted('close')).toHaveLength(1)
    expect(w.find('[data-testid=viewer-own]').exists()).toBe(false)

    const other = await makeStoreEnv({ photos: true })
    await row(other, { account: 'acct-someone-else' })
    const w2 = keep(mount(PhotoViewer, { props: { ownId: ID }, global: other.global }))
    await vi.waitFor(() => expect(w2.emitted('close')).toHaveLength(1))
  })
})
