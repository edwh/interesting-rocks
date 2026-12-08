// Dependency-free static server for the generated site. /v1/ is proxied to the Go server.
// Usage: node e2e/serve.mjs <web port> <go port>
import { createServer, request } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'

const root = join(process.cwd(), '.output/public')
const port = Number(process.argv[2] || 7410)
const goPort = Number(process.argv[3] || 7411)
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
}

function proxy(req, res) {
  const up = request(
    { host: '127.0.0.1', port: goPort, path: req.url, method: req.method, headers: { ...req.headers, host: `127.0.0.1:${goPort}` } },
    (r) => {
      res.writeHead(r.statusCode || 502, r.headers)
      r.pipe(res)
    },
  )
  up.on('error', () => {
    res.writeHead(502, { 'content-type': 'application/json' })
    res.end('{"error":"server not reachable"}')
  })
  req.pipe(up)
}

createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://x').pathname
  if (pathname.startsWith('/v1/')) return proxy(req, res)
  const p = normalize(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, '')
  let f = join(root, p)
  try {
    if ((await stat(f)).isDirectory()) f = join(f, 'index.html')
  } catch {
    f = join(root, 'index.html') // single-page app: unknown paths get the shell
  }
  try {
    res.writeHead(200, { 'content-type': types[extname(f)] || 'application/octet-stream' })
    res.end(await readFile(f))
  } catch {
    res.writeHead(404)
    res.end()
  }
}).listen(port, '127.0.0.1')
