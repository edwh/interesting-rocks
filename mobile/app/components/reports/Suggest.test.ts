import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import type { SuggestionRequest, SuggestionResponse } from '@rocks/core/api'
import { emptySuggestionForm, type SuggestionForm } from '@rocks/core/sync'
import { t } from '@rocks/core/text'
import { serverError } from '~/lib/account/fake'
import { makeStoreEnv, type StoreEnv } from '~/lib/reports/storeKit'
import { useConnectivityStore } from '~/stores/connectivity'
import SuggestForm from './SuggestForm.vue'
import SuggestPage from './SuggestPage.vue'

let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})

type FormProps = InstanceType<typeof SuggestForm>['$props']
function form(over: Partial<FormProps> = {}): VueWrapper {
  let w: VueWrapper | null = null
  const onChange = (f: SuggestionForm): void => void w?.setProps({ form: f })
  w = mount(SuggestForm, {
    props: { form: emptySuggestionForm(), layers: [{ key: 'sheepfolds', name: 'Sheepfolds' }], configured: true, signedIn: true, online: true, onChange, ...over },
    attachTo: document.body,
  })
  wrappers.push(w)
  return w
}

describe('SuggestForm', () => {
  it('CT-SUGGEST-01 requires the name and what it covers, with focus on the first one missing [REQ-11]', async () => {
    const w = form()
    await w.get('form').trigger('submit')
    await flushPromises()
    expect(w.get('[data-testid="suggest-name-required"]').text()).toBe(t('suggest.required'))
    expect(w.get('[data-testid="suggest-covers-required"]').text()).toBe(t('suggest.required'))
    expect(document.activeElement).toBe(w.get('[data-testid="suggest-name"]').element)
    expect(w.emitted('send')).toBeUndefined()
    await w.get('[data-testid="suggest-name"]').setValue('Devon sculpture list')
    await w.get('[data-testid="suggest-covers"]').setValue('Public sculpture in Devon')
    await w.get('form').trigger('submit')
    expect(w.emitted('send')).toHaveLength(1)
  })

  it('CT-SUGGEST-02 counts the 500-character box, has contact off by default and lists the layers between the two choices [REQ-11]', async () => {
    const w = form()
    expect(w.get('[data-testid="suggest-why-left"]').text()).toBe(t('suggest.why_left', { n: 500 }))
    await w.get('[data-testid="suggest-why"]').setValue('a'.repeat(120))
    expect(w.get('[data-testid="suggest-why-left"]').text()).toBe(t('suggest.why_left', { n: 380 }))
    expect((w.get('[data-testid="suggest-contact"]').element as HTMLInputElement).checked).toBe(false)
    expect(w.findAll('[data-testid="suggest-layer"] option').map((o) => o.text())).toEqual([t('suggest.layer_none'), 'Sheepfolds', t('suggest.layer_new')])
    expect(w.findAll('[data-testid="suggest-format"] option').map((o) => o.attributes('value'))).toEqual(['csv', 'geojson', 'api', 'web_page', 'other', 'unknown'])
    expect(w.findAll('[data-testid="suggest-licence"] option').map((o) => o.attributes('value'))).toEqual(['ogl', 'cc0', 'cc_by', 'cc_by_sa', 'odbl', 'public_domain', 'other', 'unknown'])
  })

  it('CT-SUGGEST-03 explains a missing sign-in, connection or server address instead of hiding the button [REQ-11][REQ-07]', async () => {
    const filled = { ...emptySuggestionForm(), name: 'A list', covers: 'Somewhere' }
    const out = form({ signedIn: false, form: filled })
    expect(out.get('[data-testid="suggest-blocker"]').text()).toBe(t('suggest.need_signin'))
    await out.get('form').trigger('submit')
    expect(out.emitted('signin')).toHaveLength(1)
    expect(out.emitted('send')).toBeUndefined()
    const off = form({ online: false, form: filled })
    expect(off.get('[data-testid="suggest-blocker"]').text()).toBe(t('suggest.offline'))
    expect(off.get('[data-testid="suggest-send"]').attributes('disabled')).toBeDefined()
    const none = form({ configured: false, signedIn: false, form: filled })
    expect(none.get('[data-testid="suggest-blocker"]').text()).toBe(t('suggest.noserver'))
    expect(none.find('[data-testid="suggest-send"]').exists()).toBe(true)
  })
})

describe('SuggestPage', () => {
  function scriptServer(env: StoreEnv, answer: () => Promise<SuggestionResponse>): SuggestionRequest[] {
    const got: SuggestionRequest[] = []
    env.access.api!.suggestions.create = async (req) => {
      got.push(req)
      return answer()
    }
    return got
  }
  async function page(env: StoreEnv): Promise<VueWrapper> {
    const w = mount(SuggestPage, { attachTo: document.body, global: env.global })
    wrappers.push(w)
    await flushPromises()
    return w
  }
  async function fill(w: VueWrapper): Promise<void> {
    await w.get('[data-testid="suggest-name"]').setValue('Devon sculpture list')
    await w.get('[data-testid="suggest-covers"]').setValue('Public sculpture in Devon')
    await w.get('[data-testid="suggest-licence"]').setValue('ogl')
  }

  it('AU-SUGGEST-01 the form is kept as a draft when the screen is left and is there again when it opens [REQ-11]', async () => {
    const env = await makeStoreEnv()
    const w = await page(env)
    await fill(w)
    await flushPromises()
    w.unmount()
    wrappers = []
    const again = await page(env)
    await vi.waitFor(() => expect((again.get('[data-testid="suggest-name"]').element as HTMLInputElement).value).toBe('Devon sculpture list'))
    expect((again.get('[data-testid="suggest-licence"]').element as HTMLSelectElement).value).toBe('ogl')
  })

  it('CT-SUGGEST-04 sending signed in posts once with its id, clears the form and thanks the person [REQ-11]', async () => {
    const env = await makeStoreEnv()
    const got = scriptServer(env, async () => ({ id: 'x', status: 'new' }) as unknown as SuggestionResponse)
    const w = await page(env)
    await fill(w)
    await w.get('form').trigger('submit')
    await vi.waitFor(() => expect(w.find('[data-testid="suggest-thanks"]').exists()).toBe(true))
    expect(got).toHaveLength(1)
    expect(got[0]).toMatchObject({ name: 'Devon sculpture list', covers: 'Public sculpture in Devon', licence: 'ogl', contactOk: false })
    expect(got[0]!.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/)
    expect((w.get('[data-testid="suggest-name"]').element as HTMLInputElement).value).toBe('')
  })

  it('CT-SUGGEST-05 a server that cannot be reached keeps it queued and the form as written; a refusal says why [REQ-11][REQ-05]', async () => {
    const env = await makeStoreEnv()
    let fail: unknown = serverError(503, 'unavailable')
    const got = scriptServer(env, async () => {
      if (fail) throw fail
      return { id: 'x' } as unknown as SuggestionResponse
    })
    const w = await page(env)
    await fill(w)
    await w.get('form').trigger('submit')
    await vi.waitFor(() => expect(w.find('[data-testid="suggest-error"]').exists()).toBe(true))
    expect((w.get('[data-testid="suggest-name"]').element as HTMLInputElement).value).toBe('Devon sculpture list')
    fail = null
    await w.get('form').trigger('submit')
    await vi.waitFor(() => expect(w.find('[data-testid="suggest-thanks"]').exists()).toBe(true))
    expect(new Set(got.map((g) => g.id)).size).toBe(1)
  })

  it('CT-SUGGEST-06 signed out, the button asks to sign in through requireSignIn; offline nothing is sent [REQ-11][REQ-07]', async () => {
    const env = await makeStoreEnv({ signedIn: false })
    env.access.signedIn.value = false
    const got = scriptServer(env, async () => ({ id: 'x' }) as unknown as SuggestionResponse)
    const w = await page(env)
    await fill(w)
    await w.get('[data-testid="suggest-signin"]').trigger('click')
    await flushPromises()
    expect(env.access.signInRequests).toEqual(['suggest'])
    expect(env.access.signedIn.value).toBe(true)
    useConnectivityStore().online = false
    await flushPromises()
    expect(w.get('[data-testid="suggest-send"]').attributes('disabled')).toBeDefined()
    expect(got).toEqual([])
  })
})
