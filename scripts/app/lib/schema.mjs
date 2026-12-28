// The places database schema and the constants that go with it (data.md sections 1 and 3). The statements are the
// text of data.md 1.2 and are what sqlite_master must hold (test DB-SCHEMA-01). Nothing here may need more than
// SQLite 3.8.2; see data.md 1.1 for what is forbidden.

export const SCHEMA_VERSION = 1
export const POINTS_FORMAT = 1
export const MANIFEST_FORMAT = 1
export const SCRIPT_VERSION = 1
// The first app version that reads this schema. It is a property of the data format, not of today's app:
// raise it only when the format changes in a way older apps cannot read.
export const MIN_APP_VERSION = '0.1.0'
/** The first that takes a place id with an underscore, as the Milestone Society's records have (core/src/places/id.ts). */
export const UNDERSCORE_MIN_APP_VERSION = '0.11.0'
export const APPLICATION_ID = 0x49524b53 // "IRKS"
export const PAGE_SIZE = 4096

export const ACCESS = ['open', 'limited', 'unknown', 'gone']

export const DEFAULT_PHOTO_BASE = 'https://interesting-rocks.org/map/'

export const LICENCE_NOTICE =
  'This database combines records under several licences, listed for each layer. Records derived from OpenStreetMap ' +
  'are available under the Open Database Licence 1.0. The Interesting Rocks code is under the GNU AGPL version 3; that licence ' +
  'does not cover this data.'
/** Joined to the notice when the data holds the Society's records (ids starting mss-). */
export const SOCIETY_NOTICE =
  "The Milestone Society's records are the copyright of The Milestone Society, used with its permission. They are not under an open licence."

export const DATA_LICENCES = [
  { name: 'Open Database Licence 1.0', url: 'https://opendatacommons.org/licenses/odbl/1-0/' },
  { name: 'CC0 1.0', url: 'https://creativecommons.org/publicdomain/zero/1.0/' },
  { name: 'Open Government Licence v3.0', url: 'https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/' },
  { name: 'Public Domain Dedication and Licence 1.0', url: 'https://opendatacommons.org/licenses/pddl/1-0/' },
  { name: 'Photos: each under its own Creative Commons licence or public domain', url: '' },
]

/** Columns of each table in table order, as the content hash and the readers use them. */
export const LAYER_COLUMNS = [
  'idx', 'key', 'name', 'icon', 'family', 'color', 'ink', 'description', 'source', 'licence', 'attribution', 'fetched',
  'curated', 'compact', 'default_on', 'default_access', 'place_count', 'tier1_count', 'photo_count', 'url_prefixes', 'kinds',
]
export const PLACE_COLUMNS = [
  'n', 'id', 'layer', 'tier', 'access', 'approx', 'photos', 'lat5', 'lon5', 'cell', 'name', 'kind', 'grade', 'place', 'seen',
]
export const DETAIL_COLUMNS = [
  'group_name', 'artist', 'author', 'region', 'year', 'about', 'note', 'url', 'grid', 'wikidata', 'src', 'seen_by', 'item_count',
]
export const PHOTO_COLUMNS = ['pos', 'src', 'page', 'licence', 'artist', 'title', 'date']

/**
 * The CREATE statements in the order the build runs them (data.md 1.2). The text is stored in the file, so line
 * endings are made LF here: a checkout that turns this file into CRLF must not change the database bytes.
 */
export const CREATE_TABLES = [
  `CREATE TABLE meta(
  key   TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
) WITHOUT ROWID`,
  `CREATE TABLE layers(
  idx            INTEGER PRIMARY KEY,
  key            TEXT NOT NULL UNIQUE,
  name           TEXT NOT NULL,
  icon           TEXT NOT NULL,
  family         TEXT NOT NULL,
  color          TEXT NOT NULL,
  ink            TEXT NOT NULL,
  description    TEXT NOT NULL,
  source         TEXT NOT NULL,
  licence        TEXT NOT NULL,
  attribution    TEXT NOT NULL,
  fetched        TEXT,
  curated        INTEGER NOT NULL,
  compact        INTEGER NOT NULL,
  default_on     INTEGER NOT NULL,
  default_access INTEGER NOT NULL,
  place_count    INTEGER NOT NULL,
  tier1_count    INTEGER NOT NULL,
  photo_count    INTEGER NOT NULL,
  url_prefixes   TEXT,
  kinds          TEXT
)`,
  `CREATE TABLE places(
  n      INTEGER PRIMARY KEY,
  id     TEXT NOT NULL UNIQUE,
  layer  INTEGER NOT NULL REFERENCES layers(idx),
  tier   INTEGER NOT NULL CHECK (tier IN (1,2)),
  access INTEGER NOT NULL CHECK (access BETWEEN 0 AND 3),
  approx INTEGER CHECK (approx IN (0,1)),
  photos INTEGER NOT NULL CHECK (photos >= 0),
  lat5   INTEGER NOT NULL CHECK (lat5 BETWEEN 4980000 AND 6100000),
  lon5   INTEGER NOT NULL CHECK (lon5 BETWEEN -1070000 AND 200000),
  cell   INTEGER NOT NULL,
  name   TEXT NOT NULL,
  kind   TEXT,
  grade  TEXT,
  place  TEXT,
  seen   TEXT
)`,
  `CREATE TABLE place_detail(
  n          INTEGER PRIMARY KEY REFERENCES places(n),
  group_name TEXT,
  artist     TEXT,
  author     TEXT,
  region     TEXT,
  year       TEXT,
  about      TEXT,
  note       TEXT,
  url        TEXT,
  grid       TEXT,
  wikidata   TEXT,
  src        TEXT,
  seen_by    TEXT,
  item_count INTEGER
)`,
  `CREATE TABLE photos(
  n       INTEGER NOT NULL REFERENCES places(n),
  pos     INTEGER NOT NULL,
  src     TEXT NOT NULL,
  page    TEXT NOT NULL,
  licence TEXT NOT NULL,
  artist  TEXT NOT NULL,
  title   TEXT,
  date    TEXT,
  PRIMARY KEY (n, pos)
) WITHOUT ROWID`,
  `CREATE TABLE place_search(
  n INTEGER PRIMARY KEY REFERENCES places(n),
  q TEXT NOT NULL
)`,
  `CREATE TABLE id_aliases(
  old_id TEXT PRIMARY KEY NOT NULL,
  id     TEXT NOT NULL
) WITHOUT ROWID`,
].map((sql) => sql.replace(/\r\n/g, '\n'))

export const CREATE_INDEX = 'CREATE INDEX places_cell ON places(cell, layer, tier, access)'

/** What F-12 forbids in the stored schema text. */
export const FORBIDDEN_SCHEMA = /\b(GENERATED|STRICT|VIRTUAL|TRIGGER|VIEW)\b|fts|rtree/i

export const TABLE_NAMES = ['meta', 'layers', 'places', 'place_detail', 'photos', 'place_search', 'id_aliases']
