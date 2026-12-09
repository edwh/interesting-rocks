/// <reference types="node" />
// Reads the golden fixtures of core/fixtures/auth and core/fixtures/reports. Test code only.
import { readFileSync, readdirSync } from 'node:fs'

const ROOT = new URL('../../fixtures/', import.meta.url)

export function readFixtureText(path: string): string {
  return readFileSync(new URL(path, ROOT), 'utf8')
}

export function readFixture<T = unknown>(path: string): T {
  return JSON.parse(readFixtureText(path)) as T
}

/** File names (not paths) in a fixture folder, sorted. */
export function listFixtures(dir: string): string[] {
  return readdirSync(new URL(dir.endsWith('/') ? dir : `${dir}/`, ROOT)).sort()
}
