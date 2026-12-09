// A small reader and writer for XML property lists (Info.plist, PrivacyInfo.xcprivacy, ExportOptions.plist): dict,
// array, string, integer, real, true and false, which is all the iPhone project uses. Comments are ignored when reading
// and not written. Nothing here needs a Mac: the checks of scripts/app/ios-project.test.mjs and the adverts build of
// scripts/app/ios-ads.mjs read and write the files Xcode will read.

/** Reads an XML property list into plain values (dict as an object in the file's order, array, string, number, boolean). */
export function parsePlist(xml) {
  const body = xml.replace(/<!--[\s\S]*?-->/g, '').replace(/<\?xml[^>]*\?>|<!DOCTYPE[^>]*>/g, '')
  const tokens = [...body.matchAll(/<(\/?)(\w+)[^>]*?(\/?)>|([^<]+)/g)]
  let i = 0
  const fail = (why) => {
    throw new Error(`plist: ${why}`)
  }
  const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
  const skipSpace = () => {
    while (i < tokens.length && tokens[i][4] !== undefined && tokens[i][4].trim() === '') i++
  }
  const textUntil = (tag) => {
    let s = ''
    while (i < tokens.length && !(tokens[i][1] === '/' && tokens[i][2] === tag)) s += tokens[i++][4] ?? ''
    if (i >= tokens.length) fail(`no closing ${tag}`)
    i++
    return decode(s)
  }
  function value() {
    skipSpace()
    if (i >= tokens.length) fail('ends too soon')
    const [, close, tag, selfClose] = tokens[i++]
    if (close !== '') fail(`unexpected closing tag ${tag}`)
    if (tag === 'true' || tag === 'false') {
      if (!selfClose) i++
      return tag === 'true'
    }
    if (tag === 'string') return selfClose ? '' : textUntil('string')
    if (tag === 'integer' || tag === 'real') return Number(textUntil(tag))
    if (tag === 'array') {
      const out = []
      if (selfClose) return out
      for (;;) {
        skipSpace()
        if (tokens[i][1] === '/' && tokens[i][2] === 'array') return i++, out
        out.push(value())
      }
    }
    if (tag === 'dict') {
      const out = {}
      if (selfClose) return out
      for (;;) {
        skipSpace()
        if (tokens[i][1] === '/' && tokens[i][2] === 'dict') return i++, out
        if (tokens[i++][2] !== 'key') fail('a dict holds key and value pairs')
        const k = textUntil('key')
        out[k] = value()
      }
    }
    if (tag === 'plist') {
      const v = value()
      skipSpace()
      return v
    }
    return fail(`unknown plist element ${tag}`)
  }
  return value()
}

const encode = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function write(v, depth) {
  const pad = '\t'.repeat(depth)
  if (v === true) return `${pad}<true/>`
  if (v === false) return `${pad}<false/>`
  if (typeof v === 'string') return `${pad}<string>${encode(v)}</string>`
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new Error('plist: a number must be finite')
    return Number.isInteger(v) ? `${pad}<integer>${v}</integer>` : `${pad}<real>${v}</real>`
  }
  if (Array.isArray(v)) {
    if (v.length === 0) return `${pad}<array/>`
    return [`${pad}<array>`, ...v.map((x) => write(x, depth + 1)), `${pad}</array>`].join('\n')
  }
  if (v !== null && typeof v === 'object') {
    const keys = Object.keys(v)
    if (keys.length === 0) return `${pad}<dict/>`
    const inner = keys.flatMap((k) => [`${pad}\t<key>${encode(k)}</key>`, write(v[k], depth + 1)])
    return [`${pad}<dict>`, ...inner, `${pad}</dict>`].join('\n')
  }
  throw new Error(`plist: cannot write ${v === null ? 'null' : typeof v}`)
}

/** Writes plain values as an XML property list that parsePlist reads back to the same values. */
export function writePlist(value) {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    write(value, 0),
    '</plist>',
    '',
  ].join('\n')
}
