// SEAMS of the place card and Which way? for later milestones (decisions.md, build order). Nothing is built here;
// this file says where the parts go, so that the words written for them are not reported as unused.
//
//   Milestone 4, "Recent visits" (the community status of a place): the `community` slot of PlaceCard.vue, built from
//     the status record the server returns, with the words card.community.*
//   Milestone 4, "Log a visit": the `log` slot of PlaceCard.vue beside Want to visit (card.log), the primary button
//     of Which way? on arrival (way.log), and the action of the "Marked as visited" snackbar (lib/place/actions.ts)
//   Milestone 4, "Your reports on this place": the `mine` slot of PlaceCard.vue, with card.mine.*
//
// Words of this milestone that the shared interface pieces answer with their own: the sheet's close button and the
// full-height layer's back arrow use common.close and common.back, so card.close and way.back are kept for a screen
// that has its own; the "Listed {year}" form of the Date row (card.fact.listed) comes with the listed layers' dates.
//
// text-keys: card.log card.mine. card.community. way.log way.back card.close card.handle card.fact.listed

/** The slots that stay empty until the milestone that fills them. */
export const CARD_SEAM_SLOTS = ['community', 'log', 'mine'] as const
