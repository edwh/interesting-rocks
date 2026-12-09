import { describe, expect, it } from 'vitest'
import { MENU_MARK, markMenuUnder, takeMenuMark } from './menuReturn'
import type { HistoryLike } from './menuReturn'

class FakeHistory implements HistoryLike {
  state: unknown
  constructor(state: unknown) {
    this.state = state
  }
  replaceState(data: unknown): void {
    this.state = data
  }
}

describe('back to the Menu', () => {
  it('AU-MENURET-01 a marked map entry opens the Menu once on the way back, and keeps the router\'s own state [REQ-03]', () => {
    const h = new FakeHistory({ position: 0, current: '/', back: null, forward: null })
    expect(takeMenuMark(h)).toBe(false)
    markMenuUnder(h)
    expect(h.state).toMatchObject({ position: 0, current: '/', [MENU_MARK]: true })
    expect(takeMenuMark(h)).toBe(true)
    expect(takeMenuMark(h)).toBe(false)
    expect(h.state).toMatchObject({ position: 0, current: '/', [MENU_MARK]: false })
  })

  it('AU-MENURET-02 an entry with no state, or another kind of state, is never taken as marked [REQ-03]', () => {
    for (const s of [null, undefined, 'x', 3, { [MENU_MARK]: 'yes' }]) expect(takeMenuMark(new FakeHistory(s)), String(s)).toBe(false)
    const h = new FakeHistory(null)
    markMenuUnder(h)
    expect(takeMenuMark(h)).toBe(true)
  })
})
