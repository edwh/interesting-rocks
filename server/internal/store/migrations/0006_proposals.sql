-- 0006_proposals: new places proposed by people (docs/app/design/new-places.md 4.1, decisions I-32, I-44 to I-46).
-- The place id is 'ir-' || id. Released rows (removed by the sender after acceptance or export, or of a deleted
-- account) keep the place and nothing of the person: user_id, note, the fix and nearby cleared. Runs whether or not
-- PLACES_ENABLED is set.
CREATE TABLE proposals (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  id         TEXT    NOT NULL UNIQUE,                 -- client UUIDv7, unique over all accounts
  user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,   -- NULL once released
  layer      TEXT,                                    -- NULL: not sure
  name       TEXT    NOT NULL,
  note       TEXT,                                    -- NULL once released
  lat5 INTEGER NOT NULL, lon5 INTEGER NOT NULL,
  method     TEXT    NOT NULL CHECK (method IN ('gps','map')), acc_m INTEGER,
  fix_lat5 INTEGER, fix_lon5 INTEGER, fix_acc_m INTEGER,         -- the phone's position; NULL once released
  seen_day   TEXT    NOT NULL,
  nearby     TEXT    NOT NULL DEFAULT '[]',           -- JSON: what the phone showed; '[]' once released
  data_version TEXT,
  agreement  INTEGER NOT NULL, agreed_at INTEGER NOT NULL,
  body_hash  BLOB    NOT NULL,                        -- of the canonical record; empty once released
  flags      INTEGER NOT NULL DEFAULT 0,              -- 1 url, 2 email, 4 phone in the note, as reports
  state      TEXT    NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','accepted','rejected','expired','taken_down')),
  reason     TEXT,
  final_layer TEXT, final_name TEXT, final_lat5 INTEGER, final_lon5 INTEGER, about TEXT,   -- as accepted
  created_at INTEGER NOT NULL, decided_at INTEGER,
  decided_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  exported_in INTEGER REFERENCES export_batches(id),  -- the batch that published it
  removed_in  INTEGER REFERENCES export_batches(id)   -- the batch that took it out again
) STRICT;
CREATE INDEX proposals_queue ON proposals(created_at) WHERE state = 'pending';
CREATE INDEX proposals_user  ON proposals(user_id, seq DESC);
CREATE INDEX proposals_pos   ON proposals(lat5, lon5);
