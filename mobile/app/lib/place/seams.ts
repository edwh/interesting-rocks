// Words of the place card and Which way? that the catalogue keeps but no screen shows at the moment, named here so
// that the text lint (scripts/app/lint-text.mjs --usage) does not report them as unused. Nothing is built here.
// The card's community, log and mine slots, once listed here too, were filled by milestone 4 (components/reports/).
//
//   card.close, way.back   the sheet's close button and the full-height layer's back arrow use common.close and
//                          common.back; these stay for a screen that has its own
//   card.handle            the sheet's drag handle is hidden from screen readers (Close does the same job)
//   way.log                Which way? on arrival offers Mark as visited (way.visit), which leads into logging the
//                          visit (decision I-70)
//   card.fact.listed       the "Listed {year}" form of the Date row, for when the listed layers carry their dates
//
// text-keys: way.log way.back card.close card.handle card.fact.listed
export {}
