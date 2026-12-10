// The page inside the app's WebView, for the photo scenarios (EM-PHOTO-01 to 04). UI Automator cannot read a WebView, and
// the Log a visit sheet has no debug command (a photo must go through the same buttons a person taps), so these scenarios
// attach to the debug build's WebView over its DevTools socket (webContentsDebuggingEnabled is on in debug builds only,
// capacitor.config.ts): `adb -s emulator-5580 forward` of a port of this machine (7471, the range 7470 to 7479 is this
// harness's) to the socket `webview_devtools_remote_<pid>`, then the Chrome DevTools Protocol over a WebSocket. It is used to
// FIND an element (by its data-testid) and to READ the page's text; every tap is a real touch, `adb shell input tap` at
// the element's place on the screen, so Android delivers it as a person's finger would. Decided 10 December 2026
// (testing.md 5.3, the photo scenarios; it settles OI-ARCH-08 for these scenarios only).
import { adb, sh, until } from './emu.mjs'

export const DEVTOOLS_PORT = 7471

let forwarded = false

/** Forwards the port to the app's WebView socket; returns the socket name. */
async function forward(appPid) {
  const name = await until('the WebView\'s DevTools socket', () => {
    const lines = sh('cat /proc/net/unix', { allowFail: true }).split('\n')
    const hit = lines.map((l) => /@(webview_devtools_remote_(\d+))/.exec(l)).find((m) => m && (appPid === undefined || m[2] === String(appPid)))
    return hit ? hit[1] : null
  }, { timeoutMs: 30_000, everyMs: 500 })
  adb(['forward', `tcp:${DEVTOOLS_PORT}`, `localabstract:${name}`])
  forwarded = true
  return name
}

/** Takes the forward away again (call in a finally). */
export function unforward() {
  if (!forwarded) return
  adb(['forward', '--remove', `tcp:${DEVTOOLS_PORT}`], { allowFail: true })
  forwarded = false
}

/**
 * Attaches to the app's page. Returns { eval(expression) (the value, awaited), close() }. `appPid`: the app's process, so a
 * WebView of another app is never taken.
 */
export async function attach(appPid) {
  await forward(appPid)
  const target = await until('the app\'s page in the DevTools list', async () => {
    const list = await (await fetch(`http://127.0.0.1:${DEVTOOLS_PORT}/json/list`)).json()
    return list.find((t) => t.type === 'page' && /^https:\/\/localhost\//.test(t.url)) ?? null
  }, { timeoutMs: 30_000, everyMs: 500 })
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.onopen = resolve
    ws.onerror = () => reject(new Error('could not open the DevTools WebSocket'))
  })
  let next = 1
  const waiting = new Map()
  ws.onmessage = (ev) => {
    const msg = JSON.parse(String(ev.data))
    const w = waiting.get(msg.id)
    if (!w) return
    waiting.delete(msg.id)
    if (msg.error) w.reject(new Error(msg.error.message))
    else w.resolve(msg.result)
  }
  const call = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = next++
      const t = setTimeout(() => {
        waiting.delete(id)
        reject(new Error(`DevTools ${method} did not answer`))
      }, 30_000)
      waiting.set(id, { resolve: (v) => (clearTimeout(t), resolve(v)), reject: (e) => (clearTimeout(t), reject(e)) })
      ws.send(JSON.stringify({ id, method, params }))
    })
  return {
    async eval(expression) {
      const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
      if (r.exceptionDetails) throw new Error(`the page threw: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`)
      return r.result.value
    },
    close() {
      try {
        ws.close()
      } catch {
        // gone already
      }
    },
  }
}

const q = (testid) => JSON.stringify(`[data-testid="${testid}"]`)

/** The WebView's bounds on the screen, from UI Automator (the page sits below the status bar). */
function webViewBounds() {
  adb(['shell', 'uiautomator', 'dump', '/sdcard/ir-ui.xml'], { allowFail: true })
  const xml = adb(['shell', 'cat', '/sdcard/ir-ui.xml'], { allowFail: true })
  const m = /class="android\.webkit\.WebView"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(xml)
  return m ? m.slice(1, 5).map(Number) : null
}

/** The text of every element with this data-testid, in order (an empty list when there is none). */
export const texts = (page, testid) => page.eval(`[...document.querySelectorAll(${q(testid)})].map((e) => e.innerText.trim())`)

/** How many elements with this data-testid are on the page (visible or not). */
export const count = (page, testid) => page.eval(`document.querySelectorAll(${q(testid)}).length`)

/**
 * Taps the `index`th element with this data-testid with a real touch: scrolled into view, then `input tap` at its centre on
 * the screen. Waits for it to exist and be enabled. Returns where it tapped.
 */
export async function tapTestId(page, testid, { index = 0, timeoutMs = 20_000 } = {}) {
  const rect = await until(`the element ${testid} on the page`, () =>
    page.eval(`(() => {
      const el = document.querySelectorAll(${q(testid)})[${index}]
      if (!el || el.disabled) return null
      el.scrollIntoView({ block: 'center', inline: 'center' })
      const r = el.getBoundingClientRect()
      if (r.width === 0 || r.height === 0) return null
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, dpr: window.devicePixelRatio, vw: window.innerWidth }
    })()`), { timeoutMs, everyMs: 400 })
  // Let a smooth scroll finish: the place must be the same twice in a row.
  const settled = await until(`the element ${testid} to stop moving`, async () => {
    const r2 = await page.eval(`(() => { const r = document.querySelectorAll(${q(testid)})[${index}].getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
    const same = Math.abs(r2.x - rect.x) < 1 && Math.abs(r2.y - rect.y) < 1
    rect.x = r2.x
    rect.y = r2.y
    return same ? r2 : null
  }, { timeoutMs: 5_000, everyMs: 250 })
  const wv = webViewBounds()
  if (wv === null) throw new Error('UI Automator shows no WebView on the screen')
  const scale = (wv[2] - wv[0]) / rect.vw
  const x = Math.round(wv[0] + settled.x * scale)
  const y = Math.round(wv[1] + settled.y * scale)
  adb(['shell', 'input', 'tap', String(x), String(y)])
  return { x, y }
}
