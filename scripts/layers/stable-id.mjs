// The id the build gives a record of a bulk layer, from its most stable source reference (scripts/build-layers.mjs).
// scripts/layers/apply-corrections.mjs uses it to tell whether a correction's source id names the record its id does.
import crypto from 'crypto';

// Ids must survive a re-scan, because visited and wishlist entries are keyed by them. Bulk layers take
// their id from the most stable source reference rather than the name (which a source can change).
// Curated layers keep their readable ids, so existing links keep working.
const hash8 = s => crypto.createHash('sha1').update(s).digest('hex').slice(0, 8);
export function stableId(r) {
  const src = String(r.src || '');
  let m;
  // A place added through the app keeps the id the phone made when it was sent (decision I-46).
  if ((m = /^interesting-rocks (ir-[0-9a-f-]{36})$/.exec(src))) return m[1];
  // The Atlas of Hillforts' own number, before the Wikidata item a record may also carry (which can change).
  if ((m = /^hillforts ([A-Z]+\d+)/i.exec(src))) return 'hf-' + m[1].toLowerCase();
  if ((m = /openplaques (\d+)/.exec(src))) return 'op-' + m[1];
  // The Milestone Society's national id (county prefix and road code), which the Society keeps when it revises a record.
  // Other Society datasets carry a two-letter code ("fp/AG_NN0521V" for a fingerpost). Their ids can hold "-", "." and the
  // fractions of canal mileposts ("BOL-08¼"), spelt q, h and t so that quarter, half and three-quarter posts stay apart
  // (and 1e, 3e, 5e and 7e for eighths: "LLC-063⅝").
  if ((m = /^mss (?:([a-z]{2})\/)?(\S+)$/.exec(src))) return 'mss-' + (m[1] ? m[1] + '-' : '') + m[2].toLowerCase().replace(/[¼½¾⅛⅜⅝⅞]/g, c => ({ '¼': 'q', '½': 'h', '¾': 't', '⅛': '1e', '⅜': '3e', '⅝': '5e', '⅞': '7e' })[c]).replace(/[^a-z0-9_]+/g, '-').replace(/-$/, '');
  if ((m = /wikidata (Q\d+)/.exec(src)) || (r.wikidata && (m = [0, r.wikidata]))) return 'wd-' + m[1].toLowerCase();
  if ((m = /nhle (\d+)/.exec(src))) return 'nhle-' + m[1];
  if ((m = /hes (LB\d+)/i.exec(src))) return 'hes-' + m[1].toLowerCase();
  if ((m = /cadw (\d+)/.exec(src))) return 'cadw-' + m[1];
  if ((m = /osm (node|way|relation) (\d+)/.exec(src))) return `osm-${m[1][0]}${m[2]}`;
  if ((m = /\bgcr (\d+)/.exec(src))) return 'gcr-' + m[1];
  if ((m = /\blpo ([^;]+)/.exec(src))) return 'lpo-' + m[1].trim().toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const geo = [...src.matchAll(/geograph (\d+)/g)].map(x => +x[1]).sort((a, b) => a - b);
  const files = [...src.matchAll(/commons (File:[^+;]+?\.(?:jpe?g|png|tiff?|gif))/gi)].map(x => x[1].trim()).sort();
  if (files.length) return 'cm-' + hash8(files[0]);
  if (geo.length) return 'geo-' + geo[0];
  if ((m = /london-ghostsigns ([a-z0-9-]+)/.exec(src))) return 'lgs-' + m[1];
  return null;
}
