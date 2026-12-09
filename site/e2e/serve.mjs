// Serves the generated site the way the web server will: a file if there is one, a directory's index.html, and
// 404.html with a 404 status for anything else. Ports 7480 to 7489 only.
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(process.env.SITE_ROOT || join(fileURLToPath(new URL('..', import.meta.url)), '.output', 'public'))
const port = Number(process.env.PORT || 7480)
if (port < 7480 || port > 7489) throw new Error(`port ${port} is outside 7480 to 7489`)
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
}
const isFile = async (p) => (await stat(p).catch(() => null))?.isFile()

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x')
  const path = normalize(decodeURIComponent(url.pathname))
  let file = resolve(join(root, path))
  let status = 200
  if (file !== root && !file.startsWith(root + sep)) {
    res.statusCode = 400
    return res.end('bad path')
  }
  if (!(await isFile(file))) {
    const idx = join(file, 'index.html')
    if (!extname(path) && (await isFile(idx))) {
      // like the web server: a directory without its trailing slash is sent to the slash
      if (!path.endsWith('/')) {
        res.statusCode = 308
        res.setHeader('location', path + '/' + url.search)
        return res.end()
      }
      file = idx
    } else if (path.endsWith('/') && (await isFile(idx))) {
      file = idx
    } else {
      file = join(root, '404.html')
      status = 404
    }
  }
  res.statusCode = status
  res.setHeader('content-type', types[extname(file)] || 'application/octet-stream')
  createReadStream(file).pipe(res)
}).listen(port, '127.0.0.1', () => console.log(`site on http://127.0.0.1:${port}/`))
