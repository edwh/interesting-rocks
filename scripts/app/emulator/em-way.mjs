#!/usr/bin/env node
// EM-WAY-01 (ux.md S-10, architecture.md D-ARCH-07): Which way? on a real Android system turns its arrow from the phone's
// own sensors, read by the ir-alerts plugin, and never says "No compass found". The phone is put 1 km south of the Angel
// of the North (fixture APK), the place link opens the card, Directions opens Which way?, and the emulator's
// accelerometer and magnetometer are set for a phone lying flat facing east, then north, then held upright facing west.
// The place lies due north, so the arrow must turn to 270, 0 and 90 degrees. The map of the lower half must be there.
// Screens are saved as build/emulator/way-*.png.
//
//   node scripts/app/emulator/em-way.mjs        prints PASSED or FAILED (the fixture APK must be installed)
import { join } from 'node:path'
import { OUT, adb, appPid, appState, emulatorSh, scenario, sendLink, settledScreenshot, sleep, until } from './lib/emu.mjs'
import { freshApp } from './lib/alerts.mjs'
import { attach, count, tapTestId } from './lib/webview.mjs'

const ANGEL = { id: 'angel-of-the-north', lat: 54.91412, lon: -1.58952 }
/** 1 km south of the Angel: it lies due north. */
const HERE = [ANGEL.lat - 1000 / 111_195, ANGEL.lon]

/** Earth's field here, in microtesla: about 18 level, towards magnetic north, and 46 downwards. */
const LEVEL = 18
const DOWN = 46

/**
 * The emulator's sensors for a phone in a pose. Phone axes: x to the right edge, y to the top edge, z out of the screen.
 * `flat`: lying screen up, top edge towards `deg`. `upright`: held in front of the face, its back towards `deg`.
 */
function pose(kind, deg) {
  const r = (deg * Math.PI) / 180
  // North in the phone's axes, for a phone facing deg: level part only.
  const ahead = Math.cos(r) // how much of north lies straight ahead
  const right = -Math.sin(r) // and to the right
  let g, m
  if (kind === 'flat') {
    g = [0, 0, 9.81]
    m = [LEVEL * right, LEVEL * ahead, -DOWN]
  } else {
    // Upright: the top edge points up and the back points ahead, so "ahead" is minus z.
    g = [0, 9.81, 0]
    m = [LEVEL * right, -DOWN, -LEVEL * ahead]
  }
  const f = (v) => v.map((x) => x.toFixed(3)).join(':')
  adb(['emu', 'sensor', 'set', 'acceleration', f(g)])
  adb(['emu', 'sensor', 'set', 'magnetic-field', f(m)])
}

const apart = (a, b) => Math.abs(((((a - b) % 360) + 540) % 360) - 180)

await scenario('EM-WAY-01', 'Which way? turns its arrow from the phone\'s own compass and does not say there is none [REQ-06]', async (note) => {
  pose('flat', 0)
  await freshApp({ explore: false, settings: null, high: false })
  emulatorSh('geo', String(HERE[0]), String(HERE[1]))
  const page = await attach(appPid())
  sendLink(`interestingrocks://place/${ANGEL.id}`)
  await until('the place card', async () => ((await appState()).layerDepth >= 1 ? true : null), { timeoutMs: 30_000, everyMs: 500 })
  await tapTestId(page, 'card-directions')
  await until('Which way? with a distance', async () => (await count(page, 'way-distance')) > 0, { timeoutMs: 60_000, everyMs: 500 })
  note(`distance ${await page.eval(`document.querySelector('[data-testid="way-distance"]').innerText`)}, direction ${await page.eval(`document.querySelector('[data-testid="way-direction"]').innerText`)}`)
  const mapThere = await until('the map in the lower half', async () => ((await count(page, 'way-mapview')) > 0 ? true : null), { timeoutMs: 20_000, everyMs: 500 })
  note(`map in the lower half: ${mapThere}`)

  const rotation = () => page.eval(`Number(document.querySelector('[data-testid="bearing-arrow"]').getAttribute('data-rotation'))`)
  let sawNorthUp = false
  for (const [kind, deg, want] of [['flat', 90, 270], ['flat', 0, 0], ['upright', 270, 90]]) {
    pose(kind, deg)
    const got = await until(`the arrow at ${want} with the phone ${kind} facing ${deg}`, async () => {
      if ((await count(page, 'way-note-northup')) > 0) sawNorthUp = true
      const r = await rotation()
      return apart(r, want) < 6 ? r : null
    }, { timeoutMs: 20_000, everyMs: 300 })
    note(`${kind} facing ${deg}: arrow at ${got.toFixed(1)} (wanted ${want})`)
    await settledScreenshot(join(OUT, `way-${kind}-${deg}.png`))
  }
  // Two seconds more, still: the readings keep coming, so the note stays away.
  await sleep(3000)
  if ((await count(page, 'way-note-northup')) > 0) sawNorthUp = true
  const calibrate = (await count(page, 'way-note-calibrate')) > 0
  note(`"No compass found" shown at any point after the first reading: ${sawNorthUp}; "The compass seems unsure": ${calibrate}`)
  if (sawNorthUp) throw new Error('"No compass found" showed while the sensors were sending')
  page.close?.()
}, { network: false })
