import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import PrivacyNotice from './PrivacyNotice.vue'

describe('PrivacyNotice', () => {
  it('CT-PRIV-01 draws headings, paragraphs and list items, and leaves the title to the page [REQ-14]', () => {
    const w = mount(PrivacyNotice, { props: { md: '# Notice\n\n## Who\n\nRun by someone.\n\n- one\n- two\n' } })
    expect(w.findAll('h1')).toHaveLength(0)
    expect(w.get('h2').text()).toBe('Who')
    expect(w.get('p').text()).toBe('Run by someone.')
    expect(w.findAll('li').map((li) => li.text())).toEqual(['one', 'two'])
    expect(w.text()).not.toContain('Notice')
  })

  it('CT-PRIV-02 text that looks like markup is shown as text, never as HTML [REQ-14]', () => {
    const w = mount(PrivacyNotice, { props: { md: 'Write to <b>someone</b>.' } })
    expect(w.find('b').exists()).toBe(false)
    expect(w.get('p').text()).toBe('Write to <b>someone</b>.')
  })
})
