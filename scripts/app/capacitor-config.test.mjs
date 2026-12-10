// capacitor.config.ts by build kind (architecture.md 11.4 and D-ARCH-15). The photo upload is the one request the page
// makes from the WebView itself (Uppy's XHR, photos.md section 3), so in a debug build, whose page at https://localhost
// talks to a test server at http://10.0.2.2, the WebView must let that request through: EM-PHOTO-01 found it blocked as
// mixed content on 10 December 2026 ("requested an insecure XMLHttpRequest endpoint 'http://10.0.2.2:7456/v1/photos'").
// A release build allows no mixed content and no cleartext at all.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const mobile = path.join(ROOT, 'mobile')

function load(env) {
  const ts = createRequire(path.join(mobile, 'package.json'))('typescript')
  const js = ts.transpileModule(fs.readFileSync(path.join(mobile, 'capacitor.config.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const module = { exports: {} }
  vm.runInNewContext(js, { module, exports: module.exports, require: createRequire(path.join(mobile, 'capacitor.config.js')), __dirname: mobile, process: { env } })
  return module.exports.default
}

test('ST-CAPCFG-01 a debug or e2e build lets the WebView reach the test server over http (the photo upload); a release build never [REQ-22][REQ-17]', () => {
  assert.equal(load({}).android.allowMixedContent, true)
  assert.equal(load({ IR_BUILD: 'debug' }).android.allowMixedContent, true)
  assert.equal(load({ IR_BUILD: 'e2e' }).android.allowMixedContent, true)
  assert.equal(load({ IR_BUILD: 'release' }).android.allowMixedContent, false)
  // The rest of the debug-only rules follow the same switch.
  assert.equal(load({ IR_BUILD: 'release' }).android.webContentsDebuggingEnabled, false)
  assert.equal(load({ IR_BUILD: 'release' }).android.loggingBehavior, 'none')
})
