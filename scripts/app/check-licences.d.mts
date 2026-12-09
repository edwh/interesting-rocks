// Types of check-licences.mjs, for the app's tests that read its allow-list.
export const ALLOWED: string[]
export function licenceAllowed(expr: string): boolean
export function licenceForbidden(expr: string): boolean
export function checkShipped(file: { packages: { name: string; version: string; licence: string; textId: string }[]; texts: Record<string, string> }): string[]
export function checkDevTree(
  lock: { packages: Record<string, { version?: string; license?: string; link?: boolean; extraneous?: boolean }> },
  shippedNames: Set<string>,
  exceptions: { name: string; licence: string; reason: string }[],
): string[]
