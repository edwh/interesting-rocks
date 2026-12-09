// A whole account side on fakes, for the wiring tests and the store tests: the fake of the server's sign-in half (core), a
// real user database (wasm SQLite), the app's fake services with the clock stopped and a recording, routable HTTP port. Test
// support only: nothing in the app imports this.
import { TransportError } from '@rocks/core/ports'
import type { HttpPort, HttpRequest, HttpResponse, UserStore } from '@rocks/core/ports'
import { FakeAuthServer } from '@rocks/core/auth/authServer.testkit'
import { ServerModel } from '@rocks/core/sync/serverModel.testkit'
import type { SyncRequest } from '@rocks/core/api'
import { fakeServices } from '../adapters/fakes'
import type { FakeServices } from '../adapters/fakes'
import { openWasmDb } from '../adapters/storage/sqlWasm'
import { loadSqliteForTests } from '../adapters/storage/testing/loadSqlite'
import { openUserStore } from '../adapters/storage/user'
import { SyncRegistry } from '../sync/registry'
import { AccountSide } from './side'
import type { AccountSideDeps } from './side'

export const NOW = 1796731200000
export const SERVER = 'https://rocks.example.org/'

export type Handler = (r: HttpRequest, path: string) => HttpResponse | Promise<HttpResponse | undefined> | undefined

export interface Harness {
  fake: FakeServices
  auth: FakeAuthServer
  model: ServerModel
  user: UserStore
  registry: SyncRegistry
  side: AccountSide
  /** Every request that reached the wire, in order: "METHOD /path". */
  wire: string[]
  /** The same requests in full, for headers and bodies. */
  requests: HttpRequest[]
  /** Syncs the server model answered. */
  syncs: SyncRequest[]
  /** Answers for paths the sign-in fake does not know (first handler to return a response wins), before the fake. */
  handlers: Handler[]
  marksChanged: number
  ok: number
  failed: string[]
}

export const json = (status: number, body: unknown, headers: Record<string, string> = {}): HttpResponse => ({
  status,
  headers: { 'content-type': 'application/json', ...headers },
  text: JSON.stringify(body),
})

export async function harness(o: { serverUrl?: string; deps?: Partial<AccountSideDeps>; label?: string; registry?: SyncRegistry } = {}): Promise<Harness> {
  const serverUrl = o.serverUrl ?? SERVER
  const fake = fakeServices({}, { serverUrl })
  fake.fakes.clock.advance(NOW)
  const auth = new FakeAuthServer(fake.fakes.clock, serverUrl.replace(/\/$/, ''))
  const model = new ServerModel({ nowMs: () => fake.fakes.clock.now() })
  const user = await openUserStore(openWasmDb(await loadSqliteForTests(), { strict: true }), NOW)
  const h: Harness = { fake, auth, model, user, registry: o.registry ?? new SyncRegistry(), side: undefined as unknown as AccountSide, wire: [], requests: [], syncs: [], handlers: [], marksChanged: 0, ok: 0, failed: [] }

  const http: HttpPort = {
    async request(r: HttpRequest): Promise<HttpResponse> {
      const path = r.url.replace(/^https?:\/\/[^/]+/, '').split('?')[0]!
      h.wire.push(`${r.method} ${path}`)
      h.requests.push(r)
      for (const handler of h.handlers) {
        const res = await handler(r, path)
        if (res) return res
      }
      if (r.method === 'POST' && path === '/v1/sync') {
        const body = JSON.parse(r.body ?? '{}') as SyncRequest
        h.syncs.push(body)
        return json(200, model.sync('device-under-test', body))
      }
      return auth.request(r)
    },
  }
  ;(fake.services as { http: HttpPort }).http = http
  h.side = new AccountSide({
    services: fake.services,
    user,
    registry: h.registry,
    platform: 'android',
    ...(o.label ? { label: o.label } : {}),
    rand: () => 0.5,
    onMarksChanged: () => void h.marksChanged++,
    onServerOk: () => void h.ok++,
    onServerFailure: (k) => void h.failed.push(k),
    ...o.deps,
  })
  return h
}

/** Lets promises settle and the engine finish what it was doing. */
export async function settle(h: Harness): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await h.side.engine.idle()
    // the promise chains behind a poll or a sign-in are many awaits deep; this lets them run out (no timers are involved)
    for (let j = 0; j < 200; j++) await Promise.resolve()
  }
}

export { TransportError }
