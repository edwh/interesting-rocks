// The agreement for places (new-places.md section 2 step 3 and section 6, ux.md S-26 "The agreement for places"): the photo
// agreement's layer with the place_agree.* words and no name. CT-PLACE-01.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { LAYER } from '@rocks/core/nav'
import { PLACE_AGREEMENT_PREF, PLACE_AGREEMENT_VERSION } from '@rocks/core/proposals'
import { t } from '@rocks/core/text'
import { startAddPlace } from '~/lib/places/addPlace'
import { makeStoreEnv } from '~/lib/reports/storeKit'
import { useUiStore } from '~/stores/ui'
import PhotoAgreeLayer from '~/components/photos/PhotoAgreeLayer.vue'

let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})

async function open(kept?: unknown) {
  const env = await makeStoreEnv({ places: true })
  if (kept !== undefined) await env.services.prefs.set(PLACE_AGREEMENT_PREF, kept)
  const onAnswer = vi.fn()
  const w = mount(PhotoAgreeLayer, { props: { topic: 'places', onAnswer }, global: env.global, attachTo: document.body })
  wrappers.push(w)
  await flushPromises()
  return { env, w, onAnswer }
}

describe('the agreement for places (CT-PLACE-01)', () => {
  it('CT-PLACE-01 it shows the places words, the two links and no name to be credited with [REQ-23]', async () => {
    const { w } = await open()
    expect(w.get('h2').text()).toBe(t('place_agree.title'))
    const text = w.text()
    for (const k of ['check', 'public', 'licence', 'means', 'promise_head', 'promise_own', 'promise_copy', 'promise_rules'] as const) expect(text).toContain(t(`place_agree.${k}`))
    expect(w.get('[data-testid=place-agree-rules]').text()).toBe(t('place_agree.rules_link'))
    expect(w.get('[data-testid=place-agree-licence]').attributes('href')).toBe('https://creativecommons.org/publicdomain/zero/1.0/')
    expect(w.find('input').exists()).toBe(false)
    expect(w.find('[data-testid=photo-agree]').exists()).toBe(false)
    expect(w.find('[data-testid=place-agree-changed]').exists()).toBe(false)
  })

  it('CT-PLACE-01 "I agree" records the version and the time on the phone and answers with them [REQ-23]', async () => {
    const { env, w, onAnswer } = await open()
    await w.get('[data-testid=place-agree-yes]').trigger('click')
    await flushPromises()
    const kept = { version: PLACE_AGREEMENT_VERSION, atMs: env.fakes.clock.now(), account: env.access.accountId() }
    expect(await env.services.prefs.get(PLACE_AGREEMENT_PREF, null)).toEqual(kept)
    expect(onAnswer).toHaveBeenCalledTimes(1)
    expect(onAnswer).toHaveBeenCalledWith(kept)
    expect(w.emitted('close')).toHaveLength(1)
    // nothing of the photo agreement is touched
    expect(await env.services.prefs.get('ir.photos.agreement', null)).toBeNull()
  })

  it('CT-PLACE-01 "Not now" and the back arrow make nothing [REQ-23]', async () => {
    for (const button of ['place-agree-later', 'layer-back']) {
      const { env, w, onAnswer } = await open()
      await w.get(`[data-testid=${button}]`).trigger('click')
      await flushPromises()
      expect(onAnswer).toHaveBeenCalledWith(null)
      expect(w.emitted('close')).toHaveLength(1)
      expect(await env.services.prefs.get(PLACE_AGREEMENT_PREF, null)).toBeNull()
      expect(await env.access.places!.mine()).toEqual([])
    }
  })

  it('CT-PLACE-01 an agreement of an older version is asked again, headed by the words that the rules changed [REQ-23]', async () => {
    const env = await makeStoreEnv({ places: true })
    await env.services.prefs.set(PLACE_AGREEMENT_PREF, { version: PLACE_AGREEMENT_VERSION - 1, atMs: 1, account: env.access.accountId() })
    const ui = useUiStore()
    void startAddPlace({ ui, access: env.access, prefs: env.services.prefs })
    await vi.waitFor(() => expect(ui.layers.at(-1)).toMatchObject({ kind: LAYER.AGREE, props: { topic: 'places' } }))
    const { w } = await open({ version: PLACE_AGREEMENT_VERSION - 1, atMs: 1, account: env.access.accountId() })
    expect(w.get('[data-testid=place-agree-changed]').text()).toBe(t('place_agree.changed'))
  })

  it('CT-PLACE-01 a current agreement is not asked again: pick mode opens at once [REQ-23]', async () => {
    const env = await makeStoreEnv({ places: true })
    await env.services.prefs.set(PLACE_AGREEMENT_PREF, { version: PLACE_AGREEMENT_VERSION, atMs: 5, account: env.access.accountId() })
    const ui = useUiStore()
    expect(await startAddPlace({ ui, access: env.access, prefs: env.services.prefs })).toBe('picking')
    expect(ui.has(LAYER.AGREE)).toBe(false)
    expect(ui.layers.at(-1)).toMatchObject({ kind: LAYER.PICK, props: { mode: 'new' } })
  })
})
