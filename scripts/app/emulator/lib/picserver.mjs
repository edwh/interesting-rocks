// The picture host of the emulator scenarios: serves the repository's own credited photos (data/photos/...) over plain
// http on the loopback of this machine, which the phone reaches as 10.0.2.2. It keeps a log of every request so a
// scenario can say what the phone asked for. Only image files under the folder are served.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { join, normalize, extname, sep } from 'node:path'

const TYPES = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' }

/**
 * Starts the host. `port` 0 picks a free one. Returns { port, address, requests, setDown(bool), close() }. While down it
 * answers 503 to everything (the picture fetch fails with the host reachable but useless); to make the host
 * unreachable, close it.
 */
export async function startPicServer({ root, port = 0 }) {
  const requests = []
  let down = false
  const server = createServer(async (req, res) => {
    const path = (req.url ?? '/').split('?')[0] ?? '/'
    const entry = { path, userAgent: req.headers['user-agent'] ?? '', status: 0 }
    requests.push(entry)
    const finish = (status, headers = {}, body = '') => {
      entry.status = status
      res.writeHead(status, headers)
      res.end(body)
    }
    if (down) return finish(503)
    let decoded
    try {
      decoded = decodeURIComponent(path)
    } catch {
      return finish(404)
    }
    const file = normalize(join(root, decoded))
    const type = TYPES[extname(file).toLowerCase()]
    if (!file.startsWith(normalize(root) + sep) || type === undefined) return finish(404)
    try {
      const bytes = await readFile(file)
      finish(200, { 'content-type': type, 'content-length': String(bytes.length) }, bytes)
    } catch {
      finish(404)
    }
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })
  const addr = server.address()
  return {
    port: addr.port,
    address: addr.address,
    requests,
    setDown: (v) => void (down = v),
    close: () => new Promise((resolve) => server.close(() => resolve())),
  }
}
