// Adding a place, end to end in the browser against the real server with places on (new-places.md section 8, BE-PLACE-01
// to 05; REQ-23). The person's side through the real screens: sign in by the server's own mail, Menu, Add a place, the
// agreement, pick mode (the cross put on a spot by moving the map, or "Use my position" with a position given to the
// browser), the form, Send; then the square pin, the list, Your places "Added by you" and the proposal's card. The
// reviewer's side on the server's own /review/places in a browser of their own. Another person is another browser context.
// The round trip into the map's data runs the owner's own programs (support/placesData.ts) and the app takes the result as
// an update of its places. Positions are made-up spots with no fixture place within 150 m, except where a test wants one.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { BrowserContext, Page } from '@playwright/test'
import { api, apiWith, clearHostRequests, control, hostRequests, nav, testid } from './support/harness'
import { fixturePlace } from './support/fixtures'
import { closeSheet, reloadApp, startOnMap } from './support/map'
import { controlNetwork, isLocal } from './support/net'
import { anotherPhone, MAIL_DIR, signInAs, reviewerSignsIn, STATE_DIR } from './support/people'
import { buildDataWithAddedPlaces, exportForMap } from './support/placesData'
import { words } from './support/photos'
import { serverRows } from './support/serverDb'

/** Engine retries shortened, so a proposal whose answer was lost goes again within seconds (testing.md 4.5). */
const FAST = { keepDb: true, delays: { retryBaseMs: [500, 1000, 2000, 4000], syncEnqueueDebounceMs: 200 } }
const NOTE = 'A carved boulder beside the footpath, about knee high, with a worn inscription on the side facing the lane.'

interface Spot {
  lat: number
  lon: number
}

// ---- the map and its own pins, through the test seam ----

interface OwnPinSeen {
  clientId: string
  lat: number
  lon: number
  label: string
  look: string | null
}
const ownPins = (page: Page): Promise<OwnPinSeen[]> => api(page, (a) => (a as { map: { ownPins(): OwnPinSeen[] } }).map.ownPins())
const ownPin = async (page: Page, clientId: string): Promise<OwnPinSeen | null> => (await ownPins(page)).find((p) => p.clientId === clientId) ?? null
async function setView(page: Page, at: Spot, zoom: number): Promise<void> {
  await apiWith(page, (a, v) => (a as { map: { setView(la: number, lo: number, z: number): Promise<void> } }).map.setView(v.lat, v.lon, v.zoom), { ...at, zoom })
}
/** How many public pins the map draws now at this spot (the seam names drawn places by position, not by id). */
async function publicPinsAt(page: Page, at: Spot): Promise<number> {
  const d = await api(page, (a) => (a as { map: { drawn(): { items: Array<{ kind: string; lat: number; lon: number }> } } }).map.drawn())
  return d.items.filter((i) => i.kind === 'place' && Math.abs(i.lat - at.lat) < 2e-5 && Math.abs(i.lon - at.lon) < 2e-5).length
}

// ---- the person ----

async function toMap(page: Page): Promise<void> {
  await nav(page, '/')
  for (let i = 0; i < 3 && (await testid(page, 'sheet-close').count()) > 0; i++) await closeSheet(page)
  await expect(page.locator('.toast')).toHaveCount(0, { timeout: 15_000 })
}

interface NewPlace {
  at: Spot | 'gps'
  layer: string | null
  name: string
  agree?: boolean
  alsoVisited?: boolean
}

/** Menu, Add a place, (the agreement), pick mode, the form, Send. Returns the new proposal's client id. */
async function addPlace(page: Page, o: NewPlace): Promise<string> {
  await toMap(page)
  const before = new Set((await ownPins(page)).map((p) => p.clientId))
  await testid(page, 'map-menu').click()
  await testid(page, 'menu-add_place').click()
  if (o.agree === true) {
    await expect(testid(page, 'layer-place-agree')).toBeVisible()
    await testid(page, 'place-agree-yes').click()
  }
  await expect(testid(page, 'layer-pick')).toHaveAttribute('data-mode', 'new')
  await expect(testid(page, 'pick-text')).toHaveText(words('pick.new_text'))
  if (o.at === 'gps') {
    await expect(testid(page, 'pick-mine')).toBeEnabled({ timeout: 15_000 })
    await testid(page, 'pick-mine').click()
  } else {
    await setView(page, o.at, 17)
    await testid(page, 'pick-use').click()
  }
  await expect(testid(page, 'layer-propose')).toBeVisible()
  await expect(testid(page, 'propose-form')).toHaveAttribute('data-method', o.at === 'gps' ? 'gps' : 'map')
  await testid(page, o.layer === null ? 'propose-layer-unsure' : `propose-layer-${o.layer}`).check()
  await testid(page, 'propose-name').fill(o.name)
  await testid(page, 'propose-note').fill(NOTE)
  if (o.alsoVisited === false) await testid(page, 'propose-also-visited').uncheck()
  await testid(page, 'propose-send').click()
  await expect(testid(page, 'layer-propose')).toHaveCount(0, { timeout: 15_000 })
  let id = ''
  await expect
    .poll(async () => {
      id = (await ownPins(page)).find((p) => !before.has(p.clientId))?.clientId ?? ''
      return id
    }, { message: 'the new square pin' })
    .not.toBe('')
  return id
}

/** The rows under "Added by you": [id, text]. */
async function addedByYou(page: Page): Promise<string[]> {
  await nav(page, '/places')
  await testid(page, 'places-tab-added').click()
  await expect(testid(page, 'places-added')).toBeVisible()
  return page.locator('[data-testid="places-added"] [data-testid^="places-row-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')!.slice('places-row-'.length)))
}

/** Opens the proposal's card from its row in Your places and returns its state line. */
async function myPlaceState(page: Page, clientId: string): Promise<string> {
  await addedByYou(page)
  await testid(page, `places-row-ir-${clientId}`).click()
  await expect(testid(page, 'myplace-card')).toBeVisible()
  await expect(testid(page, 'myplace-card')).toHaveAttribute('data-client-id', clientId)
  return (await testid(page, 'myplace-state').textContent())?.trim() ?? ''
}

/** The list of the map's view (S-07), around a spot: the ids of its rows. */
async function listIdsAround(page: Page, at: Spot): Promise<string[]> {
  await toMap(page)
  await setView(page, at, 16)
  await testid(page, 'map-list').click()
  await expect(testid(page, 'list-count').first()).toBeVisible()
  const ids = await page.locator('[data-testid^="place-row-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')!.slice('place-row-'.length)))
  await closeSheet(page)
  return ids
}

/** A place's card from the list's search (an added place has no place line, which support/map's helper waits for). */
async function openFromSearch(page: Page, search: string, id: string): Promise<void> {
  await toMap(page)
  await testid(page, 'map-list').click()
  await testid(page, 'list-search').fill(search)
  await expect(testid(page, 'list-count').first()).toContainText(/match/)
  await testid(page, `place-row-${id}`).click()
  await expect(testid(page, 'layer-card')).toBeVisible()
  await expect(testid(page, 'card-loading')).toHaveCount(0)
}

/** What the server holds of a proposal: state, reason, name, final name. */
function proposalOnServer(clientId: string): string[] {
  return serverRows(`SELECT state || '|' || COALESCE(reason, '') || '|' || name || '|' || COALESCE(final_name, '') FROM proposals WHERE id = '${clientId}'`)
}
const itemOf = (clientId: string): string => serverRows(`SELECT seq FROM proposals WHERE id = '${clientId}'`)[0] ?? ''

/** On /review/places the reviewer finds the proposal by its item and accepts it (with a new name, if given) or does not, with a reason. */
async function reviewPlace(page: Page, clientId: string, d: { accept: true; name?: string } | { reject: string }): Promise<void> {
  await page.goto('/review/places')
  const form = page.locator(`form[action="/review/places/decide"]:has(input[name="item"][value="${itemOf(clientId)}"])`).first()
  await expect(form, 'the proposal is in the review queue').toBeVisible()
  if ('accept' in d) {
    if (d.name !== undefined) {
      await form.locator('details.edit > summary').click() // what will go on the map is folded away until it is to be changed
      await form.locator('input[name="name"]').fill(d.name)
    }
    await form.locator('button[name="decision"][value="accept"]').click()
  } else {
    await form.locator('select[name="reason"]').selectOption(d.reject)
    await form.locator('button[name="decision"][value="reject"]').click()
  }
  await page.waitForLoadState()
}

/** The square pin's state as its label says it, or null with no such pin. */
const pinState = async (page: Page, clientId: string): Promise<string | null> => (await ownPin(page, clientId))?.label ?? null

test.describe('adding a place, through the real server', () => {
  test.beforeEach(() => {
    test.skip(MAIL_DIR === '' || STATE_DIR === '', 'the harness did not start the server')
  })

  test('BE-PLACE-01 a signed-in person adds a place with the cross: a square pin on their map, a row in their list and under "Added by you" at once, still there after a restart and offline; the reviewer corrects its name and accepts it on /review/places; the sender sees "Accepted" and what was changed; another person sees nothing of it before or after [REQ-23][REQ-14]', async ({ page, context, browser }) => {
    test.setTimeout(240_000)
    const email = `placer${Date.now()}@example.test`
    const at = { lat: 54.53013, lon: -3.01127 }
    const net = await controlNetwork(context)
    await startOnMap(page, { hooks: FAST })
    await signInAs(page, browser, email)

    const id = await addPlace(page, { at, layer: 'rocks', name: 'Knee-high carved boulder', agree: true })
    await expect(page.locator('.toast-text')).toHaveText(words('propose.saved'))
    const pin = (await ownPin(page, id))!
    expect([pin.lat, pin.lon]).toEqual([at.lat, at.lon])
    await expect(testid(page, `own-pin-${id}`)).toBeVisible()
    expect(await listIdsAround(page, at)).toContain(`ir-${id}`)
    expect(await addedByYou(page)).toEqual([`ir-${id}`])
    await expect.poll(() => proposalOnServer(id), { message: 'the proposal on the server', timeout: 30_000 }).toEqual(['pending||Knee-high carved boulder|'])
    expect(await myPlaceState(page, id)).toBe(words('place_mine.state.shown'))
    await expect(testid(page, 'myplace-pos')).toHaveText(words('place_mine.pos_map'))
    await expect(testid(page, 'myplace-note')).toHaveText(NOTE)

    // A restart, then no connection: all still there, the card included.
    await reloadApp(page)
    await net.off(page)
    await toMap(page)
    await setView(page, at, 17)
    await expect(testid(page, `own-pin-${id}`)).toBeVisible()
    await testid(page, `own-pin-${id}`).click()
    await expect(testid(page, 'myplace-card')).toHaveAttribute('data-client-id', id)
    expect(await listIdsAround(page, at)).toContain(`ir-${id}`)
    expect(await addedByYou(page)).toEqual([`ir-${id}`])
    await net.on(page)

    // Another person, on a phone of their own, signed in to their own account: nothing of it.
    const other = await anotherPhone(browser, FAST)
    const otherEmail = `neighbour${Date.now()}@example.test`
    try {
      await signInAs(other.page, browser, otherEmail)
      await toMap(other.page)
      await setView(other.page, at, 17)
      expect(await ownPins(other.page)).toEqual([])
      expect(await listIdsAround(other.page, at)).not.toContain(`ir-${id}`)
      expect(await addedByYou(other.page)).toEqual([])

      // The reviewer corrects the name and accepts it.
      const reviewer = await reviewerSignsIn(browser)
      try {
        await reviewPlace(reviewer.page, id, { accept: true, name: 'Carved boulder at Hause Gill' })
      } finally {
        await reviewer.context.close()
      }
      expect(proposalOnServer(id)).toEqual(['accepted||Knee-high carved boulder|Carved boulder at Hause Gill'])

      // The sender: Accepted, with the name it was accepted under and the line saying the name was changed.
      await reloadApp(page)
      await expect.poll(() => myPlaceState(page, id), { timeout: 30_000 }).toBe(words('place_mine.state.accepted'))
      await expect(testid(page, 'layer-card').getByRole('heading').first()).toHaveText('Carved boulder at Hause Gill')
      await expect(testid(page, 'myplace-changed')).toHaveText(words('place_mine.changed', { what: words('place_mine.changed_name') }))
      await toMap(page)
      await setView(page, at, 17)
      await expect.poll(() => pinState(page, id)).toContain('Carved boulder at Hause Gill')

      // The other person, after a restart: still nothing.
      await reloadApp(other.page)
      await toMap(other.page)
      await setView(other.page, at, 17)
      expect(await ownPins(other.page)).toEqual([])
      expect(await listIdsAround(other.page, at)).not.toContain(`ir-${id}`)
      expect(await addedByYou(other.page)).toEqual([])
    } finally {
      await other.context.close()
    }
  })

  test('BE-PLACE-02 with no connection a place added with "Use my position" is on the map at once and waits; back online it is sent once, and an answer lost after the server stored it leaves one proposal, not two [REQ-23][REQ-05]', async ({ page, context, browser }) => {
    test.setTimeout(180_000)
    const email = `offlineplacer${Date.now()}@example.test`
    const here = { lat: 54.20113, lon: -2.40217 }
    await context.grantPermissions(['geolocation'])
    await context.setGeolocation({ latitude: here.lat, longitude: here.lon, accuracy: 8 })
    const net = await controlNetwork(context)
    const block = { on: false }
    await context.route(
      (url) => isLocal(url) && /^\/v1\/(places|me\/places|reports|sync)/.test(url.pathname),
      (route) => (block.on ? route.abort('internetdisconnected') : route.continue()),
    )
    await startOnMap(page, { hooks: FAST })
    await signInAs(page, browser, email)

    block.on = true
    await net.off(page)
    await clearHostRequests(page)
    const id = await addPlace(page, { at: 'gps', layer: null, name: 'Spring under the hawthorn', agree: true })
    await expect(page.locator('.toast-text')).toHaveText(words('propose.saved_offline'))
    const pin = (await ownPin(page, id))!
    expect([pin.lat, pin.lon]).toEqual([here.lat, here.lon])
    expect(pin.label).toContain(words('place_mine.state.waiting'))
    expect(await myPlaceState(page, id)).toBe(words('place_mine.state.waiting'))
    await expect(testid(page, 'myplace-pos')).toHaveText(words('place_mine.pos_gps', { n: 8 }))
    await expect(testid(page, 'myplace-layer')).toHaveText(words('place_mine.layer_none'))
    expect(proposalOnServer(id)).toEqual([])
    expect((await hostRequests(page)).filter((r) => r.path.startsWith('/v1/places'))).toEqual([])

    // Back online, with the first answer lost after the server stored the proposal.
    await control(page, 'proxy', { mode: 'drop-once', path: '/v1/places' })
    block.on = false
    await net.on(page)
    const sends = async (): Promise<number> => (await hostRequests(page)).filter((r) => r.method === 'POST' && r.path === '/v1/places').length
    await expect.poll(sends, { message: 'the proposal sent again after its lost answer', timeout: 30_000 }).toBe(2)
    await expect.poll(() => proposalOnServer(id), { timeout: 20_000 }).toEqual(['pending||Spring under the hawthorn|'])
    expect(serverRows(`SELECT COUNT(*) FROM proposals p JOIN users u ON u.id = p.user_id WHERE u.email = '${email}'`)).toEqual(['1'])
    expect(serverRows(`SELECT method || ':' || COALESCE(acc_m, '') || ':' || COALESCE(layer, '-') FROM proposals WHERE id = '${id}'`)).toEqual(['gps:8:-'])
    // sent with no layer ("I'm not sure"), so it waits for one to be chosen
    await expect.poll(() => myPlaceState(page, id), { timeout: 20_000 }).toBe(words('place_mine.state.pending'))

    // Sent once: another run of the engine sends nothing more.
    await page.evaluate(() => (window as unknown as { __IR_TEST__: { api: { sync?: { trigger(r: string): Promise<void> } } } }).__IR_TEST__.api.sync?.trigger('test'))
    await api(page, (a) => (a as { idle(): Promise<void> }).idle())
    expect(await sends()).toBe(2)
  })

  test('BE-PLACE-03 not accepted: the sender sees it with the reason on the map and under "Added by you", on a second phone signed in to the same account too, while nobody else does; removing it on that phone takes it from the server and, at the next refresh, from the first phone [REQ-23][REQ-14]', async ({ page, context, browser }) => {
    test.setTimeout(240_000)
    const email = `notaccepted${Date.now()}@example.test`
    const at = { lat: 53.40071, lon: -1.90133 }
    await controlNetwork(context)
    await startOnMap(page, { hooks: FAST })
    await signInAs(page, browser, email)
    const id = await addPlace(page, { at, layer: 'wells', name: 'Well behind the chapel', agree: true })
    await expect.poll(() => proposalOnServer(id), { timeout: 30_000 }).toEqual(['pending||Well behind the chapel|'])

    const reviewer = await reviewerSignsIn(browser)
    try {
      await reviewPlace(reviewer.page, id, { reject: 'unconfirmed' })
    } finally {
      await reviewer.context.close()
    }
    expect(proposalOnServer(id)).toEqual(['rejected|unconfirmed|Well behind the chapel|'])
    const notAccepted = words('place_mine.state.rejected', { reason: words('place_mine.reason.unconfirmed') })

    await reloadApp(page)
    await expect.poll(() => myPlaceState(page, id), { timeout: 30_000 }).toBe(notAccepted)
    await toMap(page)
    await setView(page, at, 17)
    await expect.poll(() => pinState(page, id)).toContain(notAccepted)

    // The same account on a second phone: it comes from the server, marked so.
    const second = await anotherPhone(browser, FAST)
    const stranger = await anotherPhone(browser, FAST)
    try {
      await signInAs(second.page, browser, email)
      await expect.poll(() => addedByYou(second.page), { timeout: 30_000 }).toEqual([`ir-${id}`])
      expect(await myPlaceState(second.page, id)).toBe(notAccepted)
      await toMap(second.page)
      await setView(second.page, at, 17)
      await expect.poll(() => pinState(second.page, id)).toContain(notAccepted)

      // Nobody else: a phone never signed in.
      await toMap(stranger.page)
      await setView(stranger.page, at, 17)
      expect(await ownPins(stranger.page)).toEqual([])
      expect(await listIdsAround(stranger.page, at)).not.toContain(`ir-${id}`)

      // Removed on the second phone: gone there at once, and from the server.
      await myPlaceState(second.page, id)
      await testid(second.page, 'myplace-remove').click()
      await expect(testid(second.page, 'dialog')).toContainText(words('place_mine.remove_sent'))
      await testid(second.page, 'dialog-confirm').click()
      await expect(second.page.locator('.toast-text')).toHaveText(words('place_mine.removed'))
      expect(await addedByYou(second.page)).toEqual([])
      await expect.poll(() => proposalOnServer(id), { message: 'the proposal gone from the server', timeout: 30_000 }).toEqual([])
      await toMap(second.page)
      await setView(second.page, at, 17)
      expect(await ownPin(second.page, id)).toBeNull()
    } finally {
      await second.context.close()
      await stranger.context.close()
    }

    // The first phone, at its next refresh (a start): gone too.
    await reloadApp(page)
    await expect.poll(() => addedByYou(page), { timeout: 30_000 }).toEqual([])
    await toMap(page)
    await setView(page, at, 17)
    expect(await ownPin(page, id)).toBeNull()
  })

  test('BE-PLACE-05 offered where a place already stands, the form lists it and "This is the one" opens that place\'s card instead, with the hint to log a visit; the visit log reaches the server and no proposal does [REQ-23]', async ({ page, context, browser }) => {
    test.setTimeout(180_000)
    const email = `alreadythere${Date.now()}@example.test`
    const there = fixturePlace('wd-q4274972') // Wookey Hole Caves
    await controlNetwork(context)
    await startOnMap(page, { hooks: FAST })
    await signInAs(page, browser, email)
    await toMap(page)
    await testid(page, 'map-menu').click()
    await testid(page, 'menu-add_place').click()
    await testid(page, 'place-agree-yes').click()
    await setView(page, { lat: there.lat + 0.0003, lon: there.lon }, 17) // about 33 m north of its pin
    await testid(page, 'pick-use').click()
    await expect(testid(page, 'layer-propose')).toBeVisible()
    await expect(testid(page, `propose-near-${there.id}`)).toContainText(there.name)
    await testid(page, 'propose-name').fill('Wookey Hole')
    await testid(page, `propose-same-${there.id}`).click()
    // something was typed: asked first
    await testid(page, 'dialog-confirm').click()
    await expect(testid(page, 'layer-propose')).toHaveCount(0)
    await expect(testid(page, 'layer-card')).toBeVisible()
    await expect(testid(page, 'layer-card').getByRole('heading').first()).toHaveText(there.name)
    await expect(page.locator('.toast-text')).toHaveText(words('propose.same_snack'))
    expect(await ownPins(page)).toEqual([])

    await testid(page, 'card-log').click()
    await expect(testid(page, 'log-form')).toBeVisible()
    await testid(page, 'log-outcome-found').check()
    await testid(page, 'log-send').click()
    await expect(testid(page, 'layer-log')).toHaveCount(0, { timeout: 15_000 })
    await expect
      .poll(() => serverRows(`SELECT r.place_id || ':' || r.outcome FROM reports r JOIN users u ON u.id = r.user_id WHERE u.email = '${email}'`), { timeout: 20_000 })
      .toEqual([`${there.id}:found`])
    expect(serverRows(`SELECT COUNT(*) FROM proposals p JOIN users u ON u.id = p.user_id WHERE u.email = '${email}'`)).toEqual(['0'])
  })

  test('BE-PLACE-04 the round trip into the map\'s data: accepted with a corrected name, exported by the server\'s own command, applied and built by the owner\'s scripts, and taken by the app as an update of its places: one ordinary pin under its ir- id, credited as added through the app, marked visited for its sender, no square beside it; for another person too [REQ-23][REQ-13]', async ({ page, context, browser }) => {
    test.setTimeout(300_000)
    const email = `roundtrip${Date.now()}@example.test`
    const at = { lat: 52.90127, lon: -1.20311 }
    const accepted = 'Gritstone tor by the old quarry'
    await controlNetwork(context)
    await startOnMap(page, { hooks: FAST })
    await signInAs(page, browser, email)
    const id = await addPlace(page, { at, layer: 'rocks', name: 'Big rock by quarry', agree: true })
    await expect.poll(() => proposalOnServer(id), { timeout: 30_000 }).toEqual(['pending||Big rock by quarry|'])
    const reviewer = await reviewerSignsIn(browser)
    try {
      await reviewPlace(reviewer.page, id, { accept: true, name: accepted })
    } finally {
      await reviewer.context.close()
    }

    // The owner's programs.
    const work = mkdtempSync(join(tmpdir(), 'rocks-export-'))
    let other: { context: BrowserContext; page: Page } | null = null
    try {
      const file = join(work, 'corrections.json')
      const exp = exportForMap(file)
      const mine = (exp.places ?? []).find((p) => p.id === `ir-${id}`)
      // The sender's note is the description, as the review page offered it and the reviewer left it (decision I-53:
      // the note is published with the place; the rules the sender agreed to, version 2, say so). Nothing of who sent it.
      expect(mine, 'the export holds the accepted place').toEqual({ id: `ir-${id}`, layer: 'rocks', name: accepted, ll: [at.lat, at.lon], about: NOTE, added: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) })
      expect(JSON.stringify(exp)).not.toContain(email)
      const built = buildDataWithAddedPlaces(file)
      expect(built.applied).toContain(`+ app place ir-${id} ${accepted}: added`)
      expect(built.records.rocks?.find((r) => r.id === `ir-${id}`)).toMatchObject({ name: accepted, ll: [at.lat, at.lon], about: NOTE, src: `interesting-rocks ir-${id}` })

      // Another person's phone, before the update: nothing there.
      other = await anotherPhone(browser, FAST)
      await toMap(other.page)
      await setView(other.page, at, 17)
      expect(await publicPinsAt(other.page, at)).toBe(0)

      // The data address now serves the new places; each phone takes them as an update.
      await control(page, 'data', { scenario: 'places' })
      for (const p of [page, other.page]) {
        await nav(p, '/settings/data')
        await expect(testid(p, 'data-page')).toBeVisible()
        // "Ask me first", so the check offers and Update now downloads (as data-update.e2e.ts does)
        await testid(p, 'data-mode').getByLabel(words('data.mode_ask')).check()
        await testid(p, 'data-check').click()
        await expect(testid(p, 'data-update')).toBeVisible({ timeout: 20_000 })
        await testid(p, 'data-update').click()
        await expect(testid(p, 'data-line')).toContainText(words('data.done', { n: built.places.toLocaleString('en-GB'), date: '@' }).split(', from')[0]!, { timeout: 30_000 })
        await expect(testid(p, 'data-status')).toContainText(words('data.count', { n: built.places.toLocaleString('en-GB') }))
      }

      // The sender: one ordinary pin under the ir- id, no square, the card of a public place saying who added it,
      // and the visited mark the form asked for, synced.
      await toMap(page)
      await setView(page, at, 17)
      await expect.poll(() => publicPinsAt(page, at), { message: 'one public pin where the place was added' }).toBe(1)
      expect(await ownPin(page, id)).toBeNull()
      await expect(testid(page, `own-pin-${id}`)).toHaveCount(0)
      await openFromSearch(page, 'gritstone tor', `ir-${id}`)
      await expect(testid(page, 'layer-card').getByRole('heading').first()).toHaveText(accepted)
      await expect(testid(page, 'card-added-app')).toHaveText(words('card.added_app'))
      await expect(testid(page, 'card-added-by-you')).toHaveText(words('card.added_by_you'))
      await expect(testid(page, 'card-visit-done')).toBeVisible()
      await expect
        .poll(() => serverRows(`SELECT s.kind || ':' || s.place_id || ':' || s.present FROM sync_items s JOIN users u ON u.id = s.user_id WHERE u.email = '${email}'`), { timeout: 20_000 })
        .toEqual([`visited:ir-${id}:1`])
      // Its row under "Added by you" now opens the public card.
      expect(await addedByYou(page)).toEqual([`ir-${id}`])
      await testid(page, `places-row-ir-${id}`).click()
      await expect(testid(page, 'card-added-by-you')).toBeVisible()
      await expect(testid(page, 'myplace-card')).toHaveCount(0)

      // The other person: the same ordinary pin, credited, not theirs, not visited.
      await toMap(other.page)
      await setView(other.page, at, 17)
      await expect.poll(() => publicPinsAt(other!.page, at)).toBe(1)
      await openFromSearch(other.page, 'gritstone tor', `ir-${id}`)
      await expect(testid(other.page, 'layer-card').getByRole('heading').first()).toHaveText(accepted)
      await expect(testid(other.page, 'card-added-app')).toHaveText(words('card.added_app'))
      await expect(testid(other.page, 'card-added-by-you')).toHaveCount(0)
      // what the sender wrote about it is there for the next visitor
      await expect(testid(other.page, 'card-about')).toHaveText(NOTE)
      await expect(testid(other.page, 'card-visit-mark')).toBeVisible()
    } finally {
      // The data address is the host's, shared by every test file: the others expect the snapshot the app shipped with.
      await control(page, 'data', { scenario: 'v1' })
      await other?.context.close()
      rmSync(work, { recursive: true, force: true })
    }
  })
})
