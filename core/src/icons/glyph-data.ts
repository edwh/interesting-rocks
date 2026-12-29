// The glyphs drawn inside map pins, layer rows and chips, on a 12 by 12 grid. Ported from the website's js/icons.js
// (WEB-062); this file is the source of the artwork now and the website's copy is not read. `houses` (two old houses)
// was drawn here on 10 December 2026 for Listed buildings, whose classical front read as a museum. Colours are roles:
// 'ink' is the glyph colour (currentColor on the web), 'cut' is the layer colour showing through as a cut-out
// (var(--c) on the web). A shape with no fill or stroke says nothing, as the original markup did.

export type GlyphRole = 'ink' | 'cut' | 'none'

export interface GlyphShape {
  tag: 'path' | 'circle' | 'rect'
  d?: string
  cx?: number
  cy?: number
  r?: number
  x?: number
  y?: number
  width?: number
  height?: number
  rx?: number
  fill?: GlyphRole
  stroke?: GlyphRole
  strokeWidth?: number
  linecap?: 'round' | 'butt' | 'square'
  linejoin?: 'round' | 'miter' | 'bevel'
  fillRule?: 'evenodd' | 'nonzero'
}

/** Every glyph, by name. */
export const GLYPHS: Readonly<Record<string, readonly GlyphShape[]>> = {
  fold: [
    { tag: 'path', d: 'M2 11V6.5a4 4 0 0 1 8 0V11', fill: 'none', stroke: 'ink', strokeWidth: 1.8 },
    { tag: 'path', d: 'M1 11h10', stroke: 'ink', strokeWidth: 1.6 },
  ],
  figure: [
    { tag: 'circle', cx: 6, cy: 2.4, r: 1.6, fill: 'ink' },
    { tag: 'path', d: 'M6 4.6v4M3 6h6M6 8.6l-2 2.8M6 8.6l2 2.8', fill: 'none', stroke: 'ink', strokeWidth: 1.5, linecap: 'round' },
  ],
  spiral: [
    { tag: 'path', d: 'M6 6.2a.9.9 0 1 1 .9-.9 2 2 0 0 1-2 2 2.9 2.9 0 0 1-2.9-2.9A3.9 3.9 0 0 1 6 1.5a4.6 4.6 0 0 1 4.6 4.6', fill: 'none', stroke: 'ink', strokeWidth: 1.4, linecap: 'round' },
  ],
  book: [
    { tag: 'path', d: 'M6 3.2C4.8 2.3 3 2 1.2 2.2v7.4C3 9.4 4.8 9.7 6 10.6c1.2-.9 3-1.2 4.8-1V2.2C9 2 7.2 2.3 6 3.2zM6 3.2v7.4', fill: 'none', stroke: 'ink', strokeWidth: 1.3, linejoin: 'round' },
  ],
  tree: [
    { tag: 'path', d: 'M6 .7c1.5 0 2.7.8 3.1 2 1.4.2 2.3 1.3 2.3 2.6 0 1.6-1.3 2.7-2.9 2.7H7.2l.6 3.3H4.2L4.8 8H3.5C1.9 8 .6 6.9.6 5.3.6 4 1.5 2.9 2.9 2.7 3.3 1.5 4.5.7 6 .7z', fill: 'ink' },
  ],
  well: [
    { tag: 'path', d: 'M6 .5 11.4 4.4H.6zM1.5 7.9h9v3.4h-9zM5 5.5h2v1.7H5z', fill: 'ink' },
    { tag: 'path', d: 'M2.5 4.4v3.5M9.5 4.4v3.5', fill: 'none', stroke: 'ink', strokeWidth: 1.1 },
    { tag: 'path', d: 'M6 4.2v1.4', fill: 'none', stroke: 'ink', strokeWidth: 0.6 },
  ],
  stones: [
    { tag: 'path', d: 'M.9 2.1 10.8 1.5 11.2 4.1.7 4.5zM1.7 5.3 4.7 5.2 5 11.3H1.4zM7.4 5.1 10.2 5 10.7 11.3H7.1z', fill: 'ink' },
  ],
  cave: [
    { tag: 'path', d: 'M1 11c0-5 2.2-8.5 5-8.5S11 6 11 11zM4.3 11c0-2.4.8-4 1.7-4s1.7 1.6 1.7 4', fill: 'ink', fillRule: 'evenodd' },
  ],
  tower: [
    { tag: 'path', d: 'M2.4 11.3V.9h1.8v1.3h.9V.9h1.8v1.3h.9V.9h1.8v10.4z', fill: 'ink' },
    { tag: 'path', d: 'M4.6 11.3V8.6C4.6 7.3 5.3 6.5 6 6c.7.5 1.4 1.3 1.4 2.6v2.7zM5.5 3.4h1v1.5h-1z', fill: 'cut' },
  ],
  horse: [
    { tag: 'path', d: 'M1.5 9.5c1.5-3 3.5-4.2 6-4.2l1.8-2.5.8 1.6-1 1.2c.6.9.6 2 .2 3M3 9.4v2M8.6 8.6v2.6', fill: 'none', stroke: 'ink', strokeWidth: 1.4, linecap: 'round', linejoin: 'round' },
  ],
  star: [
    { tag: 'path', d: 'M6 1.3l1.4 3 3.3.4-2.4 2.3.6 3.3L6 8.7 3.1 10.3l.6-3.3L1.3 4.7l3.3-.4z', fill: 'ink' },
  ],
  cross: [
    { tag: 'path', d: 'M6 1.5v9M3.2 4.3h5.6', stroke: 'ink', strokeWidth: 1.8, linecap: 'round' },
  ],
  leaf: [
    { tag: 'path', d: 'M2 10.5C2 5 5.5 1.5 10.5 1.5 10.5 6.5 7 10 2 10.5z', fill: 'ink' },
    { tag: 'path', d: 'M2 10.5 7.5 5', fill: 'none', stroke: 'cut', strokeWidth: 1 },
  ],
  columns: [
    { tag: 'path', d: 'M1.2 4.2 6 1.4l4.8 2.8zM1.5 10.6h9M2.6 5.2v4.6M5 5.2v4.6M7 5.2v4.6M9.4 5.2v4.6', fill: 'ink', stroke: 'ink', strokeWidth: 1.2 },
  ],
  plaque: [
    { tag: 'circle', cx: 6, cy: 6, r: 5.5, fill: 'ink' },
    { tag: 'path', d: 'M3.9 3.9h4.2M2.9 6h6.2M4.2 8.1h3.6', fill: 'none', stroke: 'cut', strokeWidth: 0.95, linecap: 'round' },
  ],
  // Toll houses: a house beside its barrier.
  sign: [
    { tag: 'path', d: 'M4.3.7 8.4 3.9H.2zM1 4.5h6.6v6.8H1z', fill: 'ink' },
    { tag: 'path', d: 'M3.3 7.6h1.9v3.7H3.3z', fill: 'cut' },
    { tag: 'path', d: 'M9.1 11V6.6', fill: 'none', stroke: 'ink', strokeWidth: 1.4, linecap: 'round' },
    { tag: 'path', d: 'M9.1 7.3h2.2', fill: 'none', stroke: 'ink', strokeWidth: 1.2, linecap: 'round' },
  ],
  milestone: [
    { tag: 'path', d: 'M3 11V4.5a3 3 0 0 1 6 0V11z', fill: 'ink' },
    { tag: 'path', d: 'M4.6 6.2h2.8M4.6 8h2.8', stroke: 'cut', strokeWidth: 1 },
  ],
  rock: [
    { tag: 'path', d: 'M.6 11.3 1.3 8.7 10.6 8.4 11.4 11.3zM2.2 8 1.7 5.6 3.4 4.9 9.3 4.7 10.3 5.7 9.9 7.8zM3.5 4.3 3.9 2 6.2.8 8.4 1.7 8.7 4.1z', fill: 'ink' },
  ],
  frame: [
    { tag: 'rect', x: 1.4, y: 1.8, width: 9.2, height: 8.4, rx: 0.5, fill: 'none', stroke: 'ink', strokeWidth: 1.4 },
    { tag: 'path', d: 'M3 8.6l2.2-2.8 1.6 1.7 1.2-1.1L9 8.6z', fill: 'ink' },
    { tag: 'circle', cx: 8, cy: 4.4, r: 0.9, fill: 'ink' },
  ],
  poppy: [
    { tag: 'circle', cx: 6, cy: 3.5, r: 2.3, fill: 'ink' },
    { tag: 'circle', cx: 3.4, cy: 6.3, r: 2.3, fill: 'ink' },
    { tag: 'circle', cx: 8.6, cy: 6.3, r: 2.3, fill: 'ink' },
    { tag: 'circle', cx: 6, cy: 8.7, r: 2.1, fill: 'ink' },
    { tag: 'circle', cx: 6, cy: 6.1, r: 1.2, fill: 'cut' },
  ],
  ghost: [
    { tag: 'path', d: 'M2.4 11.2V5.6a3.6 3.6 0 0 1 7.2 0v5.6l-1.2-1-1.2 1-1.2-1-1.2 1-1.2-1z', fill: 'ink' },
    { tag: 'circle', cx: 4.7, cy: 5.4, r: 0.95, fill: 'cut' },
    { tag: 'circle', cx: 7.3, cy: 5.4, r: 0.95, fill: 'cut' },
  ],
  cairn: [
    { tag: 'path', d: 'M6 1c2.5 0 4 3.1 4 5.8C10 9.4 8.3 11 6 11S2 9.4 2 6.8C2 4.1 3.5 1 6 1z', fill: 'ink' },
    { tag: 'path', d: 'M2.6 5.2h6.8M2.3 7.9h7.4M5 2.6l1 2.6M7 5.2l-.8 2.7M5.2 7.9l.6 3', fill: 'none', stroke: 'cut', strokeWidth: 0.8 },
  ],
  fingerpost: [
    { tag: 'path', d: 'M6 11.2V1.2', stroke: 'ink', strokeWidth: 1.5, linecap: 'round' },
    { tag: 'path', d: 'M6.4 2.2h3.4l1.4 1.4-1.4 1.4H6.4zM5.6 5.8H2.2L.8 7.2l1.4 1.4h3.4z', fill: 'ink' },
  ],
  houses: [
    { tag: 'path', d: 'M1.2 10.8V6.3L3.6 3.9 5.6 5.9V4.4L8.2 1.8l2.6 2.6v6.4z', fill: 'ink' },
    { tag: 'rect', x: 7.45, y: 8, width: 1.5, height: 2.8, fill: 'cut' },
    { tag: 'rect', x: 2.7, y: 7.1, width: 1.4, height: 1.5, fill: 'cut' },
    { tag: 'rect', x: 7.45, y: 5, width: 1.5, height: 1.4, fill: 'cut' },
  ],
  // A hill with the lines of its ramparts (29 December 2026).
  hillfort: [
    { tag: 'path', d: 'M.8 10.6C2.6 5.4 4.2 2.4 6 2.4s3.4 3 5.2 8.2z', fill: 'ink' },
    { tag: 'path', d: 'M2.9 8.4c2 .9 4.2.9 6.2 0M4 5.8c1.3.6 2.7.6 4 0', fill: 'none', stroke: 'cut', strokeWidth: 1, linecap: 'round' },
  ],
  // The Green Man: a face of oak leaves (chosen by the owner on 29 December 2026 in place of a plain leaf).
  greenman: [
    { tag: 'path', d: 'M6 .2 7.4 1.5C8.5.9 9.8 1.6 9.9 2.8 11.2 3.1 11.6 4.5 10.8 5.5 11.5 6.5 11 7.8 9.8 8.1 9.9 9.3 9 10.1 7.8 9.9 7.7 10.8 7 11.5 6 11.8 5 11.5 4.3 10.8 4.2 9.9 3 10.1 2.1 9.3 2.2 8.1 1 7.8.5 6.5 1.2 5.5.4 4.5.8 3.1 2.1 2.8 2.2 1.6 3.5.9 4.6 1.5z', fill: 'ink' },
    { tag: 'path', d: 'M2.9 5.6Q4 4.3 5.2 5.7 4 6.5 2.9 5.6zM9.1 5.6Q8 4.3 6.8 5.7 8 6.5 9.1 5.6z', fill: 'cut' },
    { tag: 'path', d: 'M4.3 8.2Q6 9.2 7.7 8.2', fill: 'none', stroke: 'cut', strokeWidth: 0.9, linecap: 'round' },
  ],
  // Chosen by the owner on 29 December 2026 from three drawings of each, with new ones of the stones, well, tower, tree, rock
  // and plaque above. The star stays: it stands for a name the app does not know.
  sheepfold: [
    { tag: 'path', d: 'M4.3 10.5A4.8 4.8 0 1 1 7.7 10.5', fill: 'none', stroke: 'ink', strokeWidth: 2, linecap: 'round' },
    { tag: 'path', d: 'M3.2 8.3 1.4 9.9M2.4 6.0 0.0 6.0M3.2 3.7 1.4 2.1M5.4 2.5 5.0 0.1M7.8 2.9 9.0 0.8M9.4 4.8 11.6 3.9M9.4 7.2 11.6 8.1M8.1 8.9 9.4 10.9', fill: 'none', stroke: 'cut', strokeWidth: 0.6 },
    { tag: 'path', d: 'M4.3 6.6 4.8 5 6.4 4.5 7.7 5.5 7.4 7.1 5.6 7.6z', fill: 'ink' },
  ],
  sculpture: [
    { tag: 'path', d: 'M6.2.6C9 .6 10.2 2.8 9.6 5.2 9.2 7.2 7.9 8.4 6 8.4S2.5 7.2 2.3 5C2.1 2.6 3.7.6 6.2.6zM2.6 9.3h6.8v2.1H2.6z', fill: 'ink' },
    { tag: 'circle', cx: 6.5, cy: 4.2, r: 1.6, fill: 'cut' },
  ],
  // Drawn on 24 December 2026 for the layers of bench marks, memorial benches, mills, lighthouses, estate buildings,
  // old street furniture and village curiosities.
  benchmark: [
    { tag: 'path', d: 'M2 2.6h8M6 4.2 3.2 10.6M6 4.2v6.4M6 4.2l2.8 6.4', fill: 'none', stroke: 'ink', strokeWidth: 1.5, linecap: 'round' },
  ],
  bench: [
    { tag: 'rect', x: 1.6, y: 2.2, width: 8.8, height: 2.2, rx: 0.5, fill: 'ink' },
    { tag: 'rect', x: 1, y: 6.2, width: 10, height: 1.6, rx: 0.5, fill: 'ink' },
    { tag: 'path', d: 'M2.8 4.2v6.6M9.2 4.2v6.6', fill: 'none', stroke: 'ink', strokeWidth: 1.3, linecap: 'round' },
  ],
  windmill: [
    { tag: 'path', d: 'M4.3 11 5.1 6.2h1.8l.8 4.8z', fill: 'ink' },
    { tag: 'path', d: 'M2.3 1.5 9.7 8.9M9.7 1.5 2.3 8.9', fill: 'none', stroke: 'ink', strokeWidth: 1.3, linecap: 'round' },
  ],
  lighthouse: [
    { tag: 'path', d: 'M4.1 11 5 4.4h2l.9 6.6z', fill: 'ink' },
    { tag: 'rect', x: 4.7, y: 1.6, width: 2.6, height: 2, rx: 0.4, fill: 'ink' },
    { tag: 'path', d: 'M1.4 2.6h2M8.6 2.6h2', fill: 'none', stroke: 'ink', strokeWidth: 1.2, linecap: 'round' },
    { tag: 'path', d: 'M4.8 7.6h2.4', stroke: 'cut', strokeWidth: 1 },
  ],
  dovecote: [
    { tag: 'path', d: 'M2.4 11V5.6L6 2.2l3.6 3.4V11z', fill: 'ink' },
    { tag: 'circle', cx: 4.6, cy: 6.4, r: 0.75, fill: 'cut' },
    { tag: 'circle', cx: 7.4, cy: 6.4, r: 0.75, fill: 'cut' },
    { tag: 'circle', cx: 6, cy: 8.8, r: 0.75, fill: 'cut' },
  ],
  postbox: [
    { tag: 'path', d: 'M3.8 10V3.8a2.2 2.2 0 0 1 4.4 0V10z', fill: 'ink' },
    { tag: 'path', d: 'M2.8 10.8h6.4M3.2 3.2h5.6', fill: 'none', stroke: 'ink', strokeWidth: 1.2, linecap: 'round' },
    { tag: 'path', d: 'M4.9 5.4h2.2', stroke: 'cut', strokeWidth: 0.9 },
  ],
  pump: [
    { tag: 'rect', x: 4, y: 3.6, width: 2.6, height: 7.4, fill: 'ink' },
    { tag: 'path', d: 'M3.4 3.2h3.8M6.6 4.6l3.6-2.4M4 6.2H2.2v1.6', fill: 'none', stroke: 'ink', strokeWidth: 1.3, linecap: 'round' },
  ],
}
