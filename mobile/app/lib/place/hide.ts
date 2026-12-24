// "Hide <layer>" on the place card (Edward, 24 Dec 2026: "Option to Hide X, so if I click on something, decide I'm not
// interested in that category, I can filter out easily"). The layer's name goes mid-sentence, so its first letter is
// lower-cased ("Hide holy wells"), unless the name is a proper name or term whose second word has a capital too
// ("Hide Andy Goldsworthy", "Hide Green Men").
export function layerMidSentence(name: string): string {
  const words = name.trim().split(/\s+/)
  if (words.length > 1 && /^\p{Lu}/u.test(words[1] ?? '')) return name.trim()
  return name.trim().replace(/^\p{Lu}/u, (c) => c.toLowerCase())
}
