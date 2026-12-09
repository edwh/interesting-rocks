// Interface text (ux.md section D). Every word the person sees comes from core/text/en-GB.json through these
// functions. Keys are flat and dotted; plurals are two keys ending in _one and _other (n === 1 picks _one);
// {name} is a value put in by code; {Count} is the capitalised count word (One to Ten, digits above).
//
// Strictness: a missing key or a missing value throws when strict and is forgiven otherwise (the key itself, or
// nothing for the value). The shared t is strict under a test runner and lenient in the app; setTextStrict
// overrides that.

import en from '../../text/en-GB.json' with { type: 'json' }

export type Catalogue = Readonly<Record<string, string>>
export type TextKey = keyof typeof en
/** Base names that have both a _one and an _other key, for tn. */
export type PluralKey = {
  [K in TextKey]: K extends `${infer B}_one` ? (`${B}_other` extends TextKey ? B : never) : never
}[TextKey]
export type TextValue = string | number
export type TextParams = Readonly<Record<string, TextValue>>
export interface TextPart {
  text: string
  bold: boolean
}

export interface TextOptions {
  strict: boolean
}

export interface Text<K extends string = string, P extends string = string> {
  t(key: K, params?: TextParams): string
  tn(key: P, n: number, params?: TextParams): string
  tParts(key: K, params: TextParams, bold?: readonly string[]): TextPart[]
  has(key: string): boolean
  setStrict(on: boolean): void
}

const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9_]*)\}/g

/** Numbers inside text are written as toLocaleString('en-GB') writes them (ux.md section 0). */
function numberText(n: number): string {
  return n.toLocaleString('en-GB')
}

export function createText(catalogue: Catalogue, options: TextOptions): Text {
  let strict = options.strict

  function missing(what: string, fallback: string): string {
    if (strict) throw new Error(`text: ${what}`)
    return fallback
  }

  function countWord(n: number): string {
    const word = Number.isInteger(n) && n >= 1 && n <= 10 ? catalogue[`fmt.count.${n}`] : undefined
    return word ?? numberText(n)
  }

  function valueText(name: string, value: TextValue): string {
    if (typeof value === 'string') return value
    return name === 'Count' ? countWord(value) : numberText(value)
  }

  function lookup(key: string): string | undefined {
    return Object.prototype.hasOwnProperty.call(catalogue, key) ? catalogue[key] : undefined
  }

  function parts(key: string, params: TextParams | undefined, bold: readonly string[] | undefined): TextPart[] {
    const template = lookup(key)
    if (template === undefined) return [{ text: missing(`no text for the key "${key}"`, key), bold: false }]
    const out: TextPart[] = []
    let last = 0
    for (const m of template.matchAll(PLACEHOLDER)) {
      const name = m[1] as string
      const at = m.index ?? 0
      if (at > last) out.push({ text: template.slice(last, at), bold: false })
      last = at + m[0].length
      const value = params && Object.prototype.hasOwnProperty.call(params, name) ? params[name] : undefined
      const text = value === undefined ? missing(`"${key}" needs the value {${name}}`, '') : valueText(name, value)
      out.push({ text, bold: bold ? bold.includes(name) : true })
    }
    if (last < template.length) out.push({ text: template.slice(last), bold: false })
    // Neighbouring parts of the same weight are joined, so callers get the fewest pieces.
    const joined: TextPart[] = []
    for (const p of out) {
      const prev = joined[joined.length - 1]
      if (p.text === '') continue
      if (prev && prev.bold === p.bold) prev.text += p.text
      else joined.push({ ...p })
    }
    return joined
  }

  function t(key: string, params?: TextParams): string {
    return parts(key, params, undefined)
      .map((p) => p.text)
      .join('')
  }

  return {
    t,
    tn(key, n, params) {
      const full = `${key}${n === 1 ? '_one' : '_other'}`
      return t(full, { n, Count: n, ...params })
    },
    tParts(key, params, bold) {
      return parts(key, params, bold)
    },
    has(key) {
      return lookup(key) !== undefined
    },
    setStrict(on) {
      strict = on
    },
  }
}

/** True under Vitest or with NODE_ENV=test; core has no platform types, so the global is read loosely. */
function underTest(): boolean {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
  return !!env && (env['VITEST'] !== undefined || env['NODE_ENV'] === 'test')
}

const shared = createText(en, { strict: underTest() }) as Text<TextKey, PluralKey>

/** The text for a key with its values filled in. */
export const t: (key: TextKey, params?: TextParams) => string = shared.t
/** The _one or _other text for n; {n} and {Count} are filled from n unless given. */
export const tn: (key: PluralKey, n: number, params?: TextParams) => string = shared.tn
/** The text in parts, the filled values marked bold (all of them, or only those named). */
export const tParts: (key: TextKey, params: TextParams, bold?: readonly string[]) => TextPart[] = shared.tParts
/** Whether the catalogue has a key (for keys built at run time, such as fmt.compass.*). */
export const hasText: (key: string) => boolean = shared.has
/** Makes a missing key or value throw (true) or be forgiven (false). */
export const setTextStrict: (on: boolean) => void = shared.setStrict
/** The whole catalogue, read-only. */
export const catalogue: Catalogue = en
