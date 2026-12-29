// Which of two records of the same place says more (the owner, 29 December 2026: "We should be resolving duplicates in favor
// of the entries with most information"). Used by scripts/build-layers.mjs when a layer's sources hold a place twice.
//
// A record is kept or dropped whole. Its fields come from one source under one licence and that source's credit, and mixing
// two sources' words in one record would leave nobody able to say whose they are. Photos are the exception: each carries its
// own author and licence, so a record without one takes the dropped record's, and a layer may join them ("dedupePhotos").
//
// The Milestone Society's records are never dropped for another source's: they are used with its permission, and the owner's
// rule is that a stone in both is shown from the Society's list alone (18 December 2026).

// Sentences our own fetch scripts write when a source says nothing: they tell a visitor nothing either.
const STOCK = /[^.]*\b(photographed at this location|the map position is where the photo was taken|the sources do not say|a faded painted advertisement for|a faded hand-painted advertising sign|listed (?:at|in) (?:grade|category))\b[^.]*\.?/gi;
const PLAIN = new Set(('a an the and of at in on by to near old former remains with faded green man men ghost sign signs ghostsign ghostsigns painted wall war memorial memorials ' +
  'cenotaph cross stone statue sculpture monument building listed milestone dovecote dovecot sundial pump pound pinfold stocks trough fountain windmill watermill mill lighthouse').split(' '));
const tokens = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f'’]/g, '').match(/[a-z0-9]+/g) || [];
/** Has it a name of its own ("Army Club Cigarettes"), more than its kind and where it is ("Ghost sign, Boundary Road")? */
export function namesIt(r) {
  const where = new Set(tokens(r.place));
  return tokens(r.name).some((w) => !PLAIN.has(w) && !where.has(w));
}

/** How much a record tells a visitor. photos: how many of its photos may be shown. */
export function fullness(r, photos = (r.photos || []).length) {
  const about = String(r.about || '').replace(STOCK, '').trim().length, note = String(r.note || '').length;
  let n = photos ? 3 + (Math.min(photos, 4) - 1) * 0.5 : 0; // a picture says much, three hardly more than one
  n += about > 15 ? 2 + Math.min(about, 300) / 100 : 0; // up to 5
  n += note ? 1 : 0;
  if (namesIt(r)) n += 4;
  if (!r.approx) n += 1;                            // an exact spot can be found
  for (const k of ['artist', 'author', 'year', 'place', 'grade', 'count']) if (r[k]) n += 1;
  if (r.kind && !/^listed building/i.test(r.kind)) n += 1.5; // what it is; "Listed building, Category A" does not say
  if (/wikipedia\.org/.test(r.url || '')) n += 2; else if (r.url) n += 0.5;
  if (r.access && r.access !== 'unknown') n += 0.5;
  return n;
}

const fromSociety = (r) => /^mss /.test(r.src || '');
/** Should the later record take the kept one's place? Only when it clearly says more: an equal one changes nothing. */
export function isFuller(later, kept, count = (r) => (r.photos || []).length) {
  if (fromSociety(kept) || kept._app || later._app) return false;
  if (fromSociety(later)) return true;
  return fullness(later, count(later)) > fullness(kept, count(kept)) + 1;
}
