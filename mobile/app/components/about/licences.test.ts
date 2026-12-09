import { describe, expect, it } from 'vitest'
import committed from '~/assets/licences.json'
import { ALLOWED, checkShipped } from '../../../../scripts/app/check-licences.mjs'
import { loadLicences, parseLicenceFile } from './licences'

const good = { packages: [{ name: 'vue', version: '3.5.44', licence: 'MIT', homepage: 'https://vuejs.org/', textId: 'a1' }], texts: { a1: 'MIT text' } }

describe('licences file', () => {
  it('AU-LIC-01 the list served with the build is used; a missing or broken one falls back to the kept copy [REQ-13]', async () => {
    const served = await loadLicences(async () => JSON.stringify(good), '/_nuxt/licences.json', async () => ({ packages: [], texts: {} }))
    expect(served?.packages.map((p) => p.name)).toEqual(['vue'])
    const asked: string[] = []
    const fallback = await loadLicences(
      async (url) => {
        asked.push(url)
        return '<!doctype html><title>404</title>'
      },
      '/_nuxt/licences.json',
      async () => good,
    )
    expect(asked).toEqual(['/_nuxt/licences.json'])
    expect(fallback?.texts.a1).toBe('MIT text')
    const failed = await loadLicences(
      async () => {
        throw new Error('offline')
      },
      '/x',
      async () => ({ nope: true }),
    )
    expect(failed).toBeNull()
    expect(parseLicenceFile(JSON.stringify({ packages: [{ name: 'x' }], texts: {} }))).toBeNull()
  })

  it('AU-LIC-02 the committed list holds only allowed licences, each with its text, and the parts every build ships [REQ-13][REQ-01]', () => {
    const file = parseLicenceFile(JSON.stringify(committed))
    expect(file).not.toBeNull()
    expect(file && checkShipped(file)).toEqual([])
    expect(ALLOWED).toContain('OFL-1.1')
    const names = file?.packages.map((p) => p.name) ?? []
    for (const name of ['@vue/runtime-core', 'vue-router', 'pinia', 'nuxt', 'Newsreader', 'IBM Plex Sans', 'IBM Plex Mono']) expect(names).toContain(name)
  })
})
