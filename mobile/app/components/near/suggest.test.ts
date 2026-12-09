import { describe, expect, it } from 'vitest'
import { moveActive, rowEnabled, suggestRows } from './suggest'
import type { LocalPlace } from './suggest'

const angel: LocalPlace = { id: 'angel', name: 'Angel of the North', sub: 'Art · Gateshead', lat5: 5495000, lon5: -158000, icon: 'star', color: '#e34948', ink: '#fff' }
const hit = { kind: 'postcode' as const, label: 'PR3 2NX', lat: 53.9, lon: -2.7 }

describe('suggestion rows', () => {
  it('AU-SUGGEST-01 My location is always first, even with nothing typed [REQ-04][REQ-06]', () => {
    expect(suggestRows({ text: '', local: [], hits: null, online: true }).map((r) => r.kind)).toEqual(['mine'])
    expect(suggestRows({ text: 'a', local: [], hits: null, online: true }).map((r) => r.kind)).toEqual(['mine'])
  })

  it('AU-SUGGEST-02 the lookup row appears from two characters and is disabled offline [REQ-04][REQ-14]', () => {
    expect(suggestRows({ text: 'pr', local: [], hits: null, online: true }).map((r) => r.kind)).toEqual(['mine', 'lookup'])
    const off = suggestRows({ text: 'pr3 2nx', local: [], hits: null, online: false })[1]
    expect(off).toEqual({ kind: 'lookup', text: 'pr3 2nx', disabled: true })
    expect(rowEnabled(off as never)).toBe(false)
    expect(rowEnabled({ kind: 'mine' })).toBe(true)
  })

  it('AU-SUGGEST-03 places of the map show from three characters, before the lookup row [REQ-04]', () => {
    expect(suggestRows({ text: 'an', local: [angel], hits: null, online: true }).map((r) => r.kind)).toEqual(['mine', 'lookup'])
    expect(suggestRows({ text: 'ang', local: [angel], hits: null, online: true }).map((r) => r.kind)).toEqual(['mine', 'place', 'lookup'])
    expect(suggestRows({ text: 'Àng', local: [angel], hits: null, online: true }).map((r) => r.kind)).toEqual(['mine', 'place', 'lookup'])
  })

  it('AU-SUGGEST-04 once looked up the found towns and postcodes replace the lookup row [REQ-04]', () => {
    const rows = suggestRows({ text: 'pr3 2nx', local: [], hits: [hit], online: true })
    expect(rows.map((r) => r.kind)).toEqual(['mine', 'hit'])
    expect(suggestRows({ text: 'pr3 2nx', local: [], hits: [], online: true }).map((r) => r.kind)).toEqual(['mine'])
  })

  it('AU-SUGGEST-05 Up and Down wrap round the rows and start from the ends [REQ-03]', () => {
    expect(moveActive(-1, 3, 'ArrowDown')).toBe(0)
    expect(moveActive(0, 3, 'ArrowDown')).toBe(1)
    expect(moveActive(2, 3, 'ArrowDown')).toBe(0)
    expect(moveActive(-1, 3, 'ArrowUp')).toBe(2)
    expect(moveActive(0, 3, 'ArrowUp')).toBe(2)
    expect(moveActive(2, 3, 'ArrowUp')).toBe(1)
    expect(moveActive(0, 0, 'ArrowDown')).toBe(-1)
  })
})
