import { beforeEach, describe, expect, it } from 'vitest'
import { t } from '@rocks/core/text'
import { makeKit, mountWith } from '~/lib/list/testkit'
import type { Kit } from '~/lib/list/testkit'
import { SEARCH_DEBOUNCE_MS } from './debounce'
import SearchBox from './SearchBox.vue'

let kit: Kit
beforeEach(() => {
  kit = makeKit()
})
const box = (modelValue = '') => mountWith(kit, SearchBox, { props: { modelValue } })
const type = async (w: ReturnType<typeof box>, v: string) => w.get('[data-testid=list-search]').setValue(v)
const clock = () => kit.clock as unknown as { advance(ms: number): void }

describe('SearchBox', () => {
  it('CT-SEARCH-01 has a name and a placeholder from the text file [REQ-04]', () => {
    const i = box().get('[data-testid=list-search]')
    expect(i.attributes('aria-label')).toBe(t('list.search_label'))
    expect(i.attributes('placeholder')).toBe(t('list.search'))
  })

  it('CT-SEARCH-02 the search goes out 300 ms after the last key and not before, and only the last text [REQ-04]', async () => {
    const w = box()
    await type(w, 'ang')
    clock().advance(SEARCH_DEBOUNCE_MS - 1)
    await type(w, 'angel')
    clock().advance(SEARCH_DEBOUNCE_MS - 1)
    expect(w.emitted('search')).toBeUndefined()
    clock().advance(1)
    expect(w.emitted('search')).toEqual([['angel']])
    expect(w.emitted('update:modelValue')).toEqual([['ang'], ['angel']])
  })

  it('CT-SEARCH-03 clearing by the button or by deleting the text returns at once, with no wait [REQ-04]', async () => {
    const w = box('angel')
    await w.get('[data-testid=search-clear]').trigger('click')
    expect(w.emitted('search')).toEqual([['']])
    expect((w.get('[data-testid=list-search]').element as HTMLInputElement).value).toBe('')
    expect(w.find('[data-testid=search-clear]').exists()).toBe(false)
    await type(w, 'x')
    await type(w, '')
    expect(w.emitted('search')).toEqual([[''], ['']])
    clock().advance(1000)
    expect(w.emitted('search')).toHaveLength(2)
  })

  it('CT-SEARCH-04 a value set from outside is shown [REQ-04]', async () => {
    const w = box('a')
    await w.setProps({ modelValue: 'angel' })
    expect((w.get('[data-testid=list-search]').element as HTMLInputElement).value).toBe('angel')
  })
})
