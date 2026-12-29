// Counting the requests each service receives during a check, without changing the fetch scripts. Python's urllib,
// the requests library and curl honour the https_proxy variable, so they are pointed at a small local proxy that
// counts each tunnel it opens by host (these clients open one connection per request) and passes the bytes through
// untouched (TLS runs end to end). Node's fetch ignores that variable unless told otherwise, so Node scripts are
// loaded with count-fetch.mjs, which counts each fetch by host. Neither changes what is asked or how.
import http from 'node:http'
import net from 'node:net'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const PRELOAD = path.join(path.dirname(fileURLToPath(import.meta.url)), 'count-fetch.mjs')

export function startCountingProxy() {
  const counts = {}
  const add = (host) => { counts[host] = (counts[host] || 0) + 1 }
  // Once a tunnel is open the http server no longer keeps its socket among its own connections, so they are kept here.
  const tunnels = new Set()
  const server = http.createServer((req, res) => {
    // Plain http through the proxy: forward the request as it is.
    let u
    try { u = new URL(req.url) } catch { res.writeHead(400).end(); return }
    add(u.hostname)
    const up = http.request({ host: u.hostname, port: u.port || 80, path: u.pathname + u.search, method: req.method, headers: req.headers }, (r) => {
      res.writeHead(r.statusCode, r.headers)
      r.pipe(res)
    })
    up.on('error', () => res.destroy())
    req.pipe(up)
  })
  server.on('connect', (req, sock, head) => {
    const [host, port] = req.url.split(':')
    add(host)
    const up = net.connect(Number(port) || 443, host, () => {
      sock.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if (head?.length) up.write(head)
      up.pipe(sock)
      sock.pipe(up)
    })
    for (const [s, other] of [[sock, up], [up, sock]]) {
      tunnels.add(s)
      s.on('error', () => other.destroy())
      s.on('close', () => { tunnels.delete(s); other.destroySoon() })
    }
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const url = `http://127.0.0.1:${server.address().port}`
      resolve({ url, counts: () => ({ ...counts }), close: () => new Promise((r) => {
        // A run once ended here, without a report and without a word: one connection never said it had closed. Nothing is
        // worth waiting for by now, so after two seconds the run goes on.
        const late = setTimeout(r, 2000)
        server.close(() => { clearTimeout(late); r() })
        for (const s of tunnels) s.destroy()
        server.closeAllConnections?.()
      }) })
    })
  })
}

/** Environment for a fetch command: the proxy for Python and curl, the counting preload for Node. */
export function countingEnv(proxyUrl, countFile) {
  return {
    https_proxy: proxyUrl, HTTPS_PROXY: proxyUrl, http_proxy: proxyUrl, HTTP_PROXY: proxyUrl, no_proxy: '127.0.0.1,localhost', NO_PROXY: '127.0.0.1,localhost',
    NODE_OPTIONS: `--import=${PRELOAD}`, CHECKER_COUNT_FILE: countFile,
  }
}

/** The Node counts written by count-fetch.mjs, summed by host. */
export function readNodeCounts(file) {
  const out = {}
  if (!fs.existsSync(file)) return out
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue
    for (const [h, n] of Object.entries(JSON.parse(line))) out[h] = (out[h] || 0) + n
  }
  return out
}

export const addCounts = (...all) => {
  const out = {}
  for (const c of all) for (const [h, n] of Object.entries(c || {})) out[h] = (out[h] || 0) + n
  return out
}
