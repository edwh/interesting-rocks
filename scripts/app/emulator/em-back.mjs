#!/usr/bin/env node
// EM-BACK-01: the Android back button closes the top layer first and only then leaves the app.
// A layer is opened with the debug command open-layer; the app reports its layer depth with beacon-state.
//
//   node scripts/app/emulator/em-back.mjs        prints PASSED or FAILED
import { adb, appState, forceStop, launch, resumed, scenario, sendLink, until, waitBeacon, waitReady } from './lib/emu.mjs'

const back = () => adb(['shell', 'input', 'keyevent', 'KEYCODE_BACK'])
const depth = async () => (await appState()).layerDepth

await scenario('EM-BACK-01', 'the back button closes a layer before it leaves the app [REQ-03]', async (note) => {
  forceStop()
  const { since } = launch()
  await waitReady(since)

  // A first start has the Welcome sheet open; whatever is open, the rule is the same.
  let d0 = await depth()
  note(`layers open at the start: ${d0}`)
  while (d0 > 0) {
    back()
    const want = d0 - 1
    await until(`the layer depth to fall to ${want}`, async () => (await depth()) === want, { timeoutMs: 20_000, everyMs: 300 })
    if (!resumed()) throw new Error('the back button left the app while a layer was still open')
    d0 = want
  }

  const t0 = sendLink('interestingrocks://debug/open-layer?kind=menu')
  await until('the menu layer to open', async () => (await depth()) === 1, { timeoutMs: 20_000, everyMs: 300 })
  note('the menu layer is open (depth 1)')

  back()
  await until('the menu layer to close', async () => (await depth()) === 0, { timeoutMs: 20_000, everyMs: 300 })
  if (!resumed()) throw new Error('the first back press left the app instead of closing the layer')
  note('first back press: the layer closed and the app is still in front')

  back()
  await until('the app to leave the screen', () => !resumed(), { timeoutMs: 20_000, everyMs: 400 })
  note('second back press, nothing open: the app left the screen')
  void t0
  void waitBeacon
})
