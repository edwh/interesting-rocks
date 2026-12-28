// The static host for the browser tests (testing.md 4.3): dependency-free Node. It serves the generated site, the data
// address with its failure scenarios, proxies the server's paths to the real Go server (which can drop one answer or
// refuse), and records every request so a test can prove what left the phone.
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { createServer, request as httpRequest } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { extname, join, normalize, sep } from 'node:path'
import { dataReply, isScenario } from './scenarios'
import type { Scenario } from './scenarios'

export interface HostOptions {
  port: number
  /** The generated site: mobile/.output-e2e/public. */
  siteRoot: string
  /** build/fixture-data, holding v1 and v2. */
  dataRoot: string
  /** The real server's port; 0 means there is none (every proxied path answers 502). */
  serverPort: number
  /** Bytes a second in the `slow` scenario (20 KB/s in production; tests of the host use more). */
  slowRate?: number
}

export interface RequestRecord {
  method: string
  path: string
  status: number
  bytes: number
}

export type ProxyMode = 'pass' | 'drop-once' | 'refuse'

export interface RunningHost {
  port: number
  requests: RequestRecord[]
  close(): Promise<void>
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.pmtiles': 'application/octet-stream',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
}

/** The paths that belong to the real server (testing.md 4.3). `/visit/` is the page of a visit somebody shared (E54). */
// /photos/ is E35 (the public copies of accepted photos, whose addresses the server builds on PUBLIC_URL) and /rules the rules
// for photos (E38): both the server's, as on the live address.
const PROXIED = [/^\/v1\//, /^\/signin/, /^\/privacy(\/|$)/, /^\/account\/delete(\/|$)/, /^\/review/, /^\/p\//, /^\/\.well-known\//, /^\/photos\//, /^\/visit\//, /^\/rules(\/|$)/]

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
  })
}

export function startHost(o: HostOptions): Promise<RunningHost> {
  const requests: RequestRecord[] = []
  let scenario: Scenario = 'v1'
  let proxyMode: ProxyMode = 'pass'
  // With drop-once, only a request to this path is dropped (the others pass); empty means the next one of any path.
  let dropPath = ''
  const slowRate = o.slowRate ?? 20 * 1024

  function record(req: IncomingMessage, res: ServerResponse, path: string): void {
    // The request is entered in the log before the first byte of the answer is written, and its status and byte count
    // follow as the answer goes out. A log read after the client has the answer therefore always holds the request:
    // writing the entry when the answer ended, or the connection closed, left it a moment behind the client (the body
    // of a file with a Content-Length is complete for the client before `end` is called), and a read of the log could
    // miss the last request under load (K8). An answer never begun (the client left) is entered when the connection closes.
    let entry: RequestRecord | null = null
    const touch = (): RequestRecord => {
      if (entry === null) {
        entry = { method: req.method ?? 'GET', path, status: res.statusCode, bytes: 0 }
        requests.push(entry)
      }
      entry.status = res.statusCode
      return entry
    }
    const size = (chunk: unknown): number => (chunk instanceof Uint8Array ? chunk.length : Buffer.byteLength(String(chunk)))
    const write = res.write.bind(res)
    const end = res.end.bind(res)
    res.write = ((chunk: unknown, ...rest: unknown[]) => {
      touch().bytes += size(chunk)
      return (write as (...a: unknown[]) => boolean)(chunk, ...rest)
    }) as typeof res.write
    res.end = ((chunk?: unknown, ...rest: unknown[]) => {
      const e = touch()
      if (chunk !== undefined && chunk !== null && typeof chunk !== 'function') e.bytes += size(chunk)
      return (end as (...a: unknown[]) => ServerResponse)(chunk, ...rest)
    }) as typeof res.end
    res.on('close', () => void touch())
  }

  function json(res: ServerResponse, status: number, value: unknown): void {
    const body = JSON.stringify(value)
    res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) })
    res.end(body)
  }

  async function control(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
    if (path === '/__control__/requests') {
      if (req.method === 'DELETE') {
        requests.length = 0
        return json(res, 200, { ok: true })
      }
      return json(res, 200, requests)
    }
    if (req.method !== 'POST') return json(res, 405, { error: 'POST only' })
    let body: Record<string, unknown> = {}
    try {
      body = JSON.parse((await readBody(req)) || '{}') as Record<string, unknown>
    } catch {
      return json(res, 400, { error: 'bad JSON' })
    }
    if (path === '/__control__/data') {
      if (!isScenario(body.scenario)) return json(res, 400, { error: 'unknown scenario' })
      scenario = body.scenario
      return json(res, 200, { scenario })
    }
    if (path === '/__control__/proxy') {
      if (body.mode !== 'pass' && body.mode !== 'drop-once' && body.mode !== 'refuse') return json(res, 400, { error: 'unknown mode' })
      proxyMode = body.mode
      dropPath = typeof body.path === 'string' ? body.path : ''
      return json(res, 200, { mode: proxyMode })
    }
    return json(res, 404, { error: 'no such control' })
  }

  function sendData(req: IncomingMessage, res: ServerResponse, name: string): void {
    const reply = dataReply(
      scenario,
      name,
      (base, file) => {
        const p = join(o.dataRoot, base, file)
        return p.startsWith(join(o.dataRoot, base) + sep) && existsSync(p) && statSync(p).isFile() ? readFileSync(p) : null
      },
      { ifNoneMatch: req.headers['if-none-match'], slowRate },
    )
    res.writeHead(reply.status, reply.headers)
    if (reply.stopAfter !== undefined) {
      res.write(reply.body.subarray(0, reply.stopAfter), () => res.destroy())
      return
    }
    if (reply.rate !== undefined) {
      const chunk = Math.max(1, Math.floor(reply.rate / 10))
      let at = 0
      const timer = setInterval(() => {
        if (res.destroyed) return clearInterval(timer)
        res.write(reply.body.subarray(at, at + chunk))
        at += chunk
        if (at >= reply.body.length) {
          clearInterval(timer)
          res.end()
        }
      }, 100)
      res.on('close', () => clearInterval(timer))
      return
    }
    res.end(reply.body)
  }

  function proxy(req: IncomingMessage, res: ServerResponse): void {
    if (proxyMode === 'refuse' || o.serverPort === 0) {
      req.socket.destroy()
      return
    }
    const dropThis = proxyMode === 'drop-once' && (dropPath === '' || (req.url ?? '').split('?')[0] === dropPath)
    if (dropThis) proxyMode = 'pass'
    const up = httpRequest({ host: '127.0.0.1', port: o.serverPort, path: req.url, method: req.method, headers: req.headers }, (answer) => {
      if (dropThis) {
        // The server has answered and its work is done; the phone never hears (BE-REP-06).
        answer.resume()
        answer.on('end', () => req.socket.destroy())
        return
      }
      res.writeHead(answer.statusCode ?? 502, answer.headers)
      answer.pipe(res)
    })
    up.on('error', () => {
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' })
      res.end('the server did not answer')
    })
    req.pipe(up)
  }

  function sendFile(req: IncomingMessage, res: ServerResponse, file: string): void {
    const size = statSync(file).size
    const type = TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream'
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '')
    if (range && (range[1] !== '' || range[2] !== '')) {
      const start = range[1] === '' ? Math.max(0, size - Number(range[2])) : Number(range[1])
      const end = range[1] === '' || range[2] === '' ? size - 1 : Math.min(Number(range[2]), size - 1)
      if (start > end || start >= size) {
        res.writeHead(416, { 'content-range': `bytes */${size}` })
        return void res.end()
      }
      res.writeHead(206, { 'content-type': type, 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 })
      return void createReadStream(file, { start, end }).pipe(res)
    }
    res.writeHead(200, { 'content-type': type, 'accept-ranges': 'bytes', 'content-length': size, 'cache-control': 'no-cache' })
    createReadStream(file).pipe(res)
  }

  function site(req: IncomingMessage, res: ServerResponse, path: string): void {
    const rel = normalize(decodeURIComponent(path)).replace(/^([/\\])+/, '')
    const file = join(o.siteRoot, rel)
    if (file.startsWith(o.siteRoot) && existsSync(file) && statSync(file).isFile()) return sendFile(req, res, file)
    const index = join(o.siteRoot, 'index.html')
    if (existsSync(index)) return sendFile(req, res, index)
    res.writeHead(404, { 'content-type': 'text/plain' })
    res.end('no site built: run the generate step first')
  }

  const server: Server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0] as string
    if (path.startsWith('/__control__/')) {
      void control(req, res, path)
      return
    }
    record(req, res, path)
    if (path.startsWith('/__data__/')) return sendData(req, res, path.slice('/__data__/'.length))
    if (PROXIED.some((re) => re.test(path))) return proxy(req, res)
    try {
      site(req, res, path)
    } catch {
      res.writeHead(400)
      res.end()
    }
  })

  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(o.port, '127.0.0.1', () => {
      resolve({
        port: (server.address() as { port: number }).port,
        requests,
        close: () =>
          new Promise<void>((done) => {
            server.closeAllConnections()
            server.close(() => done())
          }),
      })
    })
  })
}
