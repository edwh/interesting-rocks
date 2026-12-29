import { describe, expect, it } from 'vitest'
import { readFixture } from '../api/fixtures.testkit'
import { FakeClock } from '../ports/fakes'
import { FakeAuthServer } from './authServer.testkit'

type Json = null | boolean | number | string | Json[] | { [k: string]: Json }
interface Step {
  do: 'request' | 'advance' | 'mail' | 'fault'
  as?: string
  method?: string
  path?: string
  body?: Json
  expect?: {
    status?: number
    body?: Json
    shape?: Record<string, string>
    absent?: string[]
    sameBodyAs?: string
    count?: number
    to?: string
  }
  save?: Record<string, string>
  label?: string
  ms?: number
  nth?: number
  on?: string
}
interface Scenario {
  name: string
  steps: Step[]
}
interface Flow {
  publicUrl: string
  startMs: number
  scenarios: Scenario[]
}
const flow = readFixture<Flow>('auth/signin-flow.json')

function subst(v: Json, vars: Record<string, string>): Json {
  if (typeof v === 'string') return v.startsWith('$') && v.slice(1) in vars ? vars[v.slice(1)]! : v
  if (Array.isArray(v)) return v.map((x) => subst(x, vars))
  if (v !== null && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, subst(x, vars)]))
  return v
}
function substPath(p: string, vars: Record<string, string>): string {
  return p.replace(/\$([A-Za-z0-9_]+)/g, (_m, name: string) => vars[name] ?? `$${name}`)
}
function subset(actual: unknown, want: Json, path: string): string | null {
  if (want !== null && typeof want === 'object' && !Array.isArray(want)) {
    if (actual === null || typeof actual !== 'object' || Array.isArray(actual)) return `${path}: expected an object`
    for (const [k, w] of Object.entries(want)) {
      const bad = subset((actual as Record<string, unknown>)[k], w, `${path}.${k}`)
      if (bad) return bad
    }
    return null
  }
  return JSON.stringify(actual) === JSON.stringify(want) ? null : `${path}: expected ${JSON.stringify(want)}, got ${JSON.stringify(actual)}`
}
function at(obj: unknown, dotted: string): unknown {
  return dotted.split('.').reduce<unknown>((o, k) => (o !== null && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), obj)
}
function shapeOk(v: unknown, kind: string): boolean {
  if (kind === 'string') return typeof v === 'string' && v.length > 0
  if (kind === 'int') return typeof v === 'number' && Number.isInteger(v)
  if (kind === 'rfc3339') return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(v)
  const digits = /^digits:(\d+)$/.exec(kind)
  if (digits) return typeof v === 'string' && new RegExp(`^\\d{${digits[1]}}$`).test(v)
  const m = /^base64url:(\d+)$/.exec(kind)
  return m !== null && typeof v === 'string' && new RegExp(`^[A-Za-z0-9_-]{${m[1]}}$`).test(v)
}

async function play(sc: Scenario): Promise<void> {
  const clock = new FakeClock({ nowMs: flow.startMs })
  const server = new FakeAuthServer(clock, flow.publicUrl)
  const tokens: Record<string, string | null> = { A: server.addDevice().token, B: server.addDevice().token, none: null, bogus: 'bogusbogusbogusbogusbogusbogusbogusbogus1' }
  const vars: Record<string, string> = {}
  const bodies: Record<string, string> = {}
  for (const [i, step] of sc.steps.entries()) {
    const where = `${sc.name} step ${i + 1}`
    if (step.do === 'advance') {
      clock.advance(step.ms!)
      continue
    }
    if (step.do === 'fault') {
      server.faultOnNextApprove()
      continue
    }
    if (step.do === 'mail') {
      expect(server.mails.length, `${where}: mail count`).toBe(step.expect!.count)
      if (step.save || step.expect!.to) {
        const nth = step.nth ?? server.mails.length - 1
        if (step.expect!.to) expect(server.mails[nth]?.to, `${where}: recipient`).toBe(step.expect!.to)
        for (const [name, what] of Object.entries(step.save ?? {})) {
          expect(what).toBe('link')
          vars[name] = server.mails[nth]!.link
        }
      }
      continue
    }
    const token = tokens[step.as!]
    const headers: Record<string, string> = { accept: 'application/json' }
    if (token) headers.authorization = `Bearer ${token}`
    const body = step.body === undefined ? undefined : JSON.stringify(subst(step.body, vars))
    if (body !== undefined) headers['content-type'] = 'application/json'
    const res = await server.request({ method: step.method as 'GET' | 'POST', url: `${flow.publicUrl}${substPath(step.path!, vars)}`, headers, ...(body !== undefined ? { body } : {}), timeoutMs: 1000 })
    const e = step.expect!
    expect(res.status, `${where}: status of ${step.method} ${step.path}`).toBe(e.status)
    const parsed: unknown = JSON.parse(res.text)
    if (e.body) expect(subset(parsed, e.body, 'body'), where).toBeNull()
    for (const [k, kind] of Object.entries(e.shape ?? {})) expect(shapeOk(at(parsed, k), kind), `${where}: ${k} is ${kind}`).toBe(true)
    for (const k of e.absent ?? []) expect(k in (parsed as object), `${where}: ${k} absent`).toBe(false)
    if (e.sameBodyAs) expect(res.text, `${where}: same body as ${e.sameBodyAs}`).toBe(bodies[e.sameBodyAs])
    if (step.label) bodies[step.label] = res.text
    for (const [name, p] of Object.entries(step.save ?? {})) {
      const v = at(parsed, p)
      expect(typeof v, `${where}: save ${p}`).toBe('string')
      vars[name] = v as string
    }
  }
}

describe('signin-flow.json against the fake of the server', () => {
  it('CU-FLOW-00 the fixture has every scenario the api table asks for [REQ-07]', () => {
    const names = flow.scenarios.map((s) => s.name)
    for (const want of ['ask-approve-poll', 'link-opened-on-another-device', 'second-request-same-address', 'expiry', 'link-works-once', 'different-address-withdraws-earlier-links', 'signing-in-withdraws-other-waiting-links', 'signing-out-withdraws-waiting-links', 'failed-completion-is-undone']) {
      expect(names, want).toContain(want)
    }
  })

  for (const sc of flow.scenarios) {
    it(`CU-FLOW-01 scenario ${sc.name} plays as written [REQ-07]`, async () => {
      await play(sc)
    })
  }
})
