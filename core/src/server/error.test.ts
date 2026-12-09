import { describe, expect, it } from 'vitest'
import { readFixture } from '../api/fixtures.testkit'
import { TransportError } from '../ports/http'
import { classifyResponse, classifyTransport, ServerError } from './error'

interface Row {
  status: number
  error: string
  kind: string
  action: string
  retryable: boolean
  field: boolean
  retryAfter: boolean
}
interface Fx {
  errors: Row[]
  byStatusOnly: { cases: { status: number; kind?: string; action: string; retryable?: boolean }[] }[]
  transport: { failure: 'unreachable' | 'timeout'; kind: string; action: string; retryable: boolean }[]
}
const fx = readFixture<Fx>('auth/error-codes.json')

describe('error classifier', () => {
  it('CU-ERR-01 every row of error-codes.json classifies to its kind, action and retryable [REQ-08]', () => {
    for (const row of fx.errors) {
      const body: Record<string, unknown> = { error: row.error, message: 'x' }
      if (row.field) {
        body.field = 'f'
        body.reason = 'r'
      }
      if (row.retryAfter) body.retryAfterS = 7
      const e = classifyResponse(row.status, {}, JSON.stringify(body))
      expect(e, row.error).toBeInstanceOf(ServerError)
      expect({ kind: e!.kind, action: e!.action, retryable: e!.retryable, code: e!.code, status: e!.status }, row.error).toEqual({
        kind: row.kind,
        action: row.action,
        retryable: row.retryable,
        code: row.error,
        status: row.status,
      })
    }
  })

  it('CU-ERR-02 a status with no usable body is classified by the status alone [REQ-08]', () => {
    for (const c of fx.byStatusOnly.flatMap((g) => g.cases)) {
      const e = classifyResponse(c.status, {}, '')
      if (c.action === 'done') {
        expect(e, String(c.status)).toBeNull()
        continue
      }
      expect({ kind: e!.kind, action: e!.action, retryable: e!.retryable }, String(c.status)).toEqual({
        kind: c.kind,
        action: c.action,
        retryable: c.retryable,
      })
      expect(e!.code, String(c.status)).toBeUndefined()
    }
  })

  it('CU-ERR-03 an html body from a proxy is classified by status and keeps no code [REQ-08]', () => {
    const e = classifyResponse(502, { 'content-type': 'text/html' }, '<html>Bad gateway</html>')!
    expect(e.kind).toBe('server')
    expect(e.retryable).toBe(true)
    expect(e.code).toBeUndefined()
  })

  it('CU-ERR-04 Retry-After comes from the body, else the header, and is in milliseconds [REQ-08]', () => {
    const body = classifyResponse(429, { 'retry-after': '90' }, JSON.stringify({ error: 'rate_limited', retryAfterS: 60 }))!
    expect(body.retryAfterMs).toBe(60000)
    const header = classifyResponse(503, { 'retry-after': '2' }, '')!
    expect(header.retryAfterMs).toBe(2000)
    const none = classifyResponse(429, {}, JSON.stringify({ error: 'rate_limited' }))!
    expect(none.retryAfterMs).toBeUndefined()
    const junk = classifyResponse(429, { 'retry-after': 'Wed, 21 Oct 2015 07:28:00 GMT' }, '')!
    expect(junk.retryAfterMs).toBeUndefined()
  })

  it('CU-ERR-05 field and reason from a 422 are kept for the item that failed [REQ-08]', () => {
    const e = classifyResponse(422, {}, JSON.stringify({ error: 'invalid', field: 'note', reason: 'bad_length' }))!
    expect({ field: e.field, reason: e.reason, kind: e.kind }).toEqual({ field: 'note', reason: 'bad_length', kind: 'invalid' })
  })

  it('CU-ERR-06 a transport failure is retryable and has no status [REQ-05][REQ-08]', () => {
    for (const row of fx.transport) {
      const e = classifyTransport(new TransportError(row.failure, 'x'))
      expect({ kind: e.kind, action: e.action, retryable: e.retryable, status: e.status }).toEqual({
        kind: row.kind,
        action: row.action,
        retryable: row.retryable,
        status: undefined,
      })
    }
  })

  it('CU-ERR-07 any other thrown value is wrapped as unreachable [REQ-08]', () => {
    const e = classifyTransport(new TypeError('Failed to fetch'))
    expect(e.kind).toBe('unreachable')
    expect(e.retryable).toBe(true)
    expect(e.detail).toContain('Failed to fetch')
  })

  it('CU-ERR-08 a 2xx is not an error [REQ-08]', () => {
    expect(classifyResponse(200, {}, '{"ok":true}')).toBeNull()
    expect(classifyResponse(201, {}, '')).toBeNull()
  })

  it('CU-ERR-09 the text for people is never the server message or the technical detail [REQ-08]', () => {
    const e = classifyResponse(500, {}, JSON.stringify({ error: 'internal', message: 'Failed to fetch' }))!
    expect(e.message).not.toContain('Failed to fetch')
    expect(e.detail).toContain('500')
  })
})
