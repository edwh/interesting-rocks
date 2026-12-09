// The name shown as the credit of a photo (REQ-03, REQ-13; WEB-071, BUG-023). Wikimedia Commons gives "artist" as the
// uploader typed it: markup and style rules, "(talk)" links, "Photo by ...", a sentence cut at 80 characters, an email
// address. The credit is the name the licence asks to be given, so it is made at build time (once, tested over every
// photo of the data), and a string that holds no usable name becomes a plain "Wikimedia Commons user" (the credit
// still links to the photo's page, where the author is named in full).

/** Where the sentence of an uploader's note, or something other than the name, begins. The name is what comes before. */
const CUTS = [
  /;/,
  /\s-\s/,
  /\s\/\s/,
  /(?<=\w{3})\.\s+(?=[A-Z])/,
  /\s\d{1,2}:\d{2}\b/,
  /\ssculpture by\b/i,
  /\s\(/,
  /\sderivative work\b/i,
  /\s(?:cropped|edited|retouched|restored|colou?red)\s+by\b/i,
  /\sand licensed\b/i,
  /\swith permission\b/i,
  /\sYou are free\b/i,
  /\sUser:/,
  /\sI['\u2019]d appreciate\b/i,
  /,\s+photographer\b/i,
]

/**
 * What marks an artist string as dirty: markup or its entities, an address, a "(talk)" link, a "Photo by" wrapper, the
 * placeholder Commons writes when it found no author, a web address, a time stamp, or a length at which the upstream
 * cut at 80 characters may have made it a sentence cut off. A string with none of these is a name as typed
 * ("Peter_Glyn", "Kirsty S. Ross", "Dave.Dunford") and is left exactly as it is.
 */
const DIRTY = [
  /[{}<>]|&(?:amp|lt|gt|quot|apos|nbsp|#39);/,
  /@/,
  /\(talk\b/i,
  /^(?:photo(?:graph)?\s+by\b|photo(?:graph)?\s*:|image\s+by\b|\u00a9)/i,
  /^No machine-readable author provided/i,
  /https?:|www\./i,
  /\d{1,2}:\d{2}|\(UTC\)/,
  /\.(?:jpe?g|png|gif|tiff?|svg)\b/i,
]

/** Strings that are a note and not a name. */
const NOT_A_NAME = [
  /^(?:this image|the original|original uploader|please respect|derivative of|required (?:citation|attribution)|photograph of)\b/i,
  /\.(?:jpe?g|png|gif|tiff?|svg)\b/i,
  /_.*_/,
  /https?:|www\./i,
  /\d{1,2}:\d{2}|\(UTC\)/,
  /[{}<>@]/,
  /\btalk\)/i,
]

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&nbsp;': ' ', '&#39;': "'" }

/** The upstream cut was made at 80 characters: a string this long was most likely a longer sentence cut off. */
const CUT_OFF_AT = 76

export function fallbackArtist(page) {
  return /^https:\/\/(?:www\.)?geograph\.org\.uk\//.test(page ?? '') ? 'Geograph contributor' : 'Wikimedia Commons user'
}

/** The name to credit, or null when the string holds none. */
export function artistName(raw) {
  const text = String(raw)
  const plain = text.replace(/\s+/g, ' ').trim()
  if (!DIRTY.some((re) => re.test(text)) && !NOT_A_NAME[0].test(plain) && text.length < CUT_OFF_AT) return plain === '' ? null : plain
  let s = text
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(?:amp|lt|gt|quot|apos|nbsp|#39);/g, (m) => ENTITIES[m])
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  // The style rules of a Commons message box, and anything else that is markup or its remains.
  if (/[{}]/.test(s) || /^\.?mw-/.test(s)) return null
  let named = false
  if (/^No machine-readable author provided\./i.test(s)) {
    const m = /^No machine-readable author provided\.\s*(.+?)\s+assumed\b/i.exec(s)
    if (m === null) return null
    s = m[1]
    named = true
  }
  s = s
    .replace(/~\w*wiki\b/g, '')
    .replace(/\s*\((?:talk|Talk)(?:[;,\s\u00b7][^)]*)?\)/g, '')
    .replace(/^(?:photo(?:graph)?\s+by|photo(?:graph)?\s*:|image\s+by|\u00a9\s*copyright|copyright\s*\u00a9|\u00a9)\s*/i, '')
    .replace(/\s*\(?[\w.+-]+@[\w.-]+\)?/g, '')
    .replace(/\s*(?:https?:\/\/|www\.)\S+/gi, '')
    .replace(/^[-\u2013\s]+/, '')
    .replace(/^original\s*:\s*/i, '')
    .trim()
  let cut = s.length
  for (const re of CUTS) {
    const m = re.exec(s)
    if (m !== null && m.index >= 2) cut = Math.min(cut, m.index)
  }
  const cutOff = cut === s.length
  s = s.slice(0, cut).replace(/[\s,.:;-]+$/, '').trim()
  if (s.length < 2 || s.length > 80) return null
  // A string that ran to the upstream cut with nothing to say where the name ended is a sentence cut off.
  if (cutOff && !named && text.length >= CUT_OFF_AT) return null
  if (NOT_A_NAME.some((re) => re.test(s))) return null
  return s
}

/** The credit for a photo: the name, or the plain fallback for its page. */
export function cleanArtist(raw, page) {
  return artistName(raw) ?? fallbackArtist(page)
}
