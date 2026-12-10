// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { startHost } from './host'
import type { RunningHost } from './host'
import { OLD_SCHEMA_MIN_APP, SCENARIOS, baseOf, etagOf, flipByte, manifestFor } from './scenarios'

const MANIFEST = { dataVersion: '2026-11-30.0.aaaa', minAppVersion: '0.1.0', db: { file: 'places.db.gz', gzipSha256: 'abcdef0123' }, points: { file: 'places.pts.gz' } }
const DB_GZ = gzipSync(Buffer.alloc(40_000, 7))

let dir: string
let host: RunningHost
let upstream: Server
let upstreamCalls: string[]
let upstreamPort: number

function put(path: string, content: string | Buffer): void {
  mkdirSync(join(dir, path, '..'), { recursive: true })
  writeFileSync(join(dir, path), content)
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ir-host-'))
  put('site/index.html', '<html>index</html>')
  put('site/_nuxt/app.js', 'console.log(1)')
  put('site/basemap/overview.pmtiles', Buffer.from('0123456789'))
  for (const v of ['v1', 'v2']) {
    put(`data/${v}/manifest.json`, JSON.stringify({ ...MANIFEST, dataVersion: v }))
    put(`data/${v}/places.db.gz`, DB_GZ)
    put(`data/${v}/places.pts.gz`, gzipSync(Buffer.from('points')))
  }
  upstreamCalls = []
  upstream = createServer((req, res) => {
    upstreamCalls.push(`${req.method} ${req.url}`)
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end('{"ok":true}')
  })
  await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r))
  upstreamPort = (upstream.address() as { port: number }).port
  host = await startHost({ port: 0, siteRoot: join(dir, 'site'), dataRoot: join(dir, 'data'), serverPort: upstreamPort, slowRate: 100_000 })
})
afterEach(async () => {
  await host.close()
  await new Promise<void>((r) => upstream.close(() => r()))
  rmSync(dir, { recursive: true, force: true })
})

const url = (p: string) => `http://127.0.0.1:${host.port}${p}`
const control = (name: string, body: unknown) =>
  fetch(url(`/__control__/${name}`), { method: 'POST', body: JSON.stringify(body) })

describe('scenario rules', () => {
  it('ST-HOST-01 every scenario names the folder it starts from, and a flipped byte keeps the length and changes the content [REQ-15]', () => {
    // `places` is the folder a test of adding a place builds at run time (v1 and the places the server exported).
    expect(SCENARIOS.map((s) => baseOf(s))).toEqual(['v1', 'v2', 'v2', 'v2', 'v2', 'v2', 'v2', 'v2', 'v1', 'places'])
    const b = Buffer.from('hello world')
    const f = flipByte(b)
    expect(f).toHaveLength(b.length)
    expect(f.equals(b)).toBe(false)
    expect(flipByte(Buffer.alloc(0))).toHaveLength(0)
  })

  it('ST-HOST-02 corrupt-sha changes the manifest hash and old-schema raises minAppVersion; other scenarios leave the manifest alone [REQ-15]', () => {
    const text = JSON.stringify(MANIFEST)
    expect(JSON.parse(manifestFor('corrupt-sha', text)).db.gzipSha256).not.toBe(MANIFEST.db.gzipSha256)
    expect(JSON.parse(manifestFor('old-schema', text)).minAppVersion).toBe(OLD_SCHEMA_MIN_APP)
    expect(manifestFor('v2', text)).toBe(text)
    expect(manifestFor('old-schema', 'not json')).toBe('not json')
  })
})

describe('static host', () => {
  it('ST-HOST-03 it serves the site with the right type and falls back to index.html for any other path [REQ-15]', async () => {
    const js = await fetch(url('/_nuxt/app.js'))
    expect(js.headers.get('content-type')).toContain('javascript')
    expect(await js.text()).toBe('console.log(1)')
    expect(await (await fetch(url('/settings/about'))).text()).toBe('<html>index</html>')
  })

  it('ST-HOST-04 a path that climbs out of the site folder is not served [REQ-15]', async () => {
    const r = await fetch(url('/..%2F..%2Fdata/v1/manifest.json'))
    expect(await r.text()).toBe('<html>index</html>')
  })

  it('ST-HOST-05 byte ranges are answered with 206 and the right slice, for the overview map file [REQ-03]', async () => {
    const r = await fetch(url('/basemap/overview.pmtiles'), { headers: { range: 'bytes=2-5' } })
    expect(r.status).toBe(206)
    expect(await r.text()).toBe('2345')
    expect(r.headers.get('content-range')).toBe('bytes 2-5/10')
    expect((await fetch(url('/basemap/overview.pmtiles'), { headers: { range: 'bytes=-3' } })).status).toBe(206)
    expect((await fetch(url('/basemap/overview.pmtiles'), { headers: { range: 'bytes=50-60' } })).status).toBe(416)
  })

  it('ST-HOST-06 the request log shows every request but not the control calls, and DELETE empties it [REQ-05]', async () => {
    await fetch(url('/_nuxt/app.js'))
    await fetch(url('/__data__/manifest.json'))
    await expect.poll(async () => (await (await fetch(url('/__control__/requests'))).json()).length).toBe(2)
    const log = (await (await fetch(url('/__control__/requests'))).json()) as { method: string; path: string; status: number; bytes: number }[]
    expect(log.map((r) => r.path)).toEqual(expect.arrayContaining(['/_nuxt/app.js']))
    expect(log.find((r) => r.path === '/_nuxt/app.js')).toMatchObject({ method: 'GET', status: 200, bytes: 14 })
    await fetch(url('/__control__/requests'), { method: 'DELETE' })
    expect(await (await fetch(url('/__control__/requests'))).json()).toEqual([])
  })

  it('ST-HOST-06b a request is in the log as soon as the client has its answer, however busy the machine is (K8) [REQ-05]', async () => {
    // The log was written when the connection closed, a moment after the client had read the body, so a log read at once
    // could miss the last request under load (ST-HOST-06 failed once in a full run). Read it at once, many times, with
    // the event loop kept busy by other work.
    const busy = setInterval(() => {
      for (let i = 0, x = 0; i < 2e5; i++) x += Math.sqrt(i)
    }, 0)
    try {
      for (let i = 1; i <= 300; i++) {
        // Only the headers are awaited, as ST-HOST-06 does: the answer has been sent, the connection may still be open.
        await fetch(url('/_nuxt/app.js'))
        const log = (await (await fetch(url('/__control__/requests'))).json()) as { path: string }[]
        expect(log, `after request ${i}`).toHaveLength(i)
      }
    } finally {
      clearInterval(busy)
    }
  })
})

describe('data address', () => {
  it('ST-HOST-07 v1 is the default and v2 is chosen by a control call, an unknown scenario is refused [REQ-05]', async () => {
    expect((await (await fetch(url('/__data__/manifest.json'))).json()).dataVersion).toBe('v1')
    expect((await control('data', { scenario: 'v2' })).status).toBe(200)
    expect((await (await fetch(url('/__data__/manifest.json'))).json()).dataVersion).toBe('v2')
    expect((await control('data', { scenario: 'nonsense' })).status).toBe(400)
  })

  it('ST-HOST-08 the manifest has a real ETag and answers 304 to it; the files have their real length [REQ-05]', async () => {
    const first = await fetch(url('/__data__/manifest.json'))
    const tag = first.headers.get('etag') as string
    expect(tag).toBe(etagOf(Buffer.from(await first.clone().text())))
    expect((await fetch(url('/__data__/manifest.json'), { headers: { 'if-none-match': tag } })).status).toBe(304)
    const db = await fetch(url('/__data__/places.db.gz'))
    expect(db.headers.get('content-length')).toBe(String(DB_GZ.length))
    expect((await db.arrayBuffer()).byteLength).toBe(DB_GZ.length)
  })

  it('ST-HOST-09 corrupt-gz serves the right length with a changed byte, and missing answers 404 for everything [REQ-05]', async () => {
    await control('data', { scenario: 'corrupt-gz' })
    const got = Buffer.from(await (await fetch(url('/__data__/places.db.gz'))).arrayBuffer())
    expect(got).toHaveLength(DB_GZ.length)
    expect(got.equals(DB_GZ)).toBe(false)
    await control('data', { scenario: 'missing' })
    expect((await fetch(url('/__data__/manifest.json'))).status).toBe(404)
    expect((await fetch(url('/__data__/places.db.gz'))).status).toBe(404)
  })

  it('ST-HOST-10 truncated closes the connection after half the body, so the download fails [REQ-05]', async () => {
    await control('data', { scenario: 'truncated' })
    const r = await fetch(url('/__data__/places.db.gz'))
    expect(r.headers.get('content-length')).toBe(String(DB_GZ.length))
    await expect(r.arrayBuffer()).rejects.toThrow()
  })

  it('ST-HOST-11 slow sends the whole file, only slowly [REQ-05]', async () => {
    await control('data', { scenario: 'slow' })
    const r = await fetch(url('/__data__/places.db.gz'))
    expect((await r.arrayBuffer()).byteLength).toBe(DB_GZ.length)
  })

  it('ST-HOST-12 old-schema raises the manifest minAppVersion and corrupt-sha changes its hash, over the wire [REQ-05]', async () => {
    await control('data', { scenario: 'old-schema' })
    expect((await (await fetch(url('/__data__/manifest.json'))).json()).minAppVersion).toBe(OLD_SCHEMA_MIN_APP)
    await control('data', { scenario: 'corrupt-sha' })
    expect((await (await fetch(url('/__data__/manifest.json'))).json()).db.gzipSha256).not.toBe(MANIFEST.db.gzipSha256)
  })

  it('ST-HOST-13 a file outside the data folder is not served [REQ-05]', async () => {
    expect((await fetch(url('/__data__/..%2Fv2%2Fmanifest.json'))).status).toBe(404)
  })
})

describe('proxy to the real server', () => {
  it('ST-HOST-14 the server paths go to the server and the answer comes back unchanged [REQ-07]', async () => {
    const r = await fetch(url('/v1/health'))
    expect(await r.json()).toEqual({ ok: true })
    await fetch(url('/signin?t=abc'))
    expect(upstreamCalls).toEqual(['GET /v1/health', 'GET /signin?t=abc'])
  })

  it('ST-HOST-15 drop-once lets the server answer and then closes the connection on the phone, once only [REQ-08]', async () => {
    await control('proxy', { mode: 'drop-once' })
    await expect(fetch(url('/v1/reports'), { method: 'POST', body: '{}' })).rejects.toThrow()
    expect(upstreamCalls).toEqual(['POST /v1/reports'])
    expect((await fetch(url('/v1/health'))).status).toBe(200)
  })

  it('ST-HOST-18 the server\'s own pages for deleting an account go to the server too, and the app\'s hash routes never do [REQ-14]', async () => {
    await fetch(url('/account/delete'))
    await fetch(url('/account/delete/confirm?t=x'))
    await fetch(url('/review/signin'))
    expect(upstreamCalls).toEqual(['GET /account/delete', 'GET /account/delete/confirm?t=x', 'GET /review/signin'])
  })

  it('ST-HOST-20 the public copies of accepted photos and the rules for photos are the server\'s, as on the live address [REQ-22]', async () => {
    await fetch(url('/photos/Jm3x9Qe2kTzA1bC4dE5fGh-d.jpg'))
    await fetch(url('/rules'))
    await fetch(url('/photosish'))
    await fetch(url('/rulesbook'))
    expect(upstreamCalls).toEqual(['GET /photos/Jm3x9Qe2kTzA1bC4dE5fGh-d.jpg', 'GET /rules'])
  })

  it('ST-HOST-19 drop-once with a path waits for a request to that path and lets the others through [REQ-08]', async () => {
    await control('proxy', { mode: 'drop-once', path: '/v1/reports' })
    expect((await fetch(url('/v1/me'))).status).toBe(200)
    await expect(fetch(url('/v1/reports'), { method: 'POST', body: '{}' })).rejects.toThrow()
    expect((await fetch(url('/v1/reports'), { method: 'POST', body: '{}' })).status).toBe(200)
    expect(upstreamCalls).toEqual(['GET /v1/me', 'POST /v1/reports', 'POST /v1/reports'])
  })

  it('ST-HOST-16 refuse closes every server request without reaching the server until set back to pass [REQ-05]', async () => {
    await control('proxy', { mode: 'refuse' })
    await expect(fetch(url('/v1/health'))).rejects.toThrow()
    expect(upstreamCalls).toEqual([])
    await control('proxy', { mode: 'pass' })
    expect((await fetch(url('/v1/health'))).status).toBe(200)
  })

  it('ST-HOST-17 a server that is down gives 502 and an unknown proxy mode is refused [REQ-05]', async () => {
    await new Promise<void>((r) => upstream.close(() => r()))
    expect((await fetch(url('/v1/health'))).status).toBe(502)
    expect((await control('proxy', { mode: 'sideways' })).status).toBe(400)
    upstream = createServer()
    await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r))
  })
})
