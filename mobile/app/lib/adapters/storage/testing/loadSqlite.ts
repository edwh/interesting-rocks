/// <reference types="node" />
// Test support: sqlite-wasm loaded the way Node can (dist/node.mjs by absolute file URL; Vitest's happy-dom
// environment gives import.meta.url an http address, so the URL comes from the working folder, which is mobile/).
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Sqlite3Like } from '../sqlWasm'

let loading: Promise<Sqlite3Like> | null = null
export function loadSqliteForTests(): Promise<Sqlite3Like> {
  loading ??= (async () => {
    const url = pathToFileURL(path.resolve(process.cwd(), 'node_modules/@sqlite.org/sqlite-wasm/dist/node.mjs')).href
    const mod = (await import(/* @vite-ignore */ url)) as { default: () => Promise<Sqlite3Like> }
    return mod.default()
  })()
  return loading
}
