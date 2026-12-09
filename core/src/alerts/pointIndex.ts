// The engine reads places through a small interface; this adapts the points file reader of core/src/points to it.
// The reader's covering box is used as it is, so the engine never reimplements the file layout or the cell grid.
import { FLAG_APPROX, FLAG_APPROX_STATED, type PointsFile } from '../points'
import type { PointIndex } from './types'

export function pointIndexOf(file: PointsFile, meta: { dataVersion: string; contentHash: string }): PointIndex {
  return {
    dataVersion: meta.dataVersion,
    contentHash: meta.contentHash,
    layerCount: file.header.layerCount,
    forEachInBox(la0, la1, lo0, lo1, visit) {
      file.forEachInBox({ la0, la1, lo0, lo1 }, (i) => {
        const flags = file.flagsAt(i)
        visit({
          n: file.nAt(i),
          lat5: file.latAt(i),
          lon5: file.lonAt(i),
          layer: file.layerAt(i),
          tier: file.tierAt(i),
          access: file.accessAt(i),
          approx: (flags & FLAG_APPROX_STATED) !== 0 && (flags & FLAG_APPROX) !== 0,
        })
      })
    },
  }
}
