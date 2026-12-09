import { afterEach, describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { t } from '@rocks/core/text'
import { makeContainerApp } from '~/lib/place/containerKit'
import { sampleCard } from '~/lib/place/testkit'
import PhotoViewer from './PhotoViewer.vue'

let wrappers: VueWrapper[] = []
afterEach(() => {
  for (const w of wrappers) w.unmount()
  wrappers = []
})

describe('PhotoViewer', () => {
  it('CT-VIEWERLAYER-01 it opens at the photo that was tapped and shows its credit with links [REQ-03][REQ-13]', async () => {
    const app = await makeContainerApp()
    const w = mount(PhotoViewer, { props: { placeId: 'wd-q123', index: 1 }, ...app.mountOptions })
    wrappers.push(w)
    await flushPromises()
    expect(w.get('h2').text()).toBe(t('viewer.count', { i: 2, n: 2 }))
    expect(w.get('[data-testid=viewer-photo]').attributes('src')).toBe('https://example.test/p2.jpg')
    expect(w.findAll('[data-testid=card-credit] a')).toHaveLength(3)
  })

  it('CT-VIEWERLAYER-02 a place with no photos has nothing to show, so the layer closes itself [REQ-03]', async () => {
    const app = await makeContainerApp({ withPlace: false })
    app.db.add(sampleCard())
    const w = mount(PhotoViewer, { props: { layerKey: 'wd-q123' }, ...app.mountOptions })
    wrappers.push(w)
    await flushPromises()
    expect(w.emitted('close')).toHaveLength(1)
    expect(w.find('[data-testid=layer-viewer]').exists()).toBe(false)
  })

  it('CT-VIEWERLAYER-03 the close button closes the layer [REQ-03]', async () => {
    const app = await makeContainerApp()
    const w = mount(PhotoViewer, { props: { placeId: 'wd-q123' }, ...app.mountOptions })
    wrappers.push(w)
    await flushPromises()
    await w.get('[data-testid=viewer-close]').trigger('click')
    expect(w.emitted('close')).toHaveLength(1)
  })
})
