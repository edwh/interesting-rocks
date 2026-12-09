// Types of android.mjs (kept as plain JavaScript so the Node check script and its tests run it as it is).

export type Dependency = { kind: 'maven'; group: string; artifact: string; version: string } | { kind: 'project'; name: string }

export interface AndroidRule {
  id: string
  match: string[]
  npm?: string
  name?: string
  licence?: string
  holder?: string
  homepage?: string
  text?: string
  notice?: string
  terms?: string
  note?: string
}

export interface AndroidLicences {
  rules: AndroidRule[]
  resolved: { command: string; dependencies: string[] }
}

export interface AndroidRow {
  name: string
  version: string
  licence: string
  homepage: string
  text: string
  holder?: string
  parts?: string[]
  terms?: string
}

export interface AndroidReader {
  text(file: string): string | null
  npm(name: string): { name: string; version: string; licence: string; homepage: string; text: string | null } | null
}

export const GRADLE_ARGS: string[]
export function depId(d: Dependency): string
export function parseDepId(s: string): Dependency | null
export function parseGradleDependencies(text: string): string[]
export function ruleCovers(rule: AndroidRule, dep: Dependency): boolean
export function coverage(file: AndroidLicences, deps?: string[]): { byRule: Map<string, Dependency[]>; problems: string[] }
export function androidRows(file: AndroidLicences, read: AndroidReader, deps?: string[]): { rows: AndroidRow[]; problems: string[] }
