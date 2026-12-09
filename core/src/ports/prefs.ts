/** Small JSON values. Every key starts with "ir.". */
export interface Prefs {
  /** Never rejects. Absent or corrupt JSON returns the fallback. */
  get<T>(key: string, fallback: T): Promise<T>
  set(key: string, value: unknown): Promise<void>
  remove(key: string): Promise<void>
}

/** Tokens only. */
export interface SecureStore {
  /** null for absent AND for unreadable (the plugin cannot tell them apart). */
  get(key: string): Promise<string | null>
  set(key: string, value: string): Promise<void>
  remove(key: string): Promise<void>
}
