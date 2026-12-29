// A fake of the sign-in half of the server, as an HttpPort, written from api.md sections 4 to 5 and design/server.md 5.1.
// It plays core/fixtures/auth/signin-flow.json (the same scenarios the Go server plays) and stands in for the server in
// the SignInMachine tests. Deterministic: ids come from a counter, time from the injected clock.
import type { Clock } from '../ports/clock'
import { TransportError, type HttpPort, type HttpRequest, type HttpResponse } from '../ports/http'
import { normaliseEmail } from './email'

interface Login {
  request: string
  link: string
  email: string
  deviceId: string
  expiresAtMs: number
  state: 'pending' | 'approved' | 'withdrawn'
  tries: number
  userEmail?: string
}
interface User {
  email: string
  createdDay: string
  syncId: string
  reviewer: boolean
}
interface Device {
  id: string
  createdDay: string
  userEmail: string | null
}

export interface SentMail {
  to: string
  link: string
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-'
function ident(n: number, len: number, salt: number): string {
  let s = ''
  let x = (n * 2654435761 + salt * 40503) >>> 0
  for (let i = 0; i < len; i++) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0
    s += B64[x >>> 26]
  }
  return s
}

export function rfc3339(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z')
}

export class FakeAuthServer implements HttpPort {
  readonly mails: SentMail[] = []
  /** Every request seen, for assertions. */
  readonly seen: { method: string; path: string; bearer: string | null }[] = []
  private readonly clock: Clock
  private readonly publicUrl: string
  private readonly devices = new Map<string, Device>() // by token
  private readonly users = new Map<string, User>()
  private logins: Login[] = []
  private counter = 0
  private faultNextApprove = false
  /** Make the next request fail with a transport error (the phone has no connection). */
  private down: TransportError | null = null
  private failNext: HttpResponse | null = null

  constructor(clock: Clock, publicUrl = 'https://rocks.example.org') {
    this.clock = clock
    this.publicUrl = publicUrl
  }

  setDown(e: TransportError | null): void {
    this.down = e
  }
  /** The next request answers this response, whatever it was. */
  failOnce(r: HttpResponse): void {
    this.failNext = r
  }
  faultOnNextApprove(): void {
    this.faultNextApprove = true
  }
  /** Test helper: the account a device is signed in to. */
  accountOf(token: string): string | null {
    return this.devices.get(token)?.userEmail ?? null
  }
  /** Test helper: register a device and give back its bearer. */
  addDevice(): { deviceId: string; token: string } {
    const n = ++this.counter
    const id = ident(n, 16, 1)
    const token = ident(n, 43, 2)
    this.devices.set(token, { id, createdDay: this.today(), userEmail: null })
    return { deviceId: id, token }
  }
  /** The link in the nth mail (default the last). */
  linkIn(nth?: number): string {
    const m = nth === undefined ? this.mails[this.mails.length - 1] : this.mails[nth]
    if (!m) throw new Error('no such mail')
    return m.link
  }

  /** The code the asking device shows for the link in the nth mail (default the last). */
  codeOf(link: string): string {
    const l = this.logins.find((x) => x.link === link)
    if (!l) throw new Error('no such link')
    return this.codeFor(l.deviceId, l.email)
  }
  /** The same for every request of a device for an address (server auth.codeFor). */
  private codeFor(deviceId: string, email: string): string {
    let n = 7
    for (const c of `${deviceId} ${email}`) n = (Math.imul(n, 31) + c.charCodeAt(0)) >>> 0
    return String(n % 10000).padStart(4, '0')
  }

  async request(r: HttpRequest): Promise<HttpResponse> {
    if (this.down) throw this.down
    const url = r.url.replace(/^https?:\/\/[^/]+/, '')
    const [path = '', query = ''] = url.split('?')
    const bearer = /^Bearer (.+)$/.exec(r.headers?.authorization ?? '')?.[1] ?? null
    this.seen.push({ method: r.method, path, bearer })
    if (this.failNext) {
      const f = this.failNext
      this.failNext = null
      return f
    }
    let body: Record<string, unknown> = {}
    if (r.body) {
      try {
        body = JSON.parse(r.body) as Record<string, unknown>
      } catch {
        return this.err(400, 'bad_request', 'Not JSON.')
      }
    }
    void query
    const dev = bearer ? this.devices.get(bearer) : undefined
    const needDevice = (): HttpResponse | null => (dev ? null : this.err(401, 'invalid_token', 'The server does not know this device.'))

    if (r.method === 'POST' && path === '/v1/devices') {
      const d = this.addDevice()
      return this.json(201, { deviceId: d.deviceId, token: d.token })
    }
    if (r.method === 'GET' && path === '/v1/me') {
      return needDevice() ?? this.json(200, this.meBody(dev!))
    }
    if (r.method === 'POST' && path === '/v1/auth/start') {
      const bad = needDevice()
      if (bad) return bad
      return this.start(dev!, body)
    }
    const poll = /^\/v1\/auth\/poll\/([^/]+)$/.exec(path)
    if (r.method === 'GET' && poll) {
      const bad = needDevice()
      if (bad) return bad
      return this.poll(dev!, decodeURIComponent(poll[1]!))
    }
    if (r.method === 'POST' && path === '/v1/auth/approve') return this.approve(dev ?? null, body)
    if (r.method === 'POST' && path === '/v1/auth/signout') {
      const bad = needDevice()
      if (bad) return bad
      dev!.userEmail = null
      this.withdrawPending(dev!.id)
      return this.json(200, { ok: true })
    }
    return this.err(404, 'not_found', 'Not found.')
  }

  // ---- endpoints ----

  private start(dev: Device, body: Record<string, unknown>): HttpResponse {
    const email = typeof body.email === 'string' ? normaliseEmail(body.email) : null
    if (email === null) return this.err(400, 'bad_email', 'That email address is not acceptable.')
    for (const l of this.logins) if (l.deviceId === dev.id && l.state === 'pending' && l.email !== email) l.state = 'withdrawn'
    const n = ++this.counter
    const login: Login = { request: ident(n, 24, 3), link: ident(n, 43, 4), email, deviceId: dev.id, expiresAtMs: this.clock.now() + 15 * 60000, state: 'pending', tries: 0 }
    this.logins.push(login)
    this.mails.push({ to: email, link: login.link })
    return this.json(200, { request: login.request, code: this.codeFor(dev.id, email), expiresAt: rfc3339(login.expiresAtMs), pollAfterMs: 3000 })
  }

  private poll(dev: Device, request: string): HttpResponse {
    const l = this.logins.find((x) => x.request === request && x.deviceId === dev.id)
    if (!l || l.state === 'withdrawn') return this.json(200, { status: 'unknown' })
    if (l.state === 'approved') {
      const u = this.users.get(l.userEmail!)!
      return dev.userEmail === l.userEmail ? this.json(200, { status: 'approved', account: this.account(u) }) : this.json(200, { status: 'unknown' })
    }
    return l.expiresAtMs <= this.clock.now() ? this.json(200, { status: 'expired' }) : this.json(200, { status: 'pending' })
  }

  private approve(caller: Device | null, body: Record<string, unknown>): HttpResponse {
    const link = typeof body.link === 'string' ? body.link : ''
    const l = this.logins.find((x) => x.link === link)
    const invalid = (): HttpResponse => this.err(400, 'link_invalid', 'This link has expired or has already been used. Ask for a new one in the app.')
    if (!l || l.state !== 'pending' || l.expiresAtMs <= this.clock.now()) return invalid()
    if (caller?.id !== l.deviceId) {
      const code = typeof body.code === 'string' ? body.code.replace(/\s+/g, '') : ''
      if (code === '') return this.err(400, 'link_invalid', 'This link was asked for on another device.', 'other_device')
      if (code !== this.codeFor(l.deviceId, l.email)) {
        if (++l.tries < 5) return this.err(400, 'link_invalid', 'That is not the code.', 'wrong_code')
        l.state = 'withdrawn'
        return invalid()
      }
    }
    if (this.faultNextApprove) {
      this.faultNextApprove = false
      return this.err(500, 'internal', 'Something went wrong.')
    }
    l.state = 'approved'
    l.userEmail = l.email
    let u = this.users.get(l.email)
    if (!u) {
      u = { email: l.email, createdDay: this.today(), syncId: ident(this.users.size + 1, 8, 5).toLowerCase().replace(/[_-]/g, 'x'), reviewer: false }
      this.users.set(l.email, u)
    }
    const asker = [...this.devices.values()].find((d) => d.id === l.deviceId)
    if (asker) {
      asker.userEmail = l.email
      this.withdrawPending(asker.id, l)
    }
    return this.json(200, { ok: true, signedIn: caller !== null && caller.id === l.deviceId })
  }

  // ---- helpers ----

  private withdrawPending(deviceId: string, except?: Login): void {
    for (const l of this.logins) if (l.deviceId === deviceId && l.state === 'pending' && l !== except) l.state = 'withdrawn'
  }
  private today(): string {
    return new Date(this.clock.now()).toISOString().slice(0, 10)
  }
  private account(u: User): Record<string, unknown> {
    return { email: u.email, createdDay: u.createdDay, reviewer: u.reviewer, syncId: u.syncId }
  }
  private meBody(dev: Device): Record<string, unknown> {
    const u = dev.userEmail ? this.users.get(dev.userEmail) : undefined
    return {
      device: { id: dev.id, createdDay: dev.createdDay },
      signedIn: u !== undefined,
      ...(u ? { account: this.account(u) } : {}),
      api: { version: 1, minApp: '1.0.0' },
      serverNowMs: this.clock.now(),
    }
  }
  private json(status: number, body: unknown): HttpResponse {
    return { status, headers: { 'content-type': 'application/json' }, text: JSON.stringify(body) }
  }
  private err(status: number, error: string, message: string, reason?: string): HttpResponse {
    return this.json(status, { error, message, field: null, ...(reason ? { reason } : {}) })
  }
  get publicBase(): string {
    return this.publicUrl
  }
}
