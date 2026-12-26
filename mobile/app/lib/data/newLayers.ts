// "New on the map" (ux.md S-19): the layers an update added, kept on the phone by key until the person closes the note
// about them. Edward, 26 Dec 2026, of the message that came before the note: "needs to be dismissible, I didn't have time
// to read it". The store (stores/data.ts) shows and keeps them; what a start begins with is decided here.

/** The preference: a list of keys, empty once the note was closed. Absent until a version with the note has run. */
export const NEW_LAYERS_PREF = 'ir.layers.new'

/**
 * The layers that came with 0.10.0 (24 Dec 2026). That version named them in a message that was gone in 5 seconds, and
 * they start switched off, so a phone that was in use then is told of them once more, by the note.
 */
export const HURRIED_LAYERS: readonly string[] = ['mills', 'lighthouses', 'estate', 'street', 'village', 'benchmarks', 'benches']

/** The keys the note has to name at a start, from what was kept (null when nothing was) and whether the phone was in use before. */
export function newLayersAtStart(kept: unknown, inUse: boolean): string[] {
  if (Array.isArray(kept)) return kept.filter((k): k is string => typeof k === 'string')
  return kept === null && inUse ? [...HURRIED_LAYERS] : []
}
