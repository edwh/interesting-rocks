/** The access of a place, as the database stores it (data.md 1.3): 0 open, 1 limited, 2 unknown, 3 gone. */
export type AccessCode = 0 | 1 | 2 | 3
export type AccessKey = 'open' | 'limited' | 'unknown' | 'gone'

/** Index is the code. The keys are also the words' catalogue keys (`filters.access_<key>`). */
export const ACCESS_KEYS: readonly AccessKey[] = ['open', 'limited', 'unknown', 'gone']
export const ACCESS_CODES: readonly AccessCode[] = [0, 1, 2, 3]

export function isAccessCode(v: unknown): v is AccessCode {
  return v === 0 || v === 1 || v === 2 || v === 3
}

export function accessKey(code: number): AccessKey | null {
  return isAccessCode(code) ? (ACCESS_KEYS[code] as AccessKey) : null
}

export function accessCode(key: string): AccessCode | null {
  const i = (ACCESS_KEYS as readonly string[]).indexOf(key)
  return i < 0 ? null : (i as AccessCode)
}
