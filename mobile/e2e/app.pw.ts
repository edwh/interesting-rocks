import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const version = readFileSync(join(__dirname, '..', '..', 'VERSION'), 'utf8').trim()

test('the page loads with the name, version and a distance', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('app-name')).toHaveText('Interesting Rocks')
  await expect(page.getByTestId('app-version')).toHaveText(`Version ${version}`)
  await expect(page.getByTestId('distance')).toContainText('London to Cerne Abbas')
})

test('/v1/health reaches the real Go server through the proxy', async ({ request }) => {
  const res = await request.get('/v1/health')
  expect(res.status()).toBe(200)
  const body = await res.json()
  expect(body.ok).toBe(true)
  expect(body.version).toBe(version)
  expect(Date.parse(body.time)).not.toBeNaN()
})
