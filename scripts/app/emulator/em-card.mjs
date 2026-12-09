#!/usr/bin/env node
// EM-CARD-01: a place link opens the place card over the map, read from the places database on the phone.
// The beacon-state shows a layer open; the screen is saved to build/emulator/place-card.png for a person to look at
// (the WebView cannot be read by uiautomator, so the words on it are checked by eye and by the browser tests).
//
//   node scripts/app/emulator/em-card.mjs        prints PASSED or FAILED
import { join } from 'node:path'
import { OUT, appState, forceStop, launch, netOff, scenario, sendLink, settledScreenshot, until, waitReady } from './lib/emu.mjs'
import { closeFirstStart } from './lib/alerts.mjs'

await scenario('EM-CARD-01', 'a place link opens the place card [REQ-03][REQ-04]', async (note) => {
  forceStop()
  const { since } = launch()
  await waitReady(since)
  // Close whatever the start opened (the Welcome sheet on a first start, and the offer of nearby alerts after it, I-27).
  await closeFirstStart(since)
  await netOff()
  note('network off: the card must come from the phone alone')
  sendLink('interestingrocks://place/wd-q1055469')
  const s = await until('the place card layer to open', async () => {
    const st = await appState()
    return st.layerDepth >= 1 ? st : null
  }, { timeoutMs: 30_000, everyMs: 500 })
  note(`state: route ${s.route}, layers ${s.layerDepth}`)
  const shot = await settledScreenshot(join(OUT, 'place-card.png'))
  note(`screenshot: ${shot}`)
}, { network: true })
