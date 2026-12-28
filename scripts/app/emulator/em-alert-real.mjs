#!/usr/bin/env node
// EM-ALERT-11: exploring on the real snapshot of about 120,000 places (the APK that make apk builds), from a first start to
// an alert: the plugin loads the real points file and the real places database, the notice says how many places it
// watches, and a walk past a lone holy well gives one alert with the layer's name. The time the load took is recorded.
//
//   node scripts/app/emulator/em-alert-real.mjs        prints PASSED or FAILED
import { join } from 'node:path'
import { OUT, deviceNowMs, scenario } from './lib/emu.mjs'
import { REAL_APK, PLACES, alertNotifications, approach, collapseShade, debugLink, diagnose, dumpState, freshApp, goHome, shadeShot, statusNotice, walk, waitNotification } from './lib/alerts.mjs'
import { record } from './lib/emu.mjs'

const W = PLACES.ourLady
const ROUTE = approach(W, { fromM: 600, endM: 25, steps: 4 })

await scenario('EM-ALERT-11', 'on the real snapshot of about 120,000 places exploring starts, watches the places around and alerts at a holy well [REQ-12]', async (note) => {
  const t0 = deviceNowMs()
  await freshApp({ explore: false, parkAt: ROUTE[0] })
  const sent = deviceNowMs()
  debugLink('explore-start')
  const { until } = await import('./lib/emu.mjs')
  const running = await until('exploring to run', async () => {
    const s = await dumpState()
    return s.status.state === 'running' && s.status.lastFixAtMs !== null ? s : null
  }, { timeoutMs: 60_000, everyMs: 400 })
  const loadMs = deviceNowMs() - sent
  const places = running.status.watching?.places
  const notice = statusNotice()
  note(`from the start command to running with a first position: ${loadMs} ms (polling every 0.4 s, so up to that much late); the data is ${running.status.dataVersion}`)
  // The notice names the nearest place it watches, how far and which way (ux.md S-18).
  if (!/^.+, (\d+ yards|\d+\.\d miles?) [a-z-]+$/.test((notice?.text ?? '').split('\n')[0]) || !(places >= 1)) throw new Error(`the notice says "${notice?.text}" and the plugin watches ${JSON.stringify(running.status.watching)}`)
  note(`the notice says "${notice.text}" (the plugin watches ${places} places within ${running.status.watching.withinM} m)`)
  if (!/^\d{4}-\d{2}-\d{2}\.\d+\.[0-9a-f]{8}$/.test(running.meta.data_version ?? '')) throw new Error(`the plugin holds data ${running.meta.data_version}, not the real snapshot`)
  record('alerts-real', { startToRunningMs: loadMs, watching: places, dataVersion: running.meta.data_version, firstStartToRunningMs: deviceNowMs() - t0 })

  await goHome()
  await walk(ROUTE.slice(1))
  const a = await waitNotification('the alert', (n) => n.tag?.startsWith('alert-') && !n.summary, { timeoutMs: 60_000 })
  if (a.title !== W.name || !/^Holy wells, about \d+ yards north$/.test(a.text ?? '')) throw new Error(`the alert is "${a.title}: ${a.text}"`)
  // Signed out (a fresh app), so no Mark visited (I-25).
  if (a.channel !== 'nearby_buzz_v1' || a.actions.join() !== 'Directions,Not now') throw new Error(`channel ${a.channel}, actions ${a.actions}`)
  if (alertNotifications().length !== 1) throw new Error('more than one alert')
  note(`one alert on the real data: "${a.title}: ${a.text}", ${a.actions.join(' | ')}`)
  const shot = await shadeShot('shade-real-snapshot-alert.png')
  note(`screenshot: ${shot}`)
  collapseShade()
  void join
  void OUT
}, { apk: REAL_APK, onFail: diagnose })
