import { describe, expect, it } from 'vitest'
import { TransportError } from '@rocks/core/ports'
import type { HttpPort, HttpRequest, HttpResponse } from '@rocks/core/ports'
import { t } from '@rocks/core/text'
import { GeocodeError, PostcodesGeocoder } from './postcodes'
import { FakeGeocoder } from './fake'

/** Answers each GET from a table keyed by the path after the base, and records every request. */
class ScriptedHttp implements HttpPort {
  readonly calls: HttpRequest[] = []
  failWith: TransportError | null = null
  constructor(private readonly answers: Record<string, { status: number; body: unknown }>) {}
  async request(r: HttpRequest): Promise<HttpResponse> {
    this.calls.push(r)
    if (this.failWith) throw this.failWith
    const path = r.url.replace('https://api.example.test', '')
    const a = this.answers[path]
    if (!a) return { status: 404, headers: {}, text: JSON.stringify({ status: 404, error: 'not found' }) }
    return { status: a.status, headers: {}, text: JSON.stringify(a.body) }
  }
  paths(): string[] {
    return this.calls.map((c) => c.url.replace('https://api.example.test', ''))
  }
}

const BASE = 'https://api.example.test'
const pc = { status: 200, body: { result: { postcode: 'PR3 2NX', latitude: 53.9, longitude: -2.7, admin_district: 'Wyre' } } }
const outcode = {
  status: 200,
  body: { result: { outcode: 'PR3', latitude: 53.85, longitude: -2.75, admin_district: ['Wyre', 'Preston', 'Other'] } },
}
const places = {
  status: 200,
  body: {
    result: [
      { name_1: 'Preston', local_type: 'City', district_borough: 'Preston', county_unitary: null, region: 'North West', latitude: 53.76, longitude: -2.7 },
      { name_1: 'No position', local_type: 'Hamlet', latitude: null, longitude: null },
    ],
  },
}

describe('PostcodesGeocoder', () => {
  it('AU-GEO-01 a full postcode asks /postcodes/ and gives one hit with its district [REQ-04]', async () => {
    const http = new ScriptedHttp({ '/postcodes/PR3%202NX': pc })
    const hits = await new PostcodesGeocoder(http, BASE).lookup('pr3 2nx')
    expect(http.paths()).toEqual(['/postcodes/PR3%202NX'])
    expect(hits).toEqual([{ kind: 'postcode', label: 'PR3 2NX', detail: 'Wyre', lat: 53.9, lon: -2.7 }])
  })

  it('AU-GEO-02 an outward code asks /outcodes/ then /places and names the first two districts [REQ-04]', async () => {
    const http = new ScriptedHttp({ '/outcodes/PR3': outcode, '/places?q=PR3&limit=6': places })
    const hits = await new PostcodesGeocoder(http, BASE).lookup('PR3')
    expect(http.paths()).toEqual(['/outcodes/PR3', '/places?q=PR3&limit=6'])
    expect(hits.map((h) => [h.kind, h.label])).toEqual([['outcode', 'PR3'], ['place', 'Preston']])
    expect(hits[0]?.detail).toBe(t('near.postcode_district', { parts: 'Wyre, Preston' }))
    expect(hits[1]?.detail).toBe('City, Preston, North West')
  })

  it('AU-GEO-03 other text asks only /places, skips results with no position and sends the text encoded [REQ-04]', async () => {
    const http = new ScriptedHttp({ '/places?q=angel%20of%20the%20north&limit=6': places })
    const hits = await new PostcodesGeocoder(http, BASE).lookup('  angel of the north ')
    expect(http.paths()).toEqual(['/places?q=angel%20of%20the%20north&limit=6'])
    expect(hits).toHaveLength(1)
  })

  it('AU-GEO-04 a postcode that is not found falls through to /places, and a 404 is an empty answer, not an error [REQ-04]', async () => {
    const http = new ScriptedHttp({})
    const hits = await new PostcodesGeocoder(http, BASE).lookup('ZZ9 9ZZ')
    expect(http.paths()).toEqual(['/postcodes/ZZ9%209ZZ', '/places?q=ZZ9%209ZZ&limit=6'])
    expect(hits).toEqual([])
  })

  it('AU-GEO-05 the last 20 different questions are kept for the run and the oldest is asked again [REQ-04]', async () => {
    const answers: Record<string, { status: number; body: unknown }> = {}
    for (let i = 0; i < 21; i++) answers[`/places?q=town${i}&limit=6`] = places
    const http = new ScriptedHttp(answers)
    const g = new PostcodesGeocoder(http, BASE)
    for (let i = 0; i < 21; i++) await g.lookup(`town${i}`)
    expect(http.calls).toHaveLength(21)
    await g.lookup('town20')
    await g.lookup('TOWN20 ')
    expect(http.calls).toHaveLength(21)
    await g.lookup('town0')
    expect(http.calls).toHaveLength(22)
  })

  it('AU-GEO-06 no call is made for text shorter than two characters, and a transport failure or a server error rejects and is not kept [REQ-04][REQ-14]', async () => {
    const http = new ScriptedHttp({ '/places?q=york&limit=6': places })
    const g = new PostcodesGeocoder(http, BASE)
    expect(await g.lookup('y')).toEqual([])
    expect(http.calls).toHaveLength(0)
    http.failWith = new TransportError('unreachable', 'offline')
    await expect(g.lookup('york')).rejects.toBeInstanceOf(GeocodeError)
    http.failWith = null
    expect(await g.lookup('york')).toHaveLength(1)
    const bad = new ScriptedHttp({ '/places?q=york&limit=6': { status: 503, body: {} } })
    await expect(new PostcodesGeocoder(bad, BASE).lookup('york')).rejects.toBeInstanceOf(GeocodeError)
  })

  it('AU-GEO-07 only the typed text goes in the request: no body and no extra headers carry the position [REQ-14]', async () => {
    const http = new ScriptedHttp({ '/places?q=york&limit=6': places })
    await new PostcodesGeocoder(http, BASE).lookup('york')
    const r = http.calls[0] as HttpRequest
    expect(r.method).toBe('GET')
    expect(r.body).toBeUndefined()
    expect(Object.keys(r.headers ?? {})).toEqual([])
  })
})

describe('FakeGeocoder', () => {
  it('AU-GEO-08 answers from its table, records what was asked and fails on the switch [REQ-04]', async () => {
    const g = new FakeGeocoder({ lancaster: [{ kind: 'place', label: 'Lancaster', lat: 54.05, lon: -2.8 }] })
    expect((await g.lookup('Lancaster')).map((h) => h.label)).toEqual(['Lancaster'])
    expect(await g.lookup('nowhere')).toEqual([])
    expect(g.asked).toEqual(['Lancaster', 'nowhere'])
    g.setFailing(true)
    await expect(g.lookup('lancaster')).rejects.toBeInstanceOf(GeocodeError)
  })
})
