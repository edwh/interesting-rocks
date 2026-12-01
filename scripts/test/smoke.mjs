// Browser smoke test for the map. Usage: node scripts/test/smoke.mjs   (BASE=https://edwh.github.io/interesting-rocks/ for the live site)
// Needs Playwright: set PLAYWRIGHT_DIR to a node_modules folder that has it (default: the booktastic app's).
// Serve the repo first for a local run, for example: python3 -m http.server 8765
import { createRequire } from 'module';
import os from 'os';
const { chromium } = createRequire((process.env.PLAYWRIGHT_DIR || '/home/edward/booktastic/mobile/node_modules') + '/')('playwright');
const base = process.env.BASE || 'http://127.0.0.1:8765/';
const SHOTS = process.env.SHOTS || os.tmpdir() + '/';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1300, height: 900 }, acceptDownloads: true });
const errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error' && !/favicon/.test(m.text())) errors.push('console: ' + m.text()); });
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1; };
const num = s => parseInt(String(s).replace(/,/g, ''), 10);
const settle = async () => { await page.waitForFunction(() => document.getElementById('loading').hidden); await page.waitForTimeout(600); };

await page.goto(base);
await page.waitForSelector('.famgroup');
await settle();
ok(await page.locator('.famgroup').count() >= 5, `layer groups shown (${await page.locator('.famgroup').count()})`);
ok(!(await page.locator('.famgroup[open]').count()), 'layer groups start folded');
ok(await page.locator('#filters').isHidden(), 'filters hidden behind the button');
// Nothing that should wait for a tap may show on load (the move bar once covered the search box on phones).
for (const sel of ['#movebar', '#from-range', '#from-sugg', '#maploading', '#share-edits']) ok(await page.locator(sel).isHidden(), `${sel} hidden on load`);
const count0 = await page.textContent('#count');
ok(/in view/.test(count0), `list count: ${count0}`);

await page.click('#all-off');
await settle();
ok(num(await page.textContent('#count')) === 0, `all off: ${await page.textContent('#count')}`);
await page.click('#all-on');
await settle();
const countAll = await page.textContent('#count');
ok(num(countAll) > num(count0), `all on adds places: ${count0} -> ${countAll}`);

await page.fill('#layerq', 'erratic');
ok(/Interesting rocks/.test(await page.locator('.chip.layer').first().textContent()), 'finding "erratic" shows Interesting rocks');
await page.fill('#layerq', '');

await page.click('#filterbtn');
await page.locator('.toggle', { hasText: 'Highlights only' }).click();
await settle();
ok(num(await page.textContent('#count')) > num(countAll), `highlights off adds places: ${await page.textContent('#count')}`);
await page.locator('.toggle', { hasText: 'Highlights only' }).click();
await settle();
await page.click('#filterbtn');

await page.fill('#q', 'angel of the north');
await page.waitForTimeout(800);
await page.locator('#list .item').first().click();
await page.waitForSelector('#modal[open]');
ok(/Angel of the North/.test(await page.textContent('#m-name')), 'search opens the Angel of the North');
ok(/Photo: .+(CC|Public domain)/.test(await page.textContent('#m-credit')), 'photo credit on card');
ok(/Last seen\s*\S/.test(await page.textContent('#m-meta')), 'last seen on card');
await page.click('#m-close');
await page.fill('#q', '');

// Roy Reed's London signs: T J Boulting & Sons at his position, credited
await page.goto(base + '#' + (await page.evaluate(async () => {
  const d = await (await fetch('data/layers/ghostsigns-1.json')).json();
  return (d.find(r => /Boulting/.test(r.name)) || {}).id;
})));
await page.waitForSelector('#modal[open]', { timeout: 15000 });
const meta = await page.textContent('#m-meta');
ok(/Boulting/.test(await page.textContent('#m-name')) && /51\.519/.test(meta), `T J Boulting at Roy's position: ${(meta.match(/51\.\d+, -0\.\d+/) || [''])[0]}`);
ok(/Roy Reed/.test(await page.textContent('#m-data')), 'Roy Reed credited on the card');
await page.click('#m-close');

// Your corrections: mark gone, add a note, move the pin, share, then check the merge script reads the file
const bId = await page.evaluate(async () => ((await (await fetch('data/layers/ghostsigns-1.json')).json()).find(r => /Boulting/.test(r.name)) || {}).id);
await page.goto(base + '#' + bId);
await page.waitForSelector('#modal[open]', { timeout: 15000 });
await page.click('#m-gone');
ok(/Lost or unconfirmed/.test(await page.textContent('#m-meta')) && /marked this as gone/.test(await page.textContent('#m-changes')), 'mark as gone shows on the card');
await page.fill('#m-newnote', 'Test note: still visible from Candover Street');
await page.click('#m-noteform button');
ok((await page.locator('#m-notelist li').count()) === 1, 'note added');
await page.click('#m-move');
await page.waitForSelector('#movebar:not([hidden])');
const box = await page.locator('#map').boundingBox();
await page.mouse.click(box.x + box.width / 2 + 80, box.y + box.height / 2 + 40);
ok(/Moved \d+ m/.test(await page.textContent('#movetext')), `tap moves the pin: ${await page.textContent('#movetext')}`);
await page.click('#move-save');
await page.waitForSelector('#modal[open]');
ok(/You moved this pin \d+ m/.test(await page.textContent('#m-changes')), 'moved pin shows on the card');
await page.click('#m-close');
ok(/Share changes \(1\)/.test(await page.textContent('#share-edits')), 'Share changes button counts the change');
const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#share-edits')]);
const sharedPath = SHOTS + 'corrections-test.json';
await dl.saveAs(sharedPath);
const shared = JSON.parse((await import('fs')).readFileSync(sharedPath, 'utf8'));
const c0 = shared.changes[0] || {};
ok(c0.id === bId && c0.to && c0.gone && c0.notes?.length === 1, `shared file has the move, gone and note for ${c0.name}`);
const { execFileSync } = await import('child_process');
const dry = execFileSync('node', ['scripts/layers/apply-corrections.mjs', sharedPath], { encoding: 'utf8' });
ok(/\+ ghostsigns\/.*moved \d+ m, gone/.test(dry) && /would be applied/.test(dry), 'merge script reads the shared file (dry run)');
await page.reload();
await page.waitForSelector('.famgroup');
ok(/Share changes \(1\)/.test(await page.textContent('#share-edits')), 'corrections survive a reload');

await page.fill('#from-q', 'PR3 2NX');
await page.press('#from-q', 'Enter');
await page.waitForSelector('#from-range:not([hidden])', { timeout: 15000 });
await settle();
const near10 = await page.textContent('#count');
ok(/within 10 mi of PR3 2NX/.test(near10), `places near a postcode: ${near10}`);
// A remembered starting point must not stop the map loading after a reload (bug seen on a phone, 30 Nov 2026)
await page.reload();
await page.waitForSelector('.famgroup');
await settle();
const pinsAfter = await page.evaluate(() => document.querySelectorAll('.cluster, .leaflet-marker-icon').length);
ok(pinsAfter > 0 && /within 10 mi of PR3 2NX/.test(await page.textContent('#count')), `reload with a saved starting point still shows pins (${pinsAfter}): ${await page.textContent('#count')}`);
await page.click('#from-clear');
await settle();

const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
phone.on('pageerror', e => errors.push('phone pageerror: ' + e.message));
await phone.goto(base);
await phone.waitForSelector('.famgroup');
await phone.waitForFunction(() => document.getElementById('maploading').hidden, null, { timeout: 30000 });
ok(await phone.locator('#movebar').isHidden() && await phone.locator('#from-q').isVisible(), 'phone: search box clear on load, no move bar');
await phone.click('#listtoggle');
await phone.waitForTimeout(400);
await phone.screenshot({ path: SHOTS + 'phone-sheet.png' });
await phone.click('#sheetclose');
await phone.waitForTimeout(400);
ok(!(await phone.evaluate(() => document.getElementById('side').classList.contains('open'))), 'phone: the close button closes the list');

ok(errors.length === 0, `no console errors${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`);
await browser.close();
