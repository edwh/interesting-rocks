import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import StartScreen from './StartScreen.vue'

const fatal = { code: 'open_failed' as const, detail: 'count check failed (119500 of 119573)' }

describe('StartScreen', () => {
  it('CT-START-01 while starting it shows the name, the opening line and no progress bar [REQ-03]', () => {
    const w = mount(StartScreen, { props: { fatal: null, progress: null } })
    expect(w.get('h1').text()).toBe('Interesting Rocks')
    expect(w.text()).toContain('Opening the map…')
    expect(w.find('[role=progressbar]').exists()).toBe(false)
  })

  it('CT-START-02a the start screen carries the app icon, as a picture with no words of its own (the name is the heading beside it)', () => {
    const w = mount(StartScreen, { props: { fatal: null, progress: null } })
    const mark = w.get('[data-testid=start-mark]')
    expect(mark.element.tagName).toBe('IMG')
    expect(mark.attributes('alt')).toBe('')
    expect(mark.attributes('src')).toMatch(/icon-192/)
  })

  it('CT-START-02 the first start shows the preparing words with the percentage and a progressbar with its values [REQ-03]', () => {
    const w = mount(StartScreen, { props: { fatal: null, progress: 0.42 } })
    expect(w.text()).toContain('Getting the places ready… 42%')
    const bar = w.get('[role=progressbar]')
    expect(bar.attributes('aria-valuenow')).toBe('42')
    expect(bar.attributes('aria-valuemin')).toBe('0')
    expect(bar.attributes('aria-valuemax')).toBe('100')
    expect(w.find('[aria-live=polite]').exists()).toBe(true)
  })

  it('CT-START-03 progress outside 0 to 1 is held to the bar and zero shows the words without a percentage [REQ-03]', () => {
    expect(mount(StartScreen, { props: { fatal: null, progress: 7 } }).get('[role=progressbar]').attributes('aria-valuenow')).toBe('100')
    expect(mount(StartScreen, { props: { fatal: null, progress: 0 } }).text()).toContain('Getting the places ready…')
  })

  it('CT-START-04 a failure says what happened and that nothing is lost, with both ways forward and the help line [REQ-05]', () => {
    const w = mount(StartScreen, { props: { fatal, progress: null } })
    expect(w.get('[role=alert]').text()).toContain('The places could not be opened')
    expect(w.text()).toContain('Nothing has been lost.')
    expect(w.text()).toContain('If this keeps happening, close the app and open it again.')
    expect(w.get('[data-testid=start-retry]').text()).toBe('Try again')
    expect(w.get('[data-testid=start-reinstall]').text()).toBe('Get the places again')
  })

  it('CT-START-05 the buttons raise retry and reinstall, and the technical text is behind Show details only [REQ-05]', async () => {
    const w = mount(StartScreen, { props: { fatal, progress: null } })
    expect(w.text()).not.toContain('count check failed')
    await w.get('[data-testid=start-retry]').trigger('click')
    await w.get('[data-testid=start-reinstall]').trigger('click')
    expect(w.emitted('retry')).toHaveLength(1)
    expect(w.emitted('reinstall')).toHaveLength(1)
    await w.get('[data-testid=start-details-toggle]').trigger('click')
    expect(w.get('[data-testid=start-details]').text()).toContain('open_failed')
    expect(w.get('[data-testid=start-details]').text()).toContain('count check failed')
  })

  it('CT-START-06 while the places are being put back the buttons are off and the words say so [REQ-05]', () => {
    const w = mount(StartScreen, { props: { fatal, progress: 0.3, working: true } })
    expect(w.text()).toContain('Putting the places back…')
    expect(w.get('[data-testid=start-retry]').attributes('disabled')).toBeDefined()
    expect(w.get('[data-testid=start-reinstall]').attributes('disabled')).toBeDefined()
  })
})
