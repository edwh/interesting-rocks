import { describe, expect, it } from 'vitest'
import { photoPosition, positionLine } from './position'

const NOW = 1796731200000
const fix = (over: Partial<{ lat: number; lon: number; accuracyM: number; atMs: number; mock: boolean }> = {}) => ({ lat: 51.5074149, lon: -0.1277051, accuracyM: 7.2, atMs: NOW - 5000, ...over })
const file = { lat: 51.5011, lon: -0.1415, accuracyM: 12 }

describe('where a photo was taken (photos.md section 2 step 5 and section 5)', () => {
  it('CU-PHOTO-02 a camera photo carries the phone\'s fix by the report rule: fresh within 120 s, 100 m or better, not a mock, permission granted; rounded to 5 decimals and whole metres [REQ-22][REQ-14]', () => {
    const at = (f: ReturnType<typeof fix> | null, permission: 'granted' | 'approximate' | 'denied' | 'prompt' = 'granted') =>
      photoPosition({ source: 'camera', send: true, fix: f, permission, nowMs: NOW, file: null })
    expect(at(fix())).toEqual({ lat: 51.50741, lon: -0.12771, accuracyM: 8, from: 'phone' })
    expect(at(fix({ atMs: NOW - 120000 }))).not.toBeNull()
    expect(at(fix({ atMs: NOW - 120001 }))).toBeNull()
    expect(at(fix({ accuracyM: 100 }))).toMatchObject({ accuracyM: 100 })
    expect(at(fix({ accuracyM: 100.4 }))).toBeNull()
    expect(at(fix({ mock: true }))).toBeNull()
    expect(at(fix(), 'approximate')).toBeNull()
    expect(at(fix(), 'denied')).toBeNull()
    expect(at(null)).toBeNull()
    expect(at(fix({ lat: Number.NaN }))).toBeNull()
    // a camera photo never takes a position from the file
    expect(photoPosition({ source: 'camera', send: true, fix: null, permission: 'granted', nowMs: NOW, file })).toBeNull()
  })

  it('CU-PHOTO-02 a chosen photo carries only the position in its own file, never the phone\'s fix; accuracy only when the file gives one within 100 m [REQ-22][REQ-14]', () => {
    const chosen = (f: { lat: number; lon: number; accuracyM?: number } | null) => photoPosition({ source: 'library', send: true, fix: fix(), permission: 'granted', nowMs: NOW, file: f })
    expect(chosen(file)).toEqual({ lat: 51.5011, lon: -0.1415, accuracyM: 12, from: 'file' })
    expect(chosen({ lat: 51.50110049, lon: -0.14150551 })).toEqual({ lat: 51.5011, lon: -0.14151, from: 'file' })
    expect(chosen({ lat: 51.5, lon: -0.1, accuracyM: 3.2 })).toEqual({ lat: 51.5, lon: -0.1, accuracyM: 4, from: 'file' })
    expect(chosen(null)).toBeNull() // every chosen photo on Android: the fix of the phone is not used instead
    expect(chosen({ lat: 51.5, lon: -0.1, accuracyM: 250 })).toBeNull() // worse than 100 m: as the report rule, nothing
    expect(chosen({ lat: 91, lon: -0.1 })).toBeNull()
    expect(chosen({ lat: 51.5, lon: Number.POSITIVE_INFINITY })).toBeNull()
    expect(chosen({ lat: 0, lon: 0 })).toBeNull() // "null island": a file with an empty GPS block
  })

  it('CU-PHOTO-02 the switch sends none, whatever is known; the line under the thumbnail says which [REQ-22][REQ-14]', () => {
    expect(photoPosition({ source: 'camera', send: false, fix: fix(), permission: 'granted', nowMs: NOW, file: null })).toBeNull()
    expect(photoPosition({ source: 'library', send: false, fix: null, permission: 'granted', nowMs: NOW, file })).toBeNull()
    expect(positionLine({ lat: 1, lon: 1, accuracyM: 8, from: 'phone' }, { send: true })).toEqual({ key: 'photo.pos.camera', params: { n: 8 } })
    expect(positionLine({ lat: 1, lon: 1, from: 'file' }, { send: true })).toEqual({ key: 'photo.pos.file', params: {} })
    expect(positionLine(null, { send: true })).toEqual({ key: 'photo.pos.none', params: {} })
    expect(positionLine({ lat: 1, lon: 1, accuracyM: 8, from: 'phone' }, { send: false })).toEqual({ key: 'photo.pos.off', params: {} })
    expect(positionLine(null, { send: false })).toEqual({ key: 'photo.pos.off', params: {} })
  })
})
