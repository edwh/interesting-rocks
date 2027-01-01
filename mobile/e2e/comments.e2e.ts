// Comments on a place, end to end in the browser against the real server with comments on (comments.md section 8,
// BE-COMMENT-01 to 05; REQ-22). The writer's side through the real screens: sign in by the server's own mail, the place
// card, Mark as visited, the comment in the visit flow, the agreement with the name once, Next; then the own comment on the
// card and under My reports' Comments tab. The reviewer's side on the server's own /review/comments in a browser of their
// own. Another person is another browser context, signed out unless a test says otherwise. Each test uses a place no other
// browser test uses, so accepted comments (which stay for the rest of the run) never stand in another test's list.
import { expect, test } from '@playwright/test'
import type { Browser, BrowserContext, Page } from '@playwright/test'
import { api, clearHostRequests, control, hostRequests, nav, testid } from './support/harness'
import { codeIn, mailTo } from './support/mail'
import { closeSheet, openCardFromList, reloadApp, startOnMap } from './support/map'
import { controlNetwork, isLocal } from './support/net'
import { anotherPhone, MAIL_DIR, reviewerSignsIn, signInAs, STATE_DIR } from './support/people'
import { flagComment, placeComments } from './support/comments'
import { makeTestImages, registerDevice, signedInDevice, words } from './support/photos'
import { fixturePlace } from './support/fixtures'
import { serverRows } from './support/serverDb'

/** Engine retries shortened, so a comment whose answer was lost goes again within seconds (testing.md 4.5). */
const FAST = { keepDb: true, delays: { retryBaseMs: [500, 1000, 2000, 4000], syncEnqueueDebounceMs: 200 } }

interface Place {
  search: string
  id: string
}

/** The day as the card writes it in a byline ("10 Dec 2026"), for today in London. */
function todayShort(): string {
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London' }).format(new Date())
}

// ---- the card's Comments section ----

async function openCard(page: Page, p: Place): Promise<void> {
  await nav(page, '/')
  for (let i = 0; i < 3 && (await testid(page, 'sheet-close').count()) > 0; i++) await closeSheet(page)
  await expect(testid(page, 'layer-card')).toHaveCount(0)
  await expect(page.locator('.toast')).toHaveCount(0, { timeout: 15_000 })
  await openCardFromList(page, p)
}

interface SeenComment {
  id: string
  state: string | null
  text: string
  byline: string
  stateWord: string
  explain: string
  mine: boolean
  report: boolean
  remove: boolean
}

/** Every comment the card's section shows, in its order. */
async function commentsOnCard(page: Page): Promise<SeenComment[]> {
  return page.locator('[data-testid="card-comments"] [data-testid="comment"]').evaluateAll((els) =>
    els.map((e) => {
      const q = (id: string): Element | null => e.querySelector(`[data-testid="${id}"]`)
      return {
        id: e.getAttribute('data-comment-id') ?? '',
        state: e.getAttribute('data-state'),
        text: q('comment-text')?.textContent ?? '',
        byline: q('comment-byline')?.textContent?.trim() ?? '',
        stateWord: q('comment-state')?.textContent?.trim() ?? '',
        explain: q('comment-explain')?.textContent?.trim() ?? '',
        mine: q('comment-mine') !== null,
        report: q('comment-report') !== null,
        remove: q('comment-remove') !== null,
      }
    }),
  )
}

/** The card has asked the server for the place's comments and had the answer (E46 through the host). */
async function commentsAsked(page: Page, placeId: string, since: number): Promise<void> {
  await expect
    .poll(async () => (await hostRequests(page)).filter((r) => r.path === `/v1/places/${placeId}/comments` && r.status === 200).length, {
      message: `the card asked for the comments of ${placeId}`,
      timeout: 20_000,
    })
    .toBeGreaterThan(since)
}
const askedCount = async (page: Page, placeId: string): Promise<number> =>
  (await hostRequests(page)).filter((r) => r.path === `/v1/places/${placeId}/comments` && r.status === 200).length

/** Opens the card on a fresh start (the card keeps E46's answer 10 minutes) and waits for E46's answer. */
async function freshCard(page: Page, p: Place): Promise<void> {
  await reloadApp(page)
  const asked = await askedCount(page, p.id)
  await openCard(page, p)
  await commentsAsked(page, p.id, asked)
  await expect(testid(page, 'comments-loading')).toHaveCount(0)
}

/** Into the visit flow from the open card. */
async function openVisit(page: Page): Promise<void> {
  await testid(page, 'card-visit-mark').click()
  await expect(testid(page, 'visit-first')).toBeVisible()
}

/**
 * A comment with the visit, from the open card: typed, Next, the agreement when asked (the name typed when given), what the
 * flow says of it, and Skip out of its second step. The card is left open, with no snackbar in the way.
 */
async function addComment(page: Page, text: string, o: { agreeAs?: string } = {}): Promise<string> {
  await openVisit(page)
  await testid(page, 'comment-add-text').fill(text)
  await testid(page, 'visit-next').click()
  if (o.agreeAs !== undefined) {
    await expect(testid(page, 'comment-agree')).toBeVisible()
    await testid(page, 'comment-agree-name').fill(o.agreeAs)
    await testid(page, 'comment-agree-yes').click()
  }
  const said = await testid(page, 'visit-comment-saved').innerText({ timeout: 15_000 })
  await testid(page, 'log-skip').click()
  await expect(testid(page, 'layer-log')).toHaveCount(0, { timeout: 15_000 })
  return said.trim()
}

/** My reports' Comments tab: [text, state word] per row. */
async function myComments(page: Page): Promise<string[][]> {
  await nav(page, '/reports')
  await testid(page, 'reports-tab-comments').click()
  await expect(testid(page, 'my-comments')).toBeVisible()
  return page
    .locator('[data-testid="my-comment"]')
    .evaluateAll((els) => els.map((e) => [e.querySelector('[data-testid="my-comment-text"]')?.textContent?.trim() ?? '', e.querySelector('[data-testid="my-comment-state"]')?.textContent?.trim() ?? '']))
}

// ---- the server ----

/** What the server holds of an account's comments, oldest first: key, state, reason, text. */
function commentsOf(email: string): Array<{ key: string; state: string; reason: string; text: string }> {
  return serverRows(`SELECT c.key, c.state, COALESCE(c.reason, ''), c.body FROM comments c JOIN users u ON u.id = c.user_id WHERE u.email = '${email}' ORDER BY c.seq`).map((l) => {
    const [key, state, reason, ...text] = l.split('|')
    return { key: key!, state: state!, reason: reason!, text: text.join('|') }
  })
}

/** On /review/comments (or its Reported tab for Take it down) the reviewer finds the comment by its key and decides. */
async function reviewComment(page: Page, key: string, decision: 'accept' | 'take_down' | { reject: string }): Promise<void> {
  await page.goto(decision === 'take_down' ? '/review/comments?tab=reported' : '/review/comments')
  const form = page.locator(`form[action="/review/comments/decide"]:has(input[name="key"][value="${key}"])`).first()
  await expect(form, 'the comment is on the review page').toBeVisible()
  if (decision === 'accept' || decision === 'take_down') {
    await form.locator(`button[name="decision"][value="${decision}"]`).click()
  } else {
    await form.locator('select[name="reason"]').selectOption(decision.reject)
    await form.locator('button[name="decision"][value="reject"]').click()
  }
  await page.waitForLoadState()
}

async function withReviewer(browser: Browser, act: (page: Page) => Promise<void>): Promise<void> {
  const r = await reviewerSignsIn(browser)
  try {
    await act(r.page)
  } finally {
    await r.context.close()
  }
}

async function closeAll(...phones: Array<{ context: BrowserContext } | null>): Promise<void> {
  for (const p of phones) await p?.context.close()
}

test.describe('comments on a place, through the real server', () => {
  test.beforeEach(() => {
    test.skip(MAIL_DIR === '' || STATE_DIR === '', 'the harness did not start the server')
  })

  test('BE-COMMENT-01 a signed-in person, asked for the agreement and a name once, adds a comment holding markup: theirs at once on the card and in My reports, waiting, after a restart and offline too; nobody else sees it; the reviewer sees the markup as text and accepts it; another person then sees it as text, credited with the name and the day, with the licence line and Report; the writer sees it once, marked Yours; removed by the writer, it leaves the place for others [REQ-22][REQ-13]', async ({ page, context, browser }) => {
    test.setTimeout(300_000)
    const email = `commenter${Date.now()}@example.test`
    const place = { search: 'victoria cave', id: 'wd-q17650408' }
    const text = 'Dry inside <b>bring a torch</b> & <script>alert(1)</script> mind the scree.'
    const net = await controlNetwork(context)
    await startOnMap(page, { hooks: FAST })
    await signInAs(page, browser, email)

    // No comments: no section, and no button for one but the visit's own. The agreement with a name, once, at Next.
    await openCard(page, place)
    await expect(testid(page, 'card-comments')).toHaveCount(0)
    expect(await addComment(page, text, { agreeAs: 'Cave Writer' })).toBe(words('comment_add.saved'))
    await expect.poll(() => commentsOf(email).map((c) => [c.state, c.text]), { message: 'the comment on the server', timeout: 30_000 }).toEqual([['pending', text]])
    const key = commentsOf(email)[0]!.key
    const pending = { state: words('comment.state.shown'), explain: words('comment.explain.shown', { name: 'Cave Writer' }) }
    await expect
      .poll(async () => (await commentsOnCard(page)).map((c) => [c.text, c.byline, c.stateWord, c.explain, c.report]), { timeout: 20_000 })
      .toEqual([[text, `Cave Writer, ${todayShort()}`, pending.state, pending.explain, false]])
    expect(await testid(page, 'card-comments').locator('[data-testid="comment-text"] b, [data-testid="comment-text"] script').count()).toBe(0)
    expect(await myComments(page)).toEqual([[text, pending.state]])

    // Edit my visit has it in the box, under the name; changed and not saved it is asked about on the way out, and stays as it was.
    await openCard(page, place)
    await testid(page, 'card-visit-edit').click()
    await expect(testid(page, 'comment-add-text')).toHaveValue(text)
    await expect(testid(page, 'comment-add-public')).toHaveText(words('comment_add.public', { name: 'Cave Writer' }))
    await testid(page, 'comment-add-text').fill('Half a thought')
    await testid(page, 'layer-back').click()
    await expect(testid(page, 'dialog')).toContainText(words('visit.edit.leave_title'))
    await testid(page, 'dialog-confirm').click()
    await expect(testid(page, 'layer-log')).toHaveCount(0, { timeout: 15_000 })
    expect(await myComments(page)).toEqual([[text, pending.state]])

    // A restart, then no connection: the own comment, on the card and in My reports; the offline line for others'.
    await reloadApp(page)
    await net.off(page)
    await openCard(page, place)
    await expect(testid(page, 'comments-offline')).toHaveText(words('comment.offline'))
    expect((await commentsOnCard(page)).map((c) => [c.text, c.stateWord])).toEqual([[text, pending.state]])
    expect(await myComments(page)).toEqual([[text, pending.state]])
    await net.on(page)

    // Another person, signed out: there it is, before anyone has looked at it (decision I-92), as text and with Report.
    const other = await anotherPhone(browser, FAST)
    try {
      await freshCard(other.page, place)
      expect((await commentsOnCard(other.page)).map((c) => [c.text, c.byline, c.report])).toEqual([[text, `Cave Writer, ${todayShort()}`, true]])
      expect(await testid(other.page, 'card-comments').locator('[data-testid="comment-text"] b, [data-testid="comment-text"] script').count()).toBe(0)

      // The reviewer sees the markup as text, and accepts it.
      await withReviewer(browser, async (r) => {
        await r.goto('/review/comments')
        const card = r.locator('.visit', { has: r.locator(`input[name="key"][value="${key}"]`) })
        await expect(card.locator('p.text')).toHaveText(text)
        expect(await card.locator('p.text b, p.text script').count()).toBe(0)
        expect(await r.locator('script').count()).toBe(0)
        await reviewComment(r, key, 'accept')
      })
      expect(commentsOf(email).map((c) => c.state)).toEqual(['accepted'])

      // The other person: as text, credited with the name and the day, the licence line, Report; nothing to remove.
      await freshCard(other.page, place)
      expect(await commentsOnCard(other.page)).toEqual([
        { id: key, state: null, text, byline: `Cave Writer, ${todayShort()}`, stateWord: '', explain: '', mine: false, report: true, remove: false },
      ])
      expect(await testid(other.page, 'card-comments').locator('[data-testid="comment-text"] b, [data-testid="comment-text"] script').count()).toBe(0)
      await expect(testid(other.page, 'comments-licence')).toHaveText(words('comment.licence'))
      await expect(testid(other.page, 'comments-licence')).toHaveAttribute('href', 'https://creativecommons.org/licenses/by-sa/4.0/')
      const device = await registerDevice()
      const listed = await placeComments(device, place.id)
      expect(listed.map((c) => [c.key, c.text, c.credit, c.licence])).toEqual([[key, text, 'Cave Writer', 'CC-BY-SA-4.0']])
      expect(Object.keys(listed[0]!).sort()).toEqual(['author', 'credit', 'day', 'key', 'licence', 'text'])
      expect(JSON.stringify(listed)).not.toContain(email)

      // The writer: once, marked Yours, with Remove and without Report; Shown on the place in My reports.
      await freshCard(page, place)
      await expect
        .poll(async () => (await commentsOnCard(page)).map((c) => [c.id, c.text, c.mine, c.report, c.remove]), { timeout: 30_000 })
        .toEqual([[expect.any(String), text, true, false, true]])
      await expect(testid(page, 'card-comments').getByTestId('comment-mine')).toHaveText(words('comment.mine'))
      await expect.poll(() => myComments(page), { timeout: 30_000 }).toEqual([[text, words('comment.state.accepted')]])

      // Removed by the writer: gone from the server's list and from the other person's card.
      await openCard(page, place)
      await testid(page, 'card-comments').getByTestId('comment-remove').click()
      await expect(testid(page, 'dialog')).toContainText(words('comment.remove_sent'))
      await testid(page, 'dialog-confirm').click()
      await expect(page.locator('.toast-text')).toHaveText(words('comment.removed'))
      expect(await commentsOnCard(page)).toEqual([])
      await expect.poll(() => commentsOf(email).map((c) => [c.state, c.text]), { message: 'removed on the server', timeout: 30_000 }).toEqual([['removed', '']])
      expect(await placeComments(device, place.id)).toEqual([])
      await freshCard(other.page, place)
      expect(await commentsOnCard(other.page)).toEqual([])
    } finally {
      await closeAll(other)
    }
  })

  test('BE-COMMENT-02 with no connection a comment is saved and shown as the writer\'s own, waiting to send; back online it is sent once, and an answer lost after the server stored it leaves one comment, not two [REQ-22][REQ-05]', async ({ page, context, browser }) => {
    test.setTimeout(180_000)
    const email = `offlinecommenter${Date.now()}@example.test`
    const place = { search: 'teffont', id: 'wd-q26604807' }
    const text = 'The folly is behind the manor wall; ask at the gate before you go in.'
    const net = await controlNetwork(context)
    const block = { on: false }
    await context.route(
      (url) => isLocal(url) && /^\/v1\/(comments|me\/comments|reports|sync)/.test(url.pathname),
      (route) => (block.on ? route.abort('internetdisconnected') : route.continue()),
    )
    await startOnMap(page, { hooks: FAST })
    await signInAs(page, browser, email)

    block.on = true
    await net.off(page)
    await clearHostRequests(page)
    await openCard(page, place)
    expect(await addComment(page, text, { agreeAs: 'Wall Walker' })).toBe(words('comment_add.saved_offline'))
    expect((await commentsOnCard(page)).map((c) => [c.text, c.stateWord, c.explain])).toEqual([[text, words('comment.state.waiting'), words('comment.explain.waiting')]])
    expect(await myComments(page)).toEqual([[text, words('comment.state.waiting')]])
    expect(commentsOf(email)).toEqual([])
    expect((await hostRequests(page)).filter((r) => r.path.startsWith('/v1/comments'))).toEqual([])

    // Back online, with the first answer lost after the server stored the comment.
    await control(page, 'proxy', { mode: 'drop-once', path: '/v1/comments' })
    block.on = false
    await net.on(page)
    const sends = async (): Promise<number> => (await hostRequests(page)).filter((r) => r.method === 'POST' && r.path === '/v1/comments').length
    await expect.poll(sends, { message: 'the comment sent again after its lost answer', timeout: 30_000 }).toBe(2)
    await expect.poll(() => commentsOf(email).map((c) => [c.state, c.text]), { timeout: 20_000 }).toEqual([['pending', text]])
    await expect.poll(() => myComments(page), { timeout: 20_000 }).toEqual([[text, words('comment.state.shown')]])

    // Sent once: another run of the engine sends nothing more.
    await page.evaluate(() => (window as unknown as { __IR_TEST__: { api: { sync?: { trigger(r: string): Promise<void> } } } }).__IR_TEST__.api.sync?.trigger('test'))
    await api(page, (a) => (a as { idle(): Promise<void> }).idle())
    expect(await sends()).toBe(2)
    expect(commentsOf(email)).toHaveLength(1)
  })

  test('BE-COMMENT-03 not used: the writer sees the reason on the card and in My reports, on a second phone signed in to the same account too; a stranger\'s phone never sees it [REQ-22][REQ-14]', async ({ page, context, browser }) => {
    test.setTimeout(240_000)
    const email = `notused${Date.now()}@example.test`
    const place = { search: 'randall', id: 'wd-q106951236' }
    const text = 'Great place for a picnic, my cousin sells sandwiches nearby on Saturdays.'
    await controlNetwork(context)
    await startOnMap(page, { hooks: FAST })
    await signInAs(page, browser, email)
    await openCard(page, place)
    await addComment(page, text, { agreeAs: 'Folly Fan' })
    await expect.poll(() => commentsOf(email).map((c) => c.state), { timeout: 30_000 }).toEqual(['pending'])
    const key = commentsOf(email)[0]!.key

    await withReviewer(browser, (r) => reviewComment(r, key, { reject: 'off_topic' }))
    expect(commentsOf(email).map((c) => [c.state, c.reason])).toEqual([['rejected', 'off_topic']])
    const notUsed = [text, words('comment.state.rejected'), words('comment.explain.rejected', { reason: words('comment.reason.off_topic') })]

    await freshCard(page, place)
    await expect.poll(async () => (await commentsOnCard(page)).map((c) => [c.text, c.stateWord, c.explain]), { timeout: 30_000 }).toEqual([notUsed])
    await expect.poll(() => myComments(page), { timeout: 30_000 }).toEqual([[text, words('comment.state.rejected')]])

    const second = await anotherPhone(browser, FAST)
    const stranger = await anotherPhone(browser, FAST)
    try {
      await signInAs(second.page, browser, email)
      await expect.poll(() => myComments(second.page), { message: 'the comment from the server on the second phone', timeout: 30_000 }).toEqual([[text, words('comment.state.rejected')]])
      await openCard(second.page, place)
      await expect.poll(async () => (await commentsOnCard(second.page)).map((c) => [c.text, c.stateWord, c.explain]), { timeout: 20_000 }).toEqual([notUsed])

      await freshCard(stranger.page, place)
      expect(await commentsOnCard(stranger.page)).toEqual([])
      expect(await placeComments(await registerDevice(), place.id)).toEqual([])
    } finally {
      await closeAll(second, stranger)
    }
  })

  test('BE-COMMENT-04 a signed-out phone reports a comment with the hide tick: that writer\'s comments and photos go from that phone at once and after a restart, Settings says so, "Show them again" brings back the other comment and the photo and not the reported comment; reports from phones that are not signed in hide nothing, those of three accounts hide it for everyone; the reviewer takes it down from the reported comments; the writer sees "Taken down after a report" [REQ-22][REQ-14]', async ({ page, context, browser }) => {
    test.setTimeout(300_000)
    const email = `reportedwriter${Date.now()}@example.test`
    const place = { search: 'bile beans', id: 'cm-1f1f955b' }
    const c1 = 'The paint is fading fast on the left side of the sign.'
    const c2 = 'Best seen in the morning light from across the road.'
    await controlNetwork(context)
    await startOnMap(page, { hooks: FAST })
    await signInAs(page, browser, email)
    await openCard(page, place)
    await addComment(page, c1, { agreeAs: 'Sign Spotter' })
    // a second one: the visit taken off the list and made again
    await openCard(page, place)
    await testid(page, 'card-visit-edit').click()
    await testid(page, 'card-visit-remove').click()
    await addComment(page, c2)
    // and a photo of the same place, on a visit log: the photo agreement has the comment's name already
    const pics = await makeTestImages(browser, fixturePlace(place.id))
    await openCard(page, place)
    await testid(page, 'card-log').click()
    await testid(page, 'log-outcome-found').check()
    const chooser = page.waitForEvent('filechooser')
    await testid(page, 'log-photo-choose').click()
    await expect(testid(page, 'photo-agree-name')).toHaveValue('Sign Spotter')
    await testid(page, 'photo-agree-yes').click()
    await (await chooser).setFiles({ name: pics.gps.name, mimeType: pics.gps.mimeType, buffer: pics.gps.buffer })
    await expect(testid(page, 'log-photo')).toHaveCount(1, { timeout: 15_000 })
    await testid(page, 'log-send').click()
    await expect(testid(page, 'layer-log')).toHaveCount(0, { timeout: 15_000 })
    await expect.poll(() => commentsOf(email).map((c) => c.state), { timeout: 30_000 }).toEqual(['pending', 'pending'])
    await expect
      .poll(() => serverRows(`SELECT p.state FROM photos p JOIN users u ON u.id = p.user_id WHERE u.email = '${email}'`), { timeout: 30_000 })
      .toEqual(['pending'])
    const [k1, k2] = commentsOf(email).map((c) => c.key) as [string, string]
    const photoKey = serverRows(`SELECT p.key FROM photos p JOIN users u ON u.id = p.user_id WHERE u.email = '${email}'`)[0]!

    const reviewer = await reviewerSignsIn(browser)
    let d1: { context: BrowserContext; page: Page } | null = null
    try {
      await reviewComment(reviewer.page, k1, 'accept')
      await reviewComment(reviewer.page, k2, 'accept')
      await reviewer.page.goto('/review/photos')
      await reviewer.page.locator(`form[action="/review/photos/decide"]:has(input[name="key"][value="${photoKey}"]) button[value="accept"]`).click()
      await reviewer.page.waitForLoadState()
      expect(serverRows(`SELECT state FROM photos WHERE key = '${photoKey}'`)).toEqual(['accepted'])

      // A signed-out phone sees both comments, with Report, and the photo.
      d1 = await anotherPhone(browser, FAST)
      const p = d1.page
      const photoSlides = (): Promise<number> => p.locator(`[data-testid="card-photo"][data-photo-key="${photoKey}"]`).count()
      const photoSeen = async (): Promise<boolean> => {
        // walk the carousel once round
        const n = Number(/\/\s*(\d+)/.exec((await testid(p, 'card-photo-count').textContent().catch(() => '')) ?? '')?.[1] ?? '1')
        for (let i = 0; i < n; i++) {
          if ((await photoSlides()) > 0) return true
          if (n > 1) await testid(p, 'card-photo-next').click()
        }
        return false
      }
      await freshCard(p, place)
      expect((await commentsOnCard(p)).map((c) => [c.id, c.report]).sort()).toEqual([[k1, true], [k2, true]].sort())
      await expect.poll(photoSeen, { message: 'the writer\'s photo on the card', timeout: 20_000 }).toBe(true)

      // Report the first, with the tick.
      await testid(p, 'card-comments').locator(`[data-comment-id="${k1}"]`).getByTestId('comment-report').click()
      await expect(testid(p, 'flag-form')).toBeVisible()
      await expect(testid(p, 'flag-send')).toBeDisabled()
      await testid(p, 'flag-form').locator('input[type="radio"][value="misleading"]').check()
      await testid(p, 'flag-note').fill('Says the paint is fading; it was repainted last year.')
      await testid(p, 'flag-hide').locator('input[type="checkbox"]').check()
      await expect(testid(p, 'flag-hide')).toContainText(words('comment_flag.hide'))
      await testid(p, 'flag-send').click()
      await expect(testid(p, 'flag-form')).toHaveCount(0)
      await expect(p.locator('.toast-text')).toHaveText(words('comment_flag.sent'))
      await expect
        .poll(() => serverRows(`SELECT f.reason || ':' || f.state FROM comment_flags f JOIN comments c ON c.seq = f.comment_seq WHERE c.key = '${k1}'`), { timeout: 15_000 })
        .toEqual(['misleading:open'])
      // that writer's comments and photo leave this phone's card at once
      expect(await commentsOnCard(p)).toEqual([])
      expect(await photoSeen()).toBe(false)
      // one report hides nothing for anybody else
      expect((await placeComments(await registerDevice(), place.id)).map((c) => c.key).sort()).toEqual([k1, k2].sort())

      // Settings says so; after a restart they are still gone.
      await nav(p, '/settings')
      await expect(testid(p, 'settings-row-hidden')).toContainText(words('settings.hidden_people_one'))
      await freshCard(p, place)
      expect(await commentsOnCard(p)).toEqual([])
      expect(await photoSeen()).toBe(false)

      // "Show them again": the other comment and the photo come back; the reported comment does not.
      await nav(p, '/settings')
      await testid(p, 'settings-unhide').click()
      await expect(testid(p, 'settings-row-hidden')).toHaveCount(0)
      await openCard(p, place)
      await expect.poll(async () => (await commentsOnCard(p)).map((c) => c.id), { timeout: 20_000 }).toEqual([k2])
      await expect.poll(photoSeen, { timeout: 20_000 }).toBe(true)

      // Two more phones that are not signed in report it. Such reports reach the reviewer and hide nothing, however many
      // (decision I-58; review 4, S4): it is still shown to everybody.
      for (const reason of ['offensive', 'other']) expect(await flagComment(await registerDevice(), k1, reason)).toBe(200)
      expect((await placeComments(await registerDevice(), place.id)).map((c) => c.key).sort()).toEqual([k1, k2].sort())
      expect(serverRows(`SELECT hidden FROM comments WHERE key = '${k1}'`)).toEqual(['0'])
      // Phones signed in to three different accounts report it: that hides it from everybody.
      const stamp = Date.now()
      for (const n of [1, 2, 3]) expect(await flagComment(await signedInDevice(`commentflag${n}-${stamp}@example.test`), k1, 'offensive')).toBe(200)
      expect((await placeComments(await registerDevice(), place.id)).map((c) => c.key)).toEqual([k2])
      expect(serverRows(`SELECT hidden FROM comments WHERE key = '${k1}'`)).toEqual(['1'])

      // The reviewer finds it under Reported and takes it down.
      await reviewComment(reviewer.page, k1, 'take_down')
    } finally {
      await closeAll(reviewer, d1)
    }
    expect(commentsOf(email).map((c) => c.state)).toEqual(['taken_down', 'accepted'])
    expect(serverRows(`SELECT f.state FROM comment_flags f JOIN comments c ON c.seq = f.comment_seq WHERE c.key = '${k1}' ORDER BY f.seq`)).toEqual(Array(6).fill('taken_down'))
    expect((await placeComments(await registerDevice(), place.id)).map((c) => c.key)).toEqual([k2])

    // The writer sees what became of it.
    await freshCard(page, place)
    await expect
      .poll(async () => (await commentsOnCard(page)).filter((c) => c.text === c1).map((c) => [c.stateWord, c.explain]), { timeout: 30_000 })
      .toEqual([[words('comment.state.taken_down'), words('comment.explain.taken_down')]])
  })

  test('BE-COMMENT-05 the account deleted in the app: its accepted comment leaves the card for others and the server holds none of its comments [REQ-22][REQ-14]', async ({ page, context, browser }) => {
    test.setTimeout(240_000)
    const email = `leavingwriter${Date.now()}@example.test`
    const place = { search: 'orchard street', id: 'cm-6611b230' }
    const text = 'Two layers of lettering show through after rain.'
    await controlNetwork(context)
    await startOnMap(page, { hooks: FAST })
    await signInAs(page, browser, email)
    await openCard(page, place)
    await addComment(page, text, { agreeAs: 'Rain Reader' })
    await expect.poll(() => commentsOf(email).map((c) => c.state), { timeout: 30_000 }).toEqual(['pending'])
    const key = commentsOf(email)[0]!.key
    await withReviewer(browser, (r) => reviewComment(r, key, 'accept'))

    const other = await anotherPhone(browser, FAST)
    try {
      await freshCard(other.page, place)
      expect((await commentsOnCard(other.page)).map((c) => c.id)).toEqual([key])

      await nav(page, '/account')
      await testid(page, 'account-delete').click()
      await expect(testid(page, 'delete')).toBeVisible()
      const before = mailTo(MAIL_DIR, email).length
      await testid(page, 'delete-send').click()
      await expect.poll(() => mailTo(MAIL_DIR, email).length, { message: 'the deletion code mail' }).toBe(before + 1)
      await testid(page, 'delete-code').fill(codeIn(mailTo(MAIL_DIR, email)[before]!))
      await testid(page, 'delete-confirm').click()
      await testid(page, 'dialog-confirm').click()
      await expect(page.locator('.toast-text')).toHaveText(words('delete.done'), { timeout: 20_000 })

      expect(serverRows(`SELECT COUNT(*) FROM comments WHERE key = '${key}'`)).toEqual(['0'])
      expect(await placeComments(await registerDevice(), place.id)).toEqual([])
      // The other person, opening the app again (a card keeps the list 10 minutes): gone.
      await freshCard(other.page, place)
      expect(await commentsOnCard(other.page)).toEqual([])
    } finally {
      await closeAll(other)
    }
  })
})
