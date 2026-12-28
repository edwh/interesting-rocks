/**
 * The shape of a place's id, the same on the phone, on the server (internal/reports PlaceIDRE, docs/app/api.md D-API-08) and in
 * the data build (scripts/app/lib/load.mjs ID_SHAPE). The underscore came with the Milestone Society's records: their ids
 * keep the Society's own numbers ("mss-ch_chwa03" from CH_CHWA03), as they are in the website's links.
 */
export const PLACE_ID = /^[a-z0-9][a-z0-9_-]{0,79}$/
export const isPlaceId = (id: string): boolean => PLACE_ID.test(id)
