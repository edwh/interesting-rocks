// Which DOM markers to keep, drop or add when the items change (architecture.md 9.3): a marker whose look has not
// changed is left alone, so a pan does not rebuild 300 elements. Pure.
import type { MapItem } from './protocol'

/** Everything that changes a marker's markup, as one string. */
export function markerKey(i: MapItem, visited: ReadonlySet<number>, wanted: ReadonlySet<number>, selectedRow: number | null): string {
  if (i.kind === 'cluster') return `c${i.id}:${i.count}`
  return `p${i.row}:${i.layer}:${i.access}:${visited.has(i.row) ? 'v' : ''}${wanted.has(i.row) ? 'w' : ''}${selectedRow === i.row ? 's' : ''}`
}

export function diffKeys(prev: Iterable<string>, next: Iterable<string>): { keep: string[]; remove: string[]; add: string[] } {
  const before = new Set(prev)
  const after = new Set(next)
  return {
    keep: [...after].filter((k) => before.has(k)),
    remove: [...before].filter((k) => !after.has(k)),
    add: [...after].filter((k) => !before.has(k)),
  }
}
