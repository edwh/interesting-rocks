import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { BrowserContext, Page } from '@playwright/test'
import { api, startApp, testid } from './support/harness'
import { goOffline, reloadApp, startOnMap } from './support/map'
import { repoRoot } from './support/ports'

// The oldest app the server works with (REQ-26, docs/app/app-versions.md, ux.md S-28), against the real server: its
// rules are set with `rocks-server app-version`, as on the host, and the app asks E53 at start. The browser build is
// the platform "web". Each test puts the rules back to none before it ends, and waits until the server says so: they
// apply to every other test of the run.

const VERSION = readFileSync(join(repoRoot(), 'VERSION'), 'utf8').trim()
const PLAY = 'https://play.google.com/store/apps/details?id=io.github.edwh.interestingrocks'

/** `rocks-server app-version …` with the server's own settings, as the host runs it. */
function rule(...args: string[]): void {
  const bin = process.env.IR_SERVER_BIN ?? ''
  if (bin === '') throw new Error('IR_SERVER_BIN is not set: the harness did not build the server')
  const settings = JSON.parse(process.env.IR_SERVER_SETTINGS ?? '{}') as Record<string, string>
  const r = spawnSync(bin, ['app-version', ...args], { env: { ...process.env, ...settings }, encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`rocks-server app-version ${args.join(' ')} failed (exit ${r.status}): ${r.stderr}\n${r.stdout}`)
}

/** What E53 tells this version of the app, asked as the app asks (its agent names the version and the platform). */
async function e53(): Promise<{ upgrade: boolean; recommend: boolean }> {
  const res = await fetch(`http://127.0.0.1:${process.env.IR_PORT_SERVER}/v1/app-version`, {
    headers: { 'user-agent': `InterestingRocks/${VERSION} (web)` },
  })
  return (await res.json()) as { upgrade: boolean; recommend: boolean }
}

/** The server reads its rules again within ten seconds: wait until E53 gives the answer wanted. */
async function serverSays(want: { upgrade: boolean; recommend: boolean }): Promise<void> {
  await expect.poll(e53, { timeout: 20_000, message: 'the rule the server gives' }).toEqual(expect.objectContaining(want))
}

async function noRules(): Promise<void> {
  rule('min', 'web', 'off')
  rule('recommend', 'web', 'off')
  await serverSays({ upgrade: false, recommend: false })
}

/** The browser's links adapter calls window.open; record the calls and let none through. */
async function spyOnLinks(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const w = window as unknown as { __opened: unknown[][]; open: (...a: unknown[]) => null }
    w.__opened = []
    w.open = (...a: unknown[]) => (w.__opened.push(a), null)
  })
}
const opened = (page: Page) => page.evaluate(() => (window as unknown as { __opened: unknown[][] }).__opened.map((a) => a[0]))

test.describe('the oldest app the server works with', () => {
  // A browser drops the agent the app's fetch names (the phones send their requests through native HTTP, which keeps
  // it), so the browser itself presents the agent of this version on the platform "web".
  test.use({ userAgent: `InterestingRocks/${VERSION} (web)` })
  test.afterEach(noRules)

  test('BE-UPGRADE-01 below the minimum the app opens on the Update screen alone: the app under it is inert, back does not close it, Update opens the store, it stays with no connection, and goes once the minimum is lowered [REQ-26]', async ({ page, context }) => {
    rule('min', 'web', '99.0.0')
    await serverSays({ upgrade: true, recommend: false })
    await spyOnLinks(context)
    await startApp(page)

    await expect(testid(page, 'update-screen')).toBeVisible()
    await expect(testid(page, 'update-screen')).toHaveAttribute('role', 'alertdialog')
    await expect(page.getByRole('heading', { name: 'Update Interesting Rocks' })).toBeVisible()
    await expect(testid(page, 'update-screen')).toContainText('Everything saved on your phone is kept.')
    await expect(testid(page, 'update-button')).toBeFocused()
    // Nothing else can be used, and the advertisement slot is not shown under it.
    await expect(testid(page, 'app-root')).toHaveAttribute('inert', '')
    await expect(testid(page, 'app-root')).toHaveAttribute('aria-hidden', 'true')
    await expect(testid(page, 'ad-slot')).toHaveCount(0)

    // Back (and Escape in a browser) leaves the screen where it is.
    await api(page, (a) => (a as { pressBack(): Promise<unknown> }).pressBack())
    await page.keyboard.press('Escape')
    await expect(testid(page, 'update-screen')).toBeVisible()

    await testid(page, 'update-button').click()
    await expect.poll(() => opened(page)).toEqual([PLAY])

    // Kept with the installed version: with no connection, the server out of reach too, the app opens on the screen again.
    await goOffline(context)
    let asked = 0
    await context.route('**/v1/**', (r) => {
      asked++
      return r.abort('internetdisconnected')
    })
    await reloadApp(page)
    await expect(testid(page, 'update-screen')).toBeVisible()
    await expect.poll(() => asked, { message: 'the app tried the server' }).toBeGreaterThan(0)

    // The minimum lowered: the next start, with a connection, asks again (however recently it asked) and the screen goes.
    await context.unrouteAll()
    await context.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => true })
    })
    rule('min', 'web', 'off')
    await serverSays({ upgrade: false, recommend: false })
    await reloadApp(page)
    await expect(testid(page, 'update-screen')).toHaveCount(0)
    await expect(testid(page, 'app-root')).not.toHaveAttribute('inert', '')
  })

  test('BE-UPGRADE-02 below the recommended version there is one line over the map: Update opens the store, Close puts it away for that version, also after a restart [REQ-26]', async ({ page, context }) => {
    rule('recommend', 'web', '99.0.0')
    await serverSays({ upgrade: false, recommend: true })
    await spyOnLinks(context)
    await startOnMap(page, { hooks: { keepDb: true } })

    const line = testid(page, 'banner-update')
    await expect(line).toBeVisible()
    await expect(line).toContainText('A newer version of Interesting Rocks is available.')
    await expect(testid(page, 'update-screen')).toHaveCount(0)
    await line.getByRole('button', { name: 'Update' }).click()
    await expect.poll(() => opened(page)).toEqual([PLAY])

    await line.getByRole('button', { name: 'Close' }).click()
    await expect(line).toHaveCount(0)
    await reloadApp(page)
    await expect(testid(page, 'map')).toBeVisible()
    await expect(testid(page, 'banner-update')).toHaveCount(0)
  })
})
