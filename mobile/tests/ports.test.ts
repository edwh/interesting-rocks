import { describe, expect, it } from 'vitest'
import { MAIN_CHECKOUT, pickPorts } from '../e2e/ports'

describe('pickPorts', () => {
  it('gives the main checkout 7410 and 7411', () => {
    expect(pickPorts(MAIN_CHECKOUT, {})).toEqual({ web: 7410, server: 7411 })
  })
  it('hashes any other checkout to a pair inside 7420 to 7499', () => {
    for (const root of ['/tmp/a', '/home/x/worktree-1', '/srv/ci/build/42', '/tmp/b']) {
      const p = pickPorts(root, {})
      expect(p.web).toBeGreaterThanOrEqual(7420)
      expect(p.server).toBe(p.web + 1)
      expect(p.server).toBeLessThanOrEqual(7499)
      expect(pickPorts(root, {})).toEqual(p)
    }
  })
  it('lets the environment override both', () => {
    expect(pickPorts('/x', { E2E_WEB_PORT: '7450', E2E_SERVER_PORT: '7451' })).toEqual({ web: 7450, server: 7451 })
  })
})
