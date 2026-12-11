// What the photo tests need besides the app (photos.md section 15, BE-PHOTO-01 to 05). No test code lives here.
// - Test pictures made at run time, never camera originals in git: a headless page draws a pattern on a canvas and encodes it
//   (JPEG or PNG), and the EXIF block a camera writes (GPS, Orientation) and a comment are spliced in here byte by byte.
// - The segments of a JPEG, to prove a served copy carries no metadata.
// - The server's public side as anyone sees it: a device registered straight with the server (E02), the place's list (E33)
//   and the public files (E35), on the server's own port so the host's request log is left to the app.
// Positions are made up near the place and never printed.
import type { Browser, Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { linksIn, mailTo } from './mail'
import { repoRoot } from './ports'

export interface TestImage {
  name: string
  mimeType: string
  buffer: Buffer
}

export interface DrawSpec {
  width: number
  height: number
  type: 'image/jpeg' | 'image/png'
}

/**
 * Draws the test pattern in a page of its own and returns the encoded bytes: eight coloured bands, a grid of diagonal lines,
 * the words "Interesting Rocks e2e", and a pure red square of a sixth of the short side at the top-left corner, so a
 * turned copy shows which way it was turned.
 */
export async function drawPattern(browser: Browser, spec: DrawSpec): Promise<Buffer> {
  const ctx = await browser.newContext()
  try {
    const page = await ctx.newPage()
    const b64 = await page.evaluate(async (s) => {
      const c = document.createElement('canvas')
      c.width = s.width
      c.height = s.height
      const g = c.getContext('2d') as CanvasRenderingContext2D
      const bands = ['#4a6741', '#8c7b5a', '#c2b280', '#5f7f99', '#9aa5ad', '#6b4f3a', '#a3b18a', '#3d5a6c']
      bands.forEach((col, i) => {
        g.fillStyle = col
        g.fillRect(0, (i * s.height) / bands.length, s.width, s.height / bands.length + 1)
      })
      g.strokeStyle = 'rgba(255,255,255,0.35)'
      g.lineWidth = 3
      for (let x = -s.height; x < s.width; x += 60) {
        g.beginPath()
        g.moveTo(x, 0)
        g.lineTo(x + s.height, s.height)
        g.stroke()
      }
      const sq = Math.round(Math.min(s.width, s.height) / 6)
      g.fillStyle = '#ff0000'
      g.fillRect(0, 0, sq, sq)
      g.fillStyle = '#ffffff'
      g.font = `bold ${Math.round(s.height / 12)}px sans-serif`
      g.textAlign = 'center'
      g.fillText('Interesting Rocks e2e', s.width / 2, s.height / 2)
      const blob = await new Promise<Blob>((ok, no) => c.toBlob((bl) => (bl ? ok(bl) : no(new Error('no blob'))), s.type, 0.9))
      const bytes = new Uint8Array(await blob.arrayBuffer())
      let bin = ''
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
      return btoa(bin)
    }, spec)
    return Buffer.from(b64, 'base64')
  } finally {
    await ctx.close()
  }
}

export interface ExifSpec {
  orientation?: number
  gps?: { lat: number; lon: number }
}

/** The APP1 body a camera writes: "Exif\0\0" and a big-endian TIFF with IFD0 (Orientation, the GPS pointer) and a GPS IFD. */
export function exifBody(o: ExifSpec): Buffer {
  const out: number[] = []
  const w16 = (v: number): void => void out.push((v >> 8) & 0xff, v & 0xff)
  const w32 = (v: number): void => void out.push((v >>> 24) & 0xff, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff)
  out.push(0x4d, 0x4d)
  w16(42)
  w32(8)
  const n0 = (o.orientation !== undefined ? 1 : 0) + (o.gps ? 1 : 0)
  const gpsIfd = 8 + 2 + n0 * 12 + 4
  w16(n0)
  if (o.orientation !== undefined) {
    w16(0x0112)
    w16(3)
    w32(1)
    w16(o.orientation)
    w16(0)
  }
  if (o.gps) {
    w16(0x8825)
    w16(4)
    w32(1)
    w32(gpsIfd)
  }
  w32(0)
  if (o.gps) {
    const data = gpsIfd + 2 + 4 * 12 + 4
    const ref = (tag: number, c: string): void => {
      w16(tag)
      w16(2)
      w32(2)
      out.push(c.charCodeAt(0), 0, 0, 0)
    }
    const rational = (tag: number, at: number): void => {
      w16(tag)
      w16(5)
      w32(3)
      w32(at)
    }
    w16(4)
    ref(1, o.gps.lat < 0 ? 'S' : 'N')
    rational(2, data)
    ref(3, o.gps.lon < 0 ? 'W' : 'E')
    rational(4, data + 24)
    w32(0)
    for (const v of [o.gps.lat, o.gps.lon]) {
      const a = Math.abs(v)
      const d = Math.floor(a)
      const m = Math.floor((a - d) * 60)
      const s = Math.round(((a - d) * 60 - m) * 60 * 10000)
      for (const [x, y] of [[d, 1], [m, 1], [s, 10000]] as const) {
        w32(x)
        w32(y)
      }
    }
  }
  return Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), Buffer.from(out)])
}

function segment(marker: number, body: Buffer): Buffer {
  const head = Buffer.from([0xff, marker, ((body.length + 2) >> 8) & 0xff, (body.length + 2) & 0xff])
  return Buffer.concat([head, body])
}

/** The JPEG with an EXIF block and, if given, a comment segment put in straight after its start marker. */
export function withMetadata(jpeg: Buffer, exif: ExifSpec, comment?: string): Buffer {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new Error('not a JPEG')
  const parts = [jpeg.subarray(0, 2), segment(0xe1, exifBody(exif))]
  if (comment !== undefined) parts.push(segment(0xfe, Buffer.from(comment, 'latin1')))
  parts.push(jpeg.subarray(2))
  return Buffer.concat(parts)
}

export interface TestImages {
  /** 1200 by 900, with a GPS position in its EXIF and a comment: a photo chosen from the phone. */
  gps: TestImage
  /** Stored 1200 by 900 with EXIF Orientation 6: upright it is 900 by 1200 with the red square at the top-right. */
  turned: TestImage
  /** 1200 by 900, a PNG. */
  png: TestImage
  /** 360 by 270: under the 400 px the app asks for. */
  small: TestImage
}

/** Every test picture, made once per call (a second or so). `near` is where the GPS one says it was taken. */
export async function makeTestImages(browser: Browser, near: { lat: number; lon: number }): Promise<TestImages> {
  const jpeg = await drawPattern(browser, { width: 1200, height: 900, type: 'image/jpeg' })
  const png = await drawPattern(browser, { width: 1200, height: 900, type: 'image/png' })
  const small = await drawPattern(browser, { width: 360, height: 270, type: 'image/jpeg' })
  const gpsPos = { lat: near.lat + 0.0002, lon: near.lon - 0.0002 }
  return {
    gps: { name: 'rock-gps.jpg', mimeType: 'image/jpeg', buffer: withMetadata(jpeg, { gps: gpsPos }, 'e2e comment that must not survive') },
    turned: { name: 'rock-turned.jpg', mimeType: 'image/jpeg', buffer: withMetadata(jpeg, { orientation: 6 }) },
    png: { name: 'rock.png', mimeType: 'image/png', buffer: png },
    small: { name: 'rock-small.jpg', mimeType: 'image/jpeg', buffer: small },
  }
}

export interface JpegShape {
  /** Every marker before the image data, as two hex digits, in order ("D8", "DB", "C0", ...). */
  markers: string[]
  width: number
  height: number
}

/** Walks a JPEG's segments up to the start of scan. Throws when it is not a JPEG. */
export function jpegShape(b: Buffer): JpegShape {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) throw new Error('not a JPEG: it does not start FF D8')
  const markers = ['D8']
  let width = 0
  let height = 0
  let i = 2
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) throw new Error(`no marker at byte ${i}`)
    const m = b[i + 1] as number
    if (m === 0xff) {
      i += 1
      continue
    }
    markers.push(m.toString(16).toUpperCase().padStart(2, '0'))
    if (m === 0xda || m === 0xd9) break
    const len = b.readUInt16BE(i + 2)
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      height = b.readUInt16BE(i + 5)
      width = b.readUInt16BE(i + 7)
    }
    i += 2 + len
  }
  return { markers, width, height }
}

/** The metadata segments a public copy must not hold: every APPn (EXIF and XMP are APP1, IPTC is APP13) and comments. */
export const metadataMarkers = (s: JpegShape): string[] => s.markers.filter((m) => /^E[0-9A-F]$/.test(m) || m === 'FE')

/** The colour of one pixel of a picture, decoded by the browser as it is stored (no EXIF turning). */
export async function pixelAt(page: Page, picture: Buffer, x: number, y: number): Promise<[number, number, number]> {
  return page.evaluate(
    async ({ b64, px, py }) => {
      const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0))
      const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }), { imageOrientation: 'none' })
      const c = document.createElement('canvas')
      c.width = bmp.width
      c.height = bmp.height
      const g = c.getContext('2d') as CanvasRenderingContext2D
      g.drawImage(bmp, 0, 0)
      const d = g.getImageData(px, py, 1, 1).data
      return [d[0], d[1], d[2]] as [number, number, number]
    },
    { b64: picture.toString('base64'), px: x, py: y },
  )
}

const serverBase = (): string => `http://127.0.0.1:${process.env.IR_PORT_SERVER}`

/** A device registered with the server as an app would (E02), for the calls anyone's phone makes. Returns its token. */
export async function registerDevice(): Promise<string> {
  const version = readFileSync(join(repoRoot(), 'VERSION'), 'utf8').trim()
  const r = await fetch(`${serverBase()}/v1/devices`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ platform: 'test', appVersion: version }),
  })
  if (r.status !== 201) throw new Error(`registering a device: ${r.status} ${await r.text()}`)
  return ((await r.json()) as { token: string }).token
}

/**
 * A device registered with the server and signed in to the account of `email`, as an app would do it without a screen:
 * it asks for the link (E04), the server's mail is read from the run's mail folder, and the device approves the link
 * itself (E06). For reports that count towards hiding an item, which need phones signed in to different accounts
 * (decision I-58). Returns the device's token.
 */
export async function signedInDevice(email: string): Promise<string> {
  const token = await registerDevice()
  const dir = process.env.IR_MAIL_DIR ?? ''
  const before = mailTo(dir, email).length
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
  const start = await fetch(`${serverBase()}/v1/auth/start`, { method: 'POST', headers, body: JSON.stringify({ email }) })
  if (start.status !== 200) throw new Error(`asking for a sign-in link: ${start.status} ${await start.text()}`)
  await start.arrayBuffer()
  let link = ''
  for (let i = 0; i < 50 && link === ''; i++) {
    const mail = mailTo(dir, email)[before]
    const found = mail ? linksIn(mail).find((l) => new URL(l).pathname.replace(/\/$/, '') === '/signin') : undefined
    link = found ? (new URL(found).searchParams.get('t') ?? '') : ''
    if (link === '') await new Promise((r) => setTimeout(r, 100))
  }
  if (link === '') throw new Error('no sign-in link arrived in the mail folder')
  const ok = await fetch(`${serverBase()}/v1/auth/approve`, { method: 'POST', headers, body: JSON.stringify({ link }) })
  const answer = (await ok.json().catch(() => null)) as { signedIn?: boolean } | null
  if (ok.status !== 200 || answer?.signedIn !== true) throw new Error(`approving the sign-in link: ${ok.status}`)
  return token
}

export interface PublicPhoto {
  key: string
  url: string
  thumbUrl: string
  w: number
  h: number
  credit: string
  licence: string
  takenDay: string
  author: string
  [other: string]: unknown
}

/** The place's photos as any phone gets them (E33). */
export async function placePhotos(token: string, placeId: string): Promise<PublicPhoto[]> {
  const r = await fetch(`${serverBase()}/v1/places/${encodeURIComponent(placeId)}/photos`, { headers: { authorization: `Bearer ${token}` } })
  if (r.status !== 200) throw new Error(`the place's photos: ${r.status} ${await r.text()}`)
  return ((await r.json()) as { photos: PublicPhoto[] }).photos
}

/** A report of a photo from a phone (E34), signed out: the device's token only. Returns the status. */
export async function flagPhoto(token: string, key: string, reason: string): Promise<number> {
  const r = await fetch(`${serverBase()}/v1/photos/${encodeURIComponent(key)}/flags`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ reason }),
  })
  await r.arrayBuffer()
  return r.status
}

/** The public address of a copy (E35), as the server builds it on its public address (here the host, which proxies it). */
export const publicUrl = (key: string, size: 'd' | 't'): string => `http://127.0.0.1:${process.env.IR_PORT_WEB}/photos/${key}-${size}.jpg`

/** A public file (E35) fetched as anyone would, signed out: its status, type and bytes. */
export async function publicFile(url: string): Promise<{ status: number; type: string; body: Buffer }> {
  const r = await fetch(url)
  return { status: r.status, type: r.headers.get('content-type') ?? '', body: Buffer.from(await r.arrayBuffer()) }
}

let catalogue: Record<string, string> | null = null

/** A text of the app's catalogue (core/text/en-GB.json) with its {parameters} filled, so a test reads the words the app shows. */
export function words(key: string, params: Record<string, string | number> = {}): string {
  catalogue ??= JSON.parse(readFileSync(join(repoRoot(), 'core', 'text', 'en-GB.json'), 'utf8')) as Record<string, string>
  const raw = catalogue[key]
  if (typeof raw !== 'string') throw new Error(`no text ${key} in the catalogue`)
  return raw.replace(/\{(\w+)\}/g, (all, name: string) => (name in params ? String(params[name]) : all))
}
