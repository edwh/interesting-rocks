import { describe, expect, it } from 'vitest'
import { API_ERROR_STATUS, isApiErrorCode, parseErrorBody } from './errors'
import { readFixture } from './fixtures.testkit'

interface ErrorRow {
  status: number
  error: string
}
const table = readFixture<{ errors: ErrorRow[] }>('auth/error-codes.json')

describe('api error codes', () => {
  it('CU-API-01 every code of the fixture table is known with the same status [REQ-08]', () => {
    for (const row of table.errors) {
      expect(isApiErrorCode(row.error), row.error).toBe(true)
      expect(API_ERROR_STATUS[row.error as keyof typeof API_ERROR_STATUS], row.error).toBe(row.status)
    }
  })

  it('CU-API-02 every known code is in the fixture table [REQ-08]', () => {
    const inTable = new Set(table.errors.map((r) => r.error))
    for (const code of Object.keys(API_ERROR_STATUS)) expect(inTable.has(code), code).toBe(true)
    expect(Object.keys(API_ERROR_STATUS).length).toBe(table.errors.length)
  })

  it('CU-API-03 an error body is read leniently: unknown fields are ignored [REQ-08]', () => {
    const body = parseErrorBody(
      '{"error":"rate_limited","message":"Too many","retryAfterS":60,"field":null,"newThing":1}',
    )
    expect(body).toEqual({ error: 'rate_limited', message: 'Too many', retryAfterS: 60, field: null })
  })

  it('CU-API-04 text that is not the error shape reads as null [REQ-08]', () => {
    expect(parseErrorBody('')).toBeNull()
    expect(parseErrorBody('<html>Bad gateway</html>')).toBeNull()
    expect(parseErrorBody('[]')).toBeNull()
    expect(parseErrorBody('{"message":"x"}')).toBeNull()
    expect(parseErrorBody('{"error":""}')).toBeNull()
    expect(parseErrorBody('{"error":5}')).toBeNull()
  })

  it('CU-API-05 a bad retryAfterS is dropped, not trusted [REQ-08]', () => {
    expect(parseErrorBody('{"error":"busy","retryAfterS":-1}')).toEqual({ error: 'busy' })
    expect(parseErrorBody('{"error":"busy","retryAfterS":"2"}')).toEqual({ error: 'busy' })
  })
})
