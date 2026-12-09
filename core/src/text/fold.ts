// Text folding for search. The build script (scripts/app/build-app-db.mjs) imports this file directly, so it
// uses only syntax that Node can run by stripping types, and no other folding exists anywhere (data.md 13.1).
// Changing this function in any way must raise FOLD_VERSION: the database records the version it was built with.

const SPECIAL: Record<string, string> = {
  'ß': 'ss', // sharp s
  'æ': 'ae',
  'œ': 'oe',
  'ø': 'o',
  'đ': 'd',
  'ð': 'd',
  'þ': 'th',
  'ł': 'l',
  'ı': 'i', // dotless i
  'ħ': 'h',
  'ς': 'σ', // final sigma to sigma
}

export const FOLD_VERSION = 1

/**
 * Folds text for substring search: accents removed, lower case, apostrophes dropped, dashes made plain,
 * zero-width characters removed, runs of white space made one space. Accents are removed before lower-casing and
 * lower-casing is never locale based, so the result is the same on every phone and build machine.
 */
export function fold(input: string): string {
  return String(input)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[ßæœøđðþłıħς]/g, (c) => SPECIAL[c] as string)
    .replace(/['‘’ʼ`´]/g, '')
    .replace(/[‐-―−]/g, '-')
    .replace(/[​-‍⁠]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}
