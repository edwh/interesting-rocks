-- 0003_sync: visited and wishlist rows kept with the account (design server.md 3.3).
CREATE TABLE sync_items (
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        TEXT    NOT NULL CHECK (kind IN ('visited','wishlist')),
  place_id    TEXT    NOT NULL,
  present     INTEGER NOT NULL CHECK (present IN (0,1)),
  day         TEXT,
  at_ms       INTEGER NOT NULL,
  device_id   TEXT    NOT NULL,                         -- the writer; not a foreign key (devices can be deleted)
  name        TEXT,
  layer       TEXT,
  lat5        INTEGER,                                  -- degrees * 1e5
  lon5        INTEGER,
  seq         INTEGER NOT NULL,
  PRIMARY KEY (user_id, kind, place_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX sync_user_seq ON sync_items(user_id, seq);
