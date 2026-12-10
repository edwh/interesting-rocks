// "Report this photo" (photos.md section 9.2, ux.md S-09; build step 9): the reasons, an optional note, the tick that hides
// the person's photos on this phone, the contact line and the rules; the photo hidden on this phone at once whatever the
// answer; offline, hidden with the offline line and the report sent when the next card opens online. Signed in or not
// (CT-PHOTO-05). Keys and authors are made up.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import type { PhotoFlagRequest, PlacePhotosResponse } from '@rocks/core/api'
import { ServerError } from '@rocks/core/server'
import { t } from '@rocks/core/text'
import { makeContainerApp } from '~/lib/place/containerKit'
import { useConnectivityStore } from '~/stores/connectivity'
import { useSettingsStore } from '~/stores/settings'
import { useUiStore } from '~/stores/ui'
import PlaceCardSheet from '~/components/place/PlaceCardSheet.vue'
import PhotoFlagLayer from './PhotoFlagLayer.vue'
import PhotoFlagForm from './PhotoFlagForm.vue'

const REASONS = ['person', 'offensive', 'unlawful', 'private', 'copy', 'wrong_place', 'other'] as const

let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})
const keep = (w: VueWrapper): VueWrapper => (wrappers.push(w), w)

function server(answer: () => Promise<{ ok: true }> = async () => ({ ok: true })) {
  const flags: [string, PhotoFlagRequest][] = []
  const places: string[] = []
  const photos = {
    flag: async (key: string, body: PhotoFlagRequest) => (flags.push([key, body]), answer()),
    place: async (id: string): Promise<PlacePhotosResponse> => (places.push(id), { photos: [] }),
  }
  return { flags, places, photos }
}

async function openFlag(o: { signedIn?: boolean; online?: boolean; answer?: () => Promise<{ ok: true }> } = {}) {
  const s = server(o.answer)
  const app = await makeContainerApp({ photos: s.photos, signedIn: o.signedIn ?? true })
  if (o.online === false) useConnectivityStore().online = false
  const w = keep(mount(PhotoFlagLayer, { props: { photoKey: 'k1', author: 'auth-a', layerKey: 'k1' }, ...app.mountOptions }))
  await flushPromises()
  return { app, s, w }
}

describe('the report dialog (CT-PHOTO-05)', () => {
  it('CT-PHOTO-05 shows the reasons, the optional note, the hide tick, the rules and the contact line; Send waits for a reason [REQ-22]', async () => {
    const app = await makeContainerApp()
    const w = keep(mount(PhotoFlagForm, { props: { contact: 'photos@rocks.example.org', rulesUrl: 'https://rocks.example.org/rules' }, ...app.mountOptions }))
    expect(w.text()).toContain(t('photo_flag.why'))
    expect(w.findAll('[data-testid=flag-reason] input[type=radio]').map((r) => (r.element as HTMLInputElement).value)).toEqual([...REASONS])
    for (const r of REASONS) expect(w.text()).toContain(t(`photo_flag.${r}`))
    expect(w.text()).toContain(t('photo_flag.note_label'))
    expect(w.get('[data-testid=flag-hide]').text()).toBe(t('photo_flag.hide'))
    expect((w.get('[data-testid=flag-hide] input').element as HTMLInputElement).checked).toBe(false)
    expect(w.get('[data-testid=flag-contact]').text()).toBe(t('photo_flag.contact', { contact: 'photos@rocks.example.org' }))
    expect(w.get('[data-testid=flag-rules]').attributes('href')).toBe('https://rocks.example.org/rules')
    expect(w.get('[data-testid=flag-rules]').text()).toBe(t('photo_agree.rules_link'))
    expect(w.get('[data-testid=flag-send]').text()).toBe(t('photo_flag.send'))
    expect(w.get('[data-testid=flag-send]').attributes('disabled')).toBeDefined()
    await w.get('[data-testid=flag-reason] input[value=private]').setValue(true)
    await w.get('[data-testid=flag-note]').setValue('  A house number can be read.  ')
    await w.get('[data-testid=flag-hide] input').setValue(true)
    await w.get('[data-testid=flag-send]').trigger('click')
    expect(w.emitted('send')).toEqual([[{ reason: 'private', note: 'A house number can be read.', hideAuthor: true }]])
    await w.get('[data-testid=flag-cancel]').trigger('click')
    expect(w.emitted('cancel')).toHaveLength(1)
  })

  it('CT-PHOTO-05 online: E34 gets the reason and the note, the photo is hidden at once, the tick hides the person, and it says thank you [REQ-22]', async () => {
    const { app, s, w } = await openFlag()
    expect(w.text()).toContain(t('photo_flag.title'))
    await w.get('[data-testid=flag-reason] input[value=offensive]').setValue(true)
    await w.get('[data-testid=flag-note]').setValue('Rude words on the sign.')
    await w.get('[data-testid=flag-hide] input').setValue(true)
    await w.get('[data-testid=flag-send]').trigger('click')
    await flushPromises()
    expect(s.flags).toEqual([['k1', { reason: 'offensive', note: 'Rude words on the sign.' }]])
    const settings = useSettingsStore()
    expect(settings.hidden.photos).toEqual(['k1'])
    expect(settings.hidden.authors).toEqual(['auth-a'])
    expect(settings.hidden.flags).toEqual([])
    expect(useUiStore().toasts.map((x) => x.text)).toContain(t('photo_flag.sent'))
    expect(w.emitted('close')).toHaveLength(1)
    expect(await app.services.prefs.get<{ photos: string[] } | null>('ir.photos.hidden.v1', null)).toMatchObject({ photos: ['k1'], authors: ['auth-a'] })
  })

  it('CT-PHOTO-05 signed out it works the same; a photo no longer shown (404) is still hidden here; no note sends none; without the tick the person stays [REQ-22]', async () => {
    const gone = new ServerError({ kind: 'not_found', action: 'permanent', retryable: false, status: 404, code: 'not_found', detail: '404' })
    const { s, w } = await openFlag({ signedIn: false, answer: () => Promise.reject(gone) })
    await w.get('[data-testid=flag-reason] input[value=copy]').setValue(true)
    await w.get('[data-testid=flag-send]').trigger('click')
    await flushPromises()
    expect(s.flags).toEqual([['k1', { reason: 'copy' }]])
    const settings = useSettingsStore()
    expect(settings.hidden.photos).toEqual(['k1'])
    expect(settings.hidden.authors).toEqual([])
    expect(settings.hidden.flags).toEqual([])
    expect(useUiStore().toasts.map((x) => x.text)).toContain(t('photo_flag.sent'))
  })

  it('CT-PHOTO-05 offline: hidden at once with the offline line, nothing sent; the next card opened online sends it, once [REQ-22]', async () => {
    const { app, s, w } = await openFlag({ online: false })
    await w.get('[data-testid=flag-reason] input[value=person]').setValue(true)
    await w.get('[data-testid=flag-note]').setValue('A face.')
    await w.get('[data-testid=flag-send]').trigger('click')
    await flushPromises()
    expect(s.flags).toEqual([])
    const settings = useSettingsStore()
    expect(settings.hidden.photos).toEqual(['k1'])
    expect(settings.hidden.flags).toMatchObject([{ key: 'k1', reason: 'person', note: 'A face.' }])
    expect(useUiStore().toasts.map((x) => x.text)).toContain(t('photo_flag.offline'))
    expect(w.emitted('close')).toHaveLength(1)
    // back online, a card opens: the report goes, and only once
    useConnectivityStore().online = true
    const card = keep(mount(PlaceCardSheet, { props: { placeId: 'wd-q123' }, ...app.mountOptions }))
    await vi.waitFor(() => expect(s.flags).toEqual([['k1', { reason: 'person', note: 'A face.' }]]))
    await vi.waitFor(() => expect(settings.hidden.flags).toEqual([]))
    card.unmount()
    const again = keep(mount(PlaceCardSheet, { props: { placeId: 'wd-q123' }, ...app.mountOptions }))
    await flushPromises()
    void again
    expect(s.flags).toHaveLength(1)
  })

  it('CT-PHOTO-05 online but the report cannot go now (no connection after all, the hourly limit): hidden, thanked, and kept to send later [REQ-22]', async () => {
    const limited = new ServerError({ kind: 'rate_limited', action: 'wait_retry_after', retryable: true, status: 429, code: 'rate_limited', detail: '429' })
    const { w } = await openFlag({ answer: () => Promise.reject(limited) })
    await w.get('[data-testid=flag-reason] input[value=other]').setValue(true)
    await w.get('[data-testid=flag-send]').trigger('click')
    await flushPromises()
    const settings = useSettingsStore()
    expect(settings.hidden.photos).toEqual(['k1'])
    expect(settings.hidden.flags).toMatchObject([{ key: 'k1', reason: 'other' }])
    expect(useUiStore().toasts.map((x) => x.text)).toContain(t('photo_flag.sent'))
  })

  it('CT-PHOTO-05 Cancel and Back report nothing and hide nothing [REQ-22]', async () => {
    const { s, w } = await openFlag()
    await w.get('[data-testid=flag-reason] input[value=other]').setValue(true)
    await w.get('[data-testid=flag-cancel]').trigger('click')
    await flushPromises()
    expect(w.emitted('close')).toHaveLength(1)
    expect(s.flags).toEqual([])
    expect(useSettingsStore().hidden.photos).toEqual([])
  })
})
