-- 0002_reports: reports, their reviewable parts, the corrections table and the public community status (design server.md 3.3).
CREATE TABLE reports (
  seq         INTEGER PRIMARY KEY AUTOINCREMENT,
  id          TEXT    NOT NULL,                         -- client UUIDv7
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  place_id    TEXT    NOT NULL,
  layer       TEXT    NOT NULL,
  day         TEXT    NOT NULL,
  outcome     TEXT    NOT NULL CHECK (outcome IN ('found','not_found','not_looked')),
  band        TEXT    NOT NULL CHECK (band IN ('at','near','away','unknown')),
  condition   TEXT,
  access      TEXT,
  gone        INTEGER NOT NULL DEFAULT 0,
  needs       TEXT    NOT NULL DEFAULT '',              -- sorted, comma separated
  body        TEXT    NOT NULL,                         -- canonical JSON
  body_hash   BLOB    NOT NULL,
  flags       INTEGER NOT NULL DEFAULT 0,               -- 1 url, 2 email, 4 phone found in free text
  status      TEXT    NOT NULL DEFAULT 'active' CHECK (status IN ('active','withdrawn')),
  created_at  INTEGER NOT NULL,
  withdrawn_at INTEGER,
  UNIQUE (user_id, id)
) STRICT;
CREATE INDEX reports_place ON reports(place_id, status, day);
CREATE INDEX reports_user ON reports(user_id, seq DESC);
CREATE INDEX reports_user_place_day ON reports(user_id, place_id, day);
CREATE INDEX reports_withdrawn ON reports(withdrawn_at) WHERE status = 'withdrawn';

CREATE TABLE report_parts (
  report_seq  INTEGER NOT NULL REFERENCES reports(seq) ON DELETE CASCADE,
  part        TEXT    NOT NULL,                         -- position | gone | access | detail:<n> | note
  review      TEXT    NOT NULL DEFAULT 'pending' CHECK (review IN ('pending','accepted','rejected','stale')),
  created_at  INTEGER NOT NULL,
  decided_at  INTEGER,
  decided_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  final_text  TEXT,
  publish     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (report_seq, part)
) STRICT, WITHOUT ROWID;
CREATE INDEX parts_queue ON report_parts(created_at) WHERE review = 'pending';

CREATE TABLE export_batches (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at INTEGER NOT NULL, changes INTEGER NOT NULL, file TEXT NOT NULL) STRICT;

CREATE TABLE corrections (                               -- accepted facts; no link to a person
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  report_seq  INTEGER,                                   -- plain number, no foreign key; set NULL when the report goes
  part        TEXT    NOT NULL,
  place_id    TEXT    NOT NULL,
  layer       TEXT    NOT NULL,
  place_name  TEXT    NOT NULL,
  place_src   TEXT,
  kind        TEXT    NOT NULL CHECK (kind IN ('move','gone','access','set','note')),
  payload     TEXT    NOT NULL,                         -- JSON
  day         TEXT    NOT NULL,                         -- the report's day
  decided_at  INTEGER NOT NULL,
  exported_in INTEGER REFERENCES export_batches(id)
) STRICT;
CREATE INDEX corrections_open ON corrections(decided_at) WHERE exported_in IS NULL;
CREATE UNIQUE INDEX corrections_part ON corrections(report_seq, part) WHERE report_seq IS NOT NULL;

CREATE TABLE place_status (
  place_id    TEXT    PRIMARY KEY,
  seq         INTEGER NOT NULL,
  removed     INTEGER NOT NULL DEFAULT 0,
  body        TEXT    NOT NULL,                         -- the public JSON record, without id
  changed_at  INTEGER NOT NULL
) STRICT, WITHOUT ROWID;
CREATE INDEX place_status_seq ON place_status(seq);
