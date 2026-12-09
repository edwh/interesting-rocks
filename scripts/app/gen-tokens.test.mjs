import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { THEMES, TOKENS_CSS, TOKENS_JSON, checkTokens, renderCss } from './gen-tokens.mjs'

const tokens = JSON.parse(readFileSync(TOKENS_JSON, 'utf8'))

function walk(dir, out = []) {
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else out.push(p)
  }
  return out
}

// WCAG 2 relative luminance and contrast ratio, kept here so the check does not lean on the code it checks.
function luminance(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex)
  if (!m) throw new Error(`not a six-digit hex colour: ${hex}`)
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255)
  const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

test('ST-TOKENS-01 the contrast function gives the known WCAG values [REQ-03]', () => {
  assert.equal(contrast('#000000', '#ffffff').toFixed(2), '21.00')
  assert.equal(contrast('#ffffff', '#ffffff').toFixed(2), '1.00')
  assert.equal(contrast('#777777', '#ffffff').toFixed(2), '4.48')
})

test('ST-TOKENS-02 every foreground and background pair meets its minimum in all four themes [REQ-03]', () => {
  const failures = []
  for (const th of THEMES) {
    for (const p of tokens.pairs) {
      const ratio = contrast(tokens.themes[th][p.fg], tokens.themes[th][p.bg])
      if (ratio < p.min) failures.push(`${th}: ${p.fg} on ${p.bg} is ${ratio.toFixed(2)}, needs ${p.min} (${p.use})`)
    }
  }
  assert.deepEqual(failures, [])
})

test('ST-TOKENS-03 the ratios agree with those ux.md section A gives [REQ-03]', () => {
  for (const th of THEMES) {
    for (const [pair, want] of Object.entries(tokens.expected[th])) {
      const [fg, bg] = pair.split('/')
      assert.equal(contrast(tokens.themes[th][fg], tokens.themes[th][bg]).toFixed(2), want.toFixed(2), `${th} ${pair}`)
    }
  }
})

test('ST-TOKENS-04 a pair under its minimum is caught [REQ-03]', () => {
  const bad = structuredClone(tokens)
  bad.themes.dark['on-sand'] = '#ffffff' // the website's dark-mode failure, 2.95:1
  const pair = bad.pairs.find((p) => p.fg === 'on-sand')
  assert.ok(contrast(bad.themes.dark[pair.fg], bad.themes.dark[pair.bg]) < pair.min)
})

test('ST-TOKENS-05 every theme has every token, and a gap or a pair naming no token is reported [REQ-03]', () => {
  assert.deepEqual(checkTokens(tokens), [])
  const bad = structuredClone(tokens)
  delete bad.themes['dark-strong'].gone
  bad.pairs.push({ fg: 'nothing', bg: 'panel', min: 4.5, use: 'x' })
  assert.deepEqual(checkTokens(bad), ['theme dark-strong has no gone', 'pair nothing on panel: no token nothing'])
})

/** Literal colours in a component's CSS: in <style> blocks and style attributes of .vue files, or a whole .css file. */
export function literalColours(source, isVue) {
  const parts = isVue
    ? [
        ...[...source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]),
        ...[...source.matchAll(/\sstyle="([^"]*)"/g)].map((m) => m[1]),
      ]
    : [source]
  const css = parts.join('\n').replace(/\/\*[\s\S]*?\*\//g, '')
  return [...css.matchAll(/#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\(/g)].map((m) => m[0])
}

test('ST-TOKENS-07 no component CSS holds a literal colour; colours come from the tokens [REQ-03]', () => {
  assert.deepEqual(literalColours('<template><a href="#top">x</a></template><style>.a { color: #fff }</style>', true), ['#fff'])
  assert.deepEqual(literalColours('<div style="background: rgba(0,0,0,.5)"></div>', true), ['rgba('])
  assert.deepEqual(literalColours('.a { color: var(--ink) } /* was #1d2320 */', false), [])
  const app = join(dirname(TOKENS_JSON), '..')
  const files = [
    ...['components', 'pages', 'layouts'].flatMap((d) => walk(join(app, d))),
    join(app, 'app.vue'),
  ].filter((f) => /\.(vue|css|scss)$/.test(f) && existsSync(f))
  const offenders = files.flatMap((f) =>
    literalColours(readFileSync(f, 'utf8'), f.endsWith('.vue')).map((c) => `${relative(app, f)}: ${c}`),
  )
  assert.deepEqual(offenders, [])
})

test('ST-TOKENS-06 tokens.css is the generated CSS, and it sets every token in every theme block [REQ-03]', () => {
  const css = readFileSync(TOKENS_CSS, 'utf8')
  assert.equal(css, renderCss(tokens))
  const blocks = [...css.matchAll(/(:root[^{]*)\{([^}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }))
  const names = Object.keys(tokens.themes.light).filter((n) => n !== 'color-scheme')
  assert.equal(blocks.length, 6)
  for (const b of blocks) for (const n of names) assert.match(b.body, new RegExp(`--${n}: `), `${b.sel} lacks --${n}`)
  for (const n of Object.keys(tokens.shared)) assert.match(blocks[0].body, new RegExp(`--${n}: `))
  assert.match(css, /:root\[data-contrast="high"\]:not\(\[data-theme="light"\]\)/)
  assert.match(css, /font-size: calc\(16px \* var\(--text-scale\)\)/)
})
