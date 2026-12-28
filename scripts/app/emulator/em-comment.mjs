#!/usr/bin/env node
// EM-COMMENT-01 to 03 (comments.md section 8, build step 8): comments from people, on a real Android system with the full
// place data, at the test server with comments on.
//   01  Signed in as an ordinary account (the store reviewer's comments are never checked or shown, comments.md 4.2): a
//       place's card opened from the list, "Add a comment", the agreement with the name typed on the phone's keyboard, the
//       form with the keyboard up (what is above it is measured and a screenshot kept), a comment of two lines typed with
//       the keyboard, an apostrophe and a line break included; Send: the comment at the top of the card's section, marked,
//       the row in My reports' Comments tab, the server's row exactly as typed. Then the reviewer accepts it on the server's
//       review page, and on a fresh phone signed out (another person's) the card shows it with its byline and "Report this
//       comment"; a report sent from there reaches the server. The card's Comments section is timed.
//   02  Network off: a comment is kept and shown waiting to send; the app killed and started again: still there; network
//       on: sent once.
//   03  A comment saved first; then the layer open with words typed (enough to show the counter, the keyboard measured
//       again): Back asks before throwing them away; the app killed with the layer open: on the next start nothing
//       half-made is left and the saved comment remains. With the system font at 130 % the form is measured once more.
//
// The page is read through the debug WebView's DevTools socket and tapped with real touches (lib/webview.mjs); the sign-in
// link and the review page are used from this machine as a person would use them in a browser.
//
//   node scripts/app/emulator/em-comment.mjs        prints PASSED or FAILED for each (IR_ONLY=EM-COMMENT-02 for one)
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { APP_ID, OUT, adb, appPid, closeLayers, deviceNowMs, forceStop, launch, netOff, netOn, record, scenario, sendLink, sh, screenshot, until, waitReady } from './lib/emu.mjs'
import { REVIEW_EMAIL, TEST_SERVER, debugLink, diagnose, dumpState, freshApp } from './lib/alerts.mjs'
import { uploadsInLog, words } from './lib/photos.mjs'
import { PHOTO_REVIEWER, TEST_SERVER_PORT, serverFiles, startTestServer } from './lib/testserver.mjs'
import { attach, count, tapTestId, texts, unforward } from './lib/webview.mjs'

/** An ordinary account (invented; the server only writes its mail to a file). */
const WRITER = 'emulator.commenter@example.invalid'
const CREDIT = 'Emulator Commenter'
const PLACES = { first: 'geo-5346397', offline: 'wd-q1055469', killed: 'angel-of-the-north' }

// ---- the test server -------------------------------------------------------------------------------------------------
let own = null
if (!process.env.IR_TEST_SERVER_STATE) {
  own = await startTestServer({ port: TEST_SERVER_PORT, reviewEmail: REVIEW_EMAIL })
  console.log(`  started the test server with comments on at ${own.url} (log ${own.log})`)
}
const STATE = process.env.IR_TEST_SERVER_STATE ?? own.stateDir
const LOG = process.env.IR_TEST_SERVER_LOG ?? own?.log ?? join(OUT, 'test-server.log')
const HOST = `http://127.0.0.1:${TEST_SERVER_PORT}`
const { db: DB } = serverFiles(STATE)
const OUTBOX = join(STATE, 'outbox')

function sql(query) {
  const r = spawnSync('sqlite3', ['-json', '-cmd', '.timeout 10000', DB, query], { encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`reading the test server failed: ${r.stderr.trim()}`)
  return r.stdout.trim() === '' ? [] : JSON.parse(r.stdout)
}
const serverComments = () => sql('SELECT id, key, state, place_id AS placeId, body, credit, day FROM comments ORDER BY seq')
const serverFlags = (key) => sql(`SELECT f.reason, f.state, length(ifnull(f.note,'')) AS noteLen FROM comment_flags f JOIN comments c ON c.seq = f.comment_seq WHERE c.key = '${key}'`)

/** The mails the server wrote to one address, oldest first: { subject, text }. */
function mailTo(to) {
  if (!existsSync(OUTBOX)) return []
  return readdirSync(OUTBOX)
    .filter((n) => /^\d+-\d+\.json$/.test(n))
    .sort((a, b) => Number(a.split('-')[1].split('.')[0]) - Number(b.split('-')[1].split('.')[0]))
    .map((n) => { try { return JSON.parse(readFileSync(join(OUTBOX, n), 'utf8')) } catch { return null } })
    .filter((m) => m && m.to?.toLowerCase() === to)
}

// ---- people ------------------------------------------------------------------------------------------------------------

/** The app pointed at the test server (read at start, so the app is started again). */
async function pointAtServer() {
  debugLink('settings', { server: TEST_SERVER })
  const host = new URL(TEST_SERVER).host
  await until('the server address to be saved', () => sh(`run-as ${APP_ID} cat shared_prefs/CapacitorStorage.xml`, { allowFail: true }).includes(host), { timeoutMs: 15_000, everyMs: 500 })
  forceStop()
  const again = launch()
  await waitReady(again.since)
  await closeLayers()
}

/**
 * Signs the app in as an ordinary account the way a person does: the sign-in screen's Send (the debug command signin), then
 * the link in the mail opened elsewhere (its approval, E06, from this machine). Returns when the app is signed in.
 */
async function signInAs(email) {
  await pointAtServer()
  const before = mailTo(email).length
  debugLink('signin', { email })
  const mail = await until(`the sign-in mail to ${email.split('@')[0]}`, () => mailTo(email)[before] ?? null, { timeoutMs: 30_000, everyMs: 500 })
  const t = /\/signin\?t=([A-Za-z0-9_-]+)/.exec(mail.text)?.[1]
  if (!t) throw new Error('the sign-in mail holds no link')
  const res = await fetch(`${HOST}/v1/auth/approve`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ link: t }) })
  if (!res.ok) throw new Error(`approving the link: ${res.status}`)
  await until('the app signed in', async () => (await dumpState()).meta.can_mark_visited === '1', { timeoutMs: 60_000, everyMs: 1000 })
}

/** The reviewer on the server's review pages, signed in by their mail: returns a cookie header. Kept for the run. */
let reviewCookie = null
async function reviewer() {
  if (reviewCookie) return reviewCookie
  const before = mailTo(PHOTO_REVIEWER).length
  await fetch(`${HOST}/review/signin`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `email=${encodeURIComponent(PHOTO_REVIEWER)}`, redirect: 'manual' })
  const mail = await until('the review sign-in mail', () => mailTo(PHOTO_REVIEWER)[before] ?? null, { timeoutMs: 30_000, everyMs: 500 })
  const t = /\/review\/session\?t=([A-Za-z0-9_-]+)/.exec(mail.text)?.[1]
  const res = await fetch(`${HOST}/review/session`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `t=${t}`, redirect: 'manual' })
  const set = res.headers.getSetCookie?.() ?? []
  reviewCookie = set.map((c) => c.split(';')[0]).join('; ')
  if (!reviewCookie) throw new Error(`the review session was not given (${res.status})`)
  return reviewCookie
}

/** On the review page's Comments tab: the comment with this key accepted with its own form (Accept). */
async function acceptOnReviewPage(key) {
  const cookie = await reviewer()
  const page = await (await fetch(`${HOST}/review/comments`, { headers: { cookie } })).text()
  const forms = [...page.matchAll(/<form[^>]*action="\/review\/comments\/decide"[^>]*>([\s\S]*?)<\/form>/g)].map((m) => m[1])
  const form = forms.find((f) => f.includes(`value="${key}"`) && /value="accept"/.test(f))
  if (!form) throw new Error(`the review page shows no Accept for the comment (${forms.length} decision forms)`)
  const fields = Object.fromEntries([...form.matchAll(/<input[^>]*type="hidden"[^>]*name="([^"]+)"[^>]*value="([^"]*)"/g)].map((m) => [m[1], m[2]]))
  const button = /<button[^>]*name="([^"]+)"[^>]*value="accept"/.exec(form)
  if (button) fields[button[1]] = 'accept'
  const body = new URLSearchParams(fields).toString()
  const res = await fetch(`${HOST}/review/comments/decide`, { method: 'POST', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' }, body, redirect: 'manual' })
  if (res.status >= 400) throw new Error(`the review page's Accept answered ${res.status}`)
}

// ---- the page --------------------------------------------------------------------------------------------------------

const exists = (page, testid) => page.eval(`!!document.querySelector('[data-testid="${testid}"]')`)
const waitFor = (page, testid, what, timeoutMs = 20_000) => until(what ?? testid, () => exists(page, testid), { timeoutMs, everyMs: 200 })

/** The card of a place, opened from the list: the map moved there by its link, the card closed, the List, its row. */
async function openFromList(page, placeId) {
  sendLink(`interestingrocks://place/${placeId}`)
  await waitFor(page, `card-${placeId}`, 'the card from the link')
  await closeLayers()
  await tapTestId(page, 'map-list')
  await waitFor(page, `place-row-${placeId}`, 'the place in the list', 30_000)
  const t0 = Date.now()
  await tapTestId(page, `place-row-${placeId}`)
  return sectionTimes(page, placeId, t0)
}

/** The card by its link; returns the section's times. */
async function openCard(page, placeId) {
  const t0 = Date.now()
  sendLink(`interestingrocks://place/${placeId}`)
  return sectionTimes(page, placeId, t0)
}

/** From t0 (a tap or a link): when the card is there, when its Comments section is, and when it holds its answer. */
async function sectionTimes(page, placeId, t0) {
  await until('the card', () => exists(page, `card-${placeId}`), { timeoutMs: 30_000, everyMs: 50 })
  const card = Date.now() - t0
  // A place with no comments has no Comments section (ux.md S-08): none within a few seconds is an answer too.
  const mode = await until('the section\'s answer', () => page.eval(`(() => { if (document.querySelector('[data-testid="comments-loading"]')) return null; for (const k of ['comments-failed', 'comments-offline']) if (document.querySelector('[data-testid="' + k + '"]')) return k; return document.querySelector('[data-testid="comment"]') ? 'comments' : null })()`), { timeoutMs: 6_000, everyMs: 50 }).catch(() => 'none')
  const section = Date.now() - t0
  return { card, section, answered: Date.now() - t0, mode }
}

/** The items of the card's section: [{ id, state, text, byline, report, remove }]. */
const items = (page) => page.eval(`[...document.querySelectorAll('[data-testid="card-comments"] [data-testid="comment"]')].map((e) => ({ id: e.dataset.commentId, state: e.dataset.state ?? null, text: e.querySelector('[data-testid="comment-text"]')?.textContent ?? '', byline: e.querySelector('[data-testid="comment-byline"]')?.innerText ?? '', report: !!e.querySelector('[data-testid="comment-report"]'), remove: !!e.querySelector('[data-testid="comment-remove"]'), stateWord: e.querySelector('[data-testid="comment-state"]')?.innerText ?? '' }))`)

/** The comment's box, in the visit flow from the open card: Mark as visited, or on a visited place the way back into it. */
async function openForm(page) {
  await tapTestId(page, (await exists(page, 'card-visit-mark')) ? 'card-visit-mark' : 'card-visit-more')
  await waitFor(page, 'comment-add-text', 'the comment\'s box')
}

/**
 * Types into a field with the phone's keyboard: each piece is a string (typed with `input text`) or a key code (pressed:
 * 75 is the apostrophe, 66 Enter, which makes a new line in a multi-line field).
 */
async function typeKeys(page, testid, pieces) {
  await tapTestId(page, testid)
  for (const p of pieces) {
    if (typeof p === 'number') adb(['shell', 'input', 'keyevent', String(p)])
    else adb(['shell', 'input', 'text', p.replace(/ /g, '%s')])
  }
}

/** Where the keyboard is: the top of the input method's window on the screen, or null when it is not shown. */
function keyboardTop() {
  const shown = /mInputShown=true/.test(sh('dumpsys input_method | grep mInputShown', { allowFail: true }))
  if (!shown) return null
  const text = sh('dumpsys window windows', { allowFail: true, timeout: 30_000 })
  const at = text.search(/Window\{[^}]*InputMethod\}:/)
  if (at < 0) return null
  // The keyboard's window covers the screen; its touchable region is the keys themselves.
  const region = /touchable region=SkRegion\(\((\d+),(\d+),(\d+),(\d+)\)\)/.exec(text.slice(at, at + 8000))
  return region ? Number(region[2]) : null
}

/**
 * With the keyboard up: for each element, whether it is on the screen above the keyboard as it stands (not scrolled), and
 * the page's height then. Saves a screenshot. Returns { kbTop, innerHeight, rows: [{ testid, visible, bottom }] }.
 */
async function keyboardCheck(page, name, testids) {
  const kbTop = await until('the keyboard', () => keyboardTop(), { timeoutMs: 15_000, everyMs: 500 })
  await new Promise((r) => setTimeout(r, 800)) // the layout follows the keyboard's arrival
  const adbXml = (adb(['shell', 'uiautomator', 'dump', '/sdcard/ir-ui.xml'], { allowFail: true }), adb(['shell', 'cat', '/sdcard/ir-ui.xml'], { allowFail: true }))
  const wv = /class="android\.webkit\.WebView"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(adbXml)?.slice(1, 5).map(Number)
  const info = await page.eval(`(() => ({ vw: window.innerWidth, h: window.innerHeight, rows: ${JSON.stringify(testids)}.map((t) => { const e = document.querySelector('[data-testid="' + t + '"]'); if (!e) return { testid: t, missing: true }; const r = e.getBoundingClientRect(); return { testid: t, top: r.top, bottom: r.bottom } }) }))()`)
  const scale = wv ? (wv[2] - wv[0]) / info.vw : 1
  const rows = info.rows.map((r) => {
    if (r.missing) return { testid: r.testid, visible: false, why: 'not on the page' }
    const top = Math.round((wv?.[1] ?? 0) + r.top * scale)
    const bottom = Math.round((wv?.[1] ?? 0) + r.bottom * scale)
    return { testid: r.testid, top, bottom, visible: r.top >= 0 && bottom <= kbTop }
  })
  const shot = screenshot(join(OUT, `${name}.png`))
  return { kbTop, webViewBottom: wv?.[3] ?? null, innerHeight: info.h, rows, shot }
}
const kbLine = (k) => `keyboard from y ${k.kbTop} (the WebView ends at ${k.webViewBottom}; the page is ${k.innerHeight} px high): ${k.rows.map((r) => `${r.testid.replace('comment-add-', '')} ${r.visible ? 'above it' : r.why ?? `BELOW or under it (y ${r.top} to ${r.bottom})`}`).join(', ')}; screenshot ${k.shot}`

/** The comment typed in 01: two lines, an apostrophe, as the keyboard sends them. */
const TWO_LINES = ['The gate', 75, 's stiff but the path is clear.', 66, 'Bring boots after rain.']
const TWO_LINES_TEXT = "The gate's stiff but the path is clear.\nBring boots after rain."

/**
 * Next, the agreement the first time (the name typed on the keyboard), what the flow says of the comment, and Skip out of its
 * second step onto the card: returns what was said and the new own item.
 */
async function send(page, note) {
  const before = new Set((await items(page).catch(() => [])).map((i) => i.id))
  await tapTestId(page, 'visit-next')
  const first = await until('the agreement or the next step', async () => ((await exists(page, 'comment-agree-yes')) ? 'agree' : (await exists(page, 'visit-comment-saved')) ? 'saved' : null), { timeoutMs: 20_000, everyMs: 250 })
  if (first === 'agree') {
    await typeKeys(page, 'comment-agree-name', [CREDIT])
    await until('the name typed', async () => (await page.eval(`document.querySelector('[data-testid="comment-agree-name"]').value`)) === CREDIT, { timeoutMs: 10_000, everyMs: 300 })
    await tapTestId(page, 'comment-agree-yes')
    note?.(`the agreement came first; "${CREDIT}" typed with the phone's keyboard, then "I agree"`)
  }
  await waitFor(page, 'visit-comment-saved', 'the comment to be saved')
  const toast = (await texts(page, 'visit-comment-saved'))[0]?.trim() ?? null
  await tapTestId(page, 'log-skip')
  await until('the flow to close', async () => !(await exists(page, 'layer-log')), { timeoutMs: 20_000, everyMs: 200 })
  const mine = await until('the comment in the card\'s section', async () => (await items(page)).find((i) => !before.has(i.id) && i.remove) ?? null, { timeoutMs: 20_000, everyMs: 200 })
  return { toast, mine, first: (await items(page))[0] }
}

/** The phone's own rows (user database migration 7). */
function phoneComments() {
  const out = sh(`run-as ${APP_ID} sqlite3 -cmd '.timeout 10000' -separator '|' databases/meSQLite.db "SELECT client_id, state, place_id FROM my_comments ORDER BY created_at"`, { allowFail: true }).trim()
  return out === '' ? [] : out.split('\n').map((l) => { const [clientId, state, placeId] = l.split('|'); return { clientId, state, placeId } })
}

async function withWriter(fn) {
  let page = null
  try {
    await freshApp({ explore: false, settings: null, high: false })
    await signInAs(WRITER)
    page = await attach(appPid())
    return await fn(page)
  } finally {
    page?.close()
    unforward()
  }
}

const run = (id, title, body, o = {}) => scenario(id, title, async (note) => {
  const notes = []
  await body((t) => {
    notes.push(t)
    note(t)
  })
  record(id.toLowerCase(), { notes })
}, { onFail: diagnose, ...o })

// ---- the scenarios ---------------------------------------------------------------------------------------------------

await run('EM-COMMENT-01', 'a comment typed with the phone\'s keyboard above which the form stays, sent, waiting on the card and in My reports, on the server as typed; accepted, another phone sees it credited and reports it [REQ-22]', async (note) => {
  let key = null
  let fromListTimes = null
  const placeId = PLACES.first
  await withWriter(async (page) => {
    note(`signed in as an ordinary account at ${TEST_SERVER} (sign-in mail approved from this machine)`)
    const opened = await openFromList(page, placeId)
    fromListTimes = opened
    note(`the card opened from the list: card ${opened.card} ms, Comments section ${opened.section} ms, its answer (${opened.mode}) ${opened.answered} ms after the tap`)
    await openForm(page)
    await typeKeys(page, 'comment-add-text', TWO_LINES)
    const typed = await until('the comment typed', async () => {
      const v = await page.eval(`document.querySelector('[data-testid="comment-add-text"]').value`)
      return v === TWO_LINES_TEXT ? v : null
    }, { timeoutMs: 15_000, everyMs: 300 }).catch(async () => { throw new Error(`the field holds ${JSON.stringify(await page.eval(`document.querySelector('[data-testid="comment-add-text"]').value`))}`) })
    void typed
    const kb = await keyboardCheck(page, 'comment-keyboard', ['comment-add-text', 'comment-add-public', 'visit-next'])
    note(`two lines typed with the keyboard, the apostrophe and the line break as typed; ${kbLine(kb)}`)
    if (!kb.rows.find((r) => r.testid === 'comment-add-text').visible) throw new Error('the text field is under the keyboard')
    const sent = await send(page, note)
    note(`Send: ${sent.toast ? `"${sent.toast}"` : 'no snackbar seen'}; the section's first item is the comment (${sent.first.id === sent.mine.id ? 'yes' : 'NO'}): "${sent.mine.stateWord}", text as typed (${sent.mine.text === TWO_LINES_TEXT ? 'yes' : 'NO'})`)
    if (sent.first.id !== sent.mine.id || sent.mine.text !== TWO_LINES_TEXT) throw new Error(`the section: ${JSON.stringify(await items(page))}`)
    const row = await until('the comment on the test server', () => serverComments().find((c) => c.id === sent.mine.id) ?? null, { timeoutMs: 60_000, everyMs: 1000 })
    if (row.body !== TWO_LINES_TEXT || row.credit !== CREDIT || row.state !== 'pending' || row.placeId !== placeId) throw new Error(`the server's row: ${JSON.stringify({ ...row, body: JSON.stringify(row.body) })}`)
    key = row.key
    note(`the server's row: pending, on ${row.placeId}, credited "${row.credit}", its text exactly as typed (two lines, the apostrophe kept)`)
    const waiting = await until('the state "Waiting to be checked"', async () => ((await items(page))[0]?.stateWord === words('comment.state.pending') ? true : null), { timeoutMs: 30_000, everyMs: 500 }).catch(() => false)
    note(`on the card it then says "${(await items(page))[0]?.stateWord}"${waiting ? '' : ' (not yet "Waiting to be checked")'}`)
    // My reports, the Comments tab.
    await closeLayers()
    await tapTestId(page, 'map-menu')
    await tapTestId(page, 'menu-reports')
    await tapTestId(page, 'reports-tab-comments')
    const mineRows = await until('the row in My reports', async () => ((await count(page, 'my-comment')) > 0 ? texts(page, 'my-comment') : null), { timeoutMs: 20_000, everyMs: 300 })
    note(`My reports, Comments: ${mineRows.map((r) => `"${r.replace(/\s+/g, ' ')}"`).join(' ')}`)
    if (!mineRows[0].includes('The gate') || !mineRows[0].includes(words('comment.state.pending'))) throw new Error('the row in My reports is not the comment, waiting to be checked')
  })
  // Accepted on the review page; another person's phone (a fresh install, signed out).
  await acceptOnReviewPage(key)
  if (serverComments().find((c) => c.key === key)?.state !== 'accepted') throw new Error('the review page\'s Accept did not accept it')
  note('accepted on the test server\'s review page (/review/comments, signed in by the review mail)')
  let page = null
  try {
    await freshApp({ explore: false, settings: null, high: false })
    await pointAtServer()
    page = await attach(appPid())
    const seen = await openCard(page, placeId)
    const theirs = (await items(page)).find((i) => i.text === TWO_LINES_TEXT)
    note(`another phone, signed out: the card's Comments section in ${seen.section} ms, its answer (${seen.mode}) in ${seen.answered} ms after the link`)
    if (!theirs || !theirs.report || theirs.remove) throw new Error(`the section on another phone: ${JSON.stringify(await items(page))}`)
    note(`it shows the comment with its byline "${theirs.byline}" and "Report this comment", no Remove`)
    if (!theirs.byline.startsWith(CREDIT)) throw new Error(`the byline is "${theirs.byline}"`)
    // The report button of that comment (the section may hold others): its index among the report buttons.
    const index = await page.eval(`[...document.querySelectorAll('[data-testid="comment-report"]')].findIndex((b) => b.closest('[data-testid="comment"]').querySelector('[data-testid="comment-text"]').textContent === ${JSON.stringify(TWO_LINES_TEXT)})`)
    await tapTestId(page, 'comment-report', { index })
    await waitFor(page, 'flag-form', 'the report form')
    const reasons = await texts(page, 'flag-reason')
    await tapTestId(page, 'flag-reason', { index: reasons.length - 1 })
    await tapTestId(page, 'flag-send')
    const flag = await until('the report on the test server', () => serverFlags(key)[0] ?? null, { timeoutMs: 60_000, everyMs: 1000 })
    note(`reported from that phone (the reason "${reasons[reasons.length - 1]}"): the server holds the report (${flag.reason}, ${flag.state})`)
    const after = (await items(page)).some((i) => i.text === TWO_LINES_TEXT)
    note(`after the report the comment is ${after ? 'STILL shown' : 'hidden'} on that phone`)
    record('em-comment-01-times', { fromList: fromListTimes, otherPhone: seen })
  } finally {
    page?.close()
    unforward()
  }
})

await run('EM-COMMENT-02', 'with the network off a comment is kept and shown waiting to send, and still so after the app is killed; with the network on it is sent once [REQ-22][REQ-08]', async (note) => {
  await withWriter(async (page) => {
    const rows = serverComments().length
    const posts = uploadsInLog(LOG, '/v1/comments').length
    await netOff()
    note('Wi-Fi and mobile data off; Android reports no default network')
    const opened = await openCard(page, PLACES.offline)
    note(`the card offline: its Comments section in ${opened.section} ms, saying ${opened.mode}`)
    await openForm(page)
    // (words that differ from run to run: the same words on the same place again are refused as already sent, 409)
    const offlineText = `Muddy at the top at ${new Date().toISOString().slice(11, 19).replace(/:/g, ' ')} but worth the climb.`
    await typeKeys(page, 'comment-add-text', [offlineText])
    await until('the text typed', async () => (await page.eval(`document.querySelector('[data-testid="comment-add-text"]').value`)) === offlineText || null, { timeoutMs: 15_000, everyMs: 300 })
    const sent = await send(page, note)
    note(`Send offline: ${sent.toast ? `"${sent.toast}"` : 'no snackbar seen'}; on the card: "${sent.mine.stateWord}"`)
    if (sent.mine.stateWord !== words('comment.state.waiting')) throw new Error(`offline the comment says "${sent.mine.stateWord}"`)
    if (phoneComments().find((c) => c.clientId === sent.mine.id)?.state !== 'queued') throw new Error(`the phone's row: ${JSON.stringify(phoneComments())}`)
    page.close()
    unforward()
    forceStop()
    const again = launch()
    await waitReady(again.since)
    const page2 = await attach(appPid())
    try {
      await openCard(page2, PLACES.offline)
      // The own comments are read from the phone's database a moment after the section is drawn.
      const still = await until('the own comment on the card', async () => (await items(page2)).find((i) => i.text === sent.mine.text && i.remove) ?? null, { timeoutMs: 15_000, everyMs: 300 }).catch(() => null)
      if (!still || still.stateWord !== words('comment.state.waiting')) throw new Error(`after the restart: ${JSON.stringify(await items(page2))}`)
      note(`killed (force-stop) and started again offline: the comment is still on the card, "${still.stateWord}"; the phone's row queued`)
      if (serverComments().length !== rows || uploadsInLog(LOG, '/v1/comments').length !== posts) throw new Error('the server heard of the comment while the phone was offline')
      await netOn()
      note('network on again')
      await until('the comment on the test server', () => serverComments().find((c) => c.id === sent.mine.id) ?? null, { timeoutMs: 120_000, everyMs: 1000 })
      const settle = Date.now() + 30_000
      await until('30 s after it arrived', () => Date.now() > settle, { timeoutMs: 35_000, everyMs: 1000 })
      const after = uploadsInLog(LOG, '/v1/comments').slice(posts)
      const n = serverComments().filter((c) => c.id === sent.mine.id).length
      if (n !== 1 || serverComments().length !== rows + 1 || after.filter((s) => s === 201).length !== 1) throw new Error(`after the network came back: posts ${JSON.stringify(after)}, rows with its id ${n}`)
      note(`sent once: posts ${JSON.stringify(after)}, one row; nothing more in the next 30 s`)
    } finally {
      page2.close()
    }
  })
}, { network: true })

/** Text long enough for the counter (it shows under 100 characters left). */
const LONG = 'A long note about the path. '.repeat(15).trim()

await run('EM-COMMENT-03', 'the layer open with words typed: Back asks before throwing them away; killed: nothing half-made is left and a saved comment remains; the form above the keyboard at 130 % text [REQ-22]', async (note) => {
  const fontBefore = sh('settings get system font_scale', { allowFail: true }).trim()
  try {
    await withWriter(async (page) => {
      await openCard(page, PLACES.killed)
      await openForm(page)
      // (its words differ from run to run: the same words on the same place again are refused as already sent)
      const savedText = `Saved before the kill at ${new Date().toISOString().slice(11, 19).replace(/:/g, ' ')}.`
      await typeKeys(page, 'comment-add-text', [savedText])
      await until('the text typed', async () => (await page.eval(`document.querySelector('[data-testid="comment-add-text"]').value`)) === savedText || null, { timeoutMs: 15_000, everyMs: 300 })
      const saved = await send(page, note)
      const rowsBefore = phoneComments().filter((c) => c.placeId === PLACES.killed).map((c) => c.clientId).sort()
      note(`saved first: "${saved.mine.text}" (${saved.mine.stateWord})`)
      // Words typed, enough for the counter; the keyboard again.
      await openForm(page)
      // `input text` drops characters from one very long string (232 of 419 arrived), so it is typed in short pieces, each
      // waited for, as a person types.
      await tapTestId(page, 'comment-add-text')
      for (let at = 0; at < LONG.length; at += 50) {
        const piece = LONG.slice(at, at + 50)
        adb(['shell', 'input', 'text', piece.replace(/ /g, '%s')])
        await until('a piece typed', async () => ((await page.eval(`document.querySelector('[data-testid="comment-add-text"]').value.length`)) >= at + piece.length ? true : null), { timeoutMs: 15_000, everyMs: 200 }).catch(() => undefined)
      }
      await until('the long text typed', async () => ((await page.eval(`document.querySelector('[data-testid="comment-add-text"]').value.length`)) === LONG.length ? true : null), { timeoutMs: 30_000, everyMs: 300 }).catch(async () => {
        const v = await page.eval(`document.querySelector('[data-testid="comment-add-text"]')?.value ?? null`)
        throw new Error(`the field holds ${v === null ? 'nothing (no form)' : `${v.length} of ${LONG.length} characters, ending ${JSON.stringify(v.slice(-30))}`}`)
      })
      const kb = await keyboardCheck(page, 'comment-keyboard-counter', ['comment-add-text', 'comment-add-counter', 'comment-add-public', 'visit-next'])
      note(`${LONG.length} characters typed (the counter says "${(await texts(page, 'comment-add-counter'))[0] ?? 'nothing'}"); ${kbLine(kb)}`)
      // Back with words typed asks first; "Carry on" keeps them.
      adb(['shell', 'input', 'keyevent', 'KEYCODE_BACK'])
      if (keyboardTop() !== null) adb(['shell', 'input', 'keyevent', 'KEYCODE_BACK']) // the first Back puts the keyboard away
      await waitFor(page, 'dialog-confirm', 'the question before throwing the words away', 10_000)
      const q = (await page.eval(`document.querySelector('[data-testid="dialog"]')?.innerText ?? ''`)).replace(/\s+/g, ' ')
      note(`Back with words typed asks: "${q}"`)
      await tapTestId(page, 'dialog-cancel')
      const kept = await page.eval(`document.querySelector('[data-testid="comment-add-text"]')?.value.length ?? -1`)
      if (kept !== LONG.length) throw new Error(`after "Carry on" the field holds ${kept} characters`)
      note('"Carry on": the form stays with every word')
      // Killed with the layer open and the words typed.
      page.close()
      unforward()
      forceStop()
      const again = launch()
      await waitReady(again.since)
      const page2 = await attach(appPid())
      try {
        await new Promise((r) => setTimeout(r, 2000))
        const layer = await page2.eval(`!!document.querySelector('[data-testid="comment-add-text"]')`)
        await openCard(page2, PLACES.killed)
        await until('the saved comment on the card', async () => ((await items(page2)).some((i) => i.text === savedText) ? true : null), { timeoutMs: 15_000, everyMs: 300 }).catch(() => undefined)
        const left = await items(page2)
        const rows = phoneComments().filter((c) => c.placeId === PLACES.killed)
        await screenshot(join(OUT, 'comment-after-kill.png'))
        if (layer) throw new Error('after the kill the app came back with the form open')
        if (JSON.stringify(rows.map((c) => c.clientId).sort()) !== JSON.stringify(rowsBefore) || !left.some((i) => i.text === savedText && i.remove) || left.some((i) => i.text.startsWith('A long note'))) throw new Error(`after the kill: rows ${JSON.stringify(rows)}, items ${JSON.stringify(left)}`)
        note('killed with the layer open and the words typed: the next start shows the map, no form; the place\'s card holds the saved comment only; the typed words are gone (the design keeps no drafts) and no row was made of them')
        // The system font at 130 %: the form and the keyboard once more.
        sh('settings put system font_scale 1.3')
        forceStop()
        const big = launch()
        await waitReady(big.since)
        page2.close()
        unforward()
        const page3 = await attach(appPid())
        try {
          await openCard(page3, PLACES.killed)
          await openForm(page3)
          await typeKeys(page3, 'comment-add-text', ['Large text.'])
          const kb2 = await keyboardCheck(page3, 'comment-keyboard-font130', ['comment-add-text', 'comment-add-public', 'visit-next'])
          note(`at 130 % text: ${kbLine(kb2)}`)
          await restoreFont(fontBefore)
          note(`the font scale put back to ${sh('settings get system font_scale', { allowFail: true }).trim()}`)
        } finally {
          page3.close()
        }
      } finally {
        page2.close()
      }
    })
  } finally {
    await restoreFont(fontBefore)
  }
})

/**
 * Puts the system font scale back and waits until Android reads it back: the whole suite stops the emulator moments after
 * the last scenario, and once a scale of 1.3 outlived the run (10 December 2026).
 */
async function restoreFont(before) {
  const want = /^[0-9.]+$/.test(before) ? before : '1.0'
  sh(`settings put system font_scale ${want}`, { allowFail: true })
  await until(`the font scale back at ${want}`, () => Number(sh('settings get system font_scale', { allowFail: true }).trim()) === Number(want), { timeoutMs: 10_000, everyMs: 500 }).catch(() => undefined)
  // the settings provider writes its file a moment later
  await new Promise((r) => setTimeout(r, 3000))
}

if (own) {
  await own.close()
  console.log('  stopped the test server')
}
void deviceNowMs
