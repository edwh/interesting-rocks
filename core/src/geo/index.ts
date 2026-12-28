export * from './distance'
export * from './compass'
export * from './bounds'
export * from './osgb'
// cell.ts is the data-build task's. Its `Box` has the same name as the storage port's `Box` (the same four
// fields), and core/src/index.ts re-exports both areas, so it is exported here as `GridBox`.
export {
  BOUNDS,
  CELL_LAT5,
  CELL_LON5,
  MAX_BOX_ROWS,
  METRES_PER_LAT5,
  ORIGIN_LAT5,
  ORIGIN_LON5,
  STRIDE,
  boxAround,
  boxCellRanges,
  cellOf,
  clampBox,
  colOf,
  coveringBox,
  rowOf,
} from './cell'
export type { Box as GridBox, BoxPlan, CellRange } from './cell'
