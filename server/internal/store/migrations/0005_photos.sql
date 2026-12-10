-- 0005_photos: photos from people and reports of them (docs/app/design/photos.md 6.1, decisions I-29, I-41 to I-43).
-- Positions are columns here and never in a file. Files are named by key under PHOTO_DIR/files and deleted after the
-- transaction that moves a row out of pending or accepted commits.
CREATE TABLE photos (
  seq         INTEGER PRIMARY KEY AUTOINCREMENT,
  id          TEXT    NOT NULL,                      -- client UUIDv7
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key         TEXT    NOT NULL UNIQUE,               -- 22 random base64url chars: names the files, public id
  place_id    TEXT NOT NULL, layer TEXT NOT NULL, place_name TEXT NOT NULL, place_lat5 INTEGER NOT NULL, place_lon5 INTEGER NOT NULL,
  report_id   TEXT,                                  -- the visit log's client id, no foreign key
  taken_day   TEXT    NOT NULL,
  source      TEXT    NOT NULL CHECK (source IN ('camera','library')),
  pos_lat5 INTEGER, pos_lon5 INTEGER, pos_acc_m INTEGER, pos_from TEXT CHECK (pos_from IN ('phone','file')),
  credit      TEXT    NOT NULL,                      -- the name, frozen for this photo
  licence     TEXT    NOT NULL CHECK (licence = 'CC-BY-SA-4.0'),
  agreement   INTEGER NOT NULL, agreed_at INTEGER NOT NULL,
  sha256      BLOB    NOT NULL,                      -- of the upload, for the idempotency check
  width INTEGER NOT NULL, height INTEGER NOT NULL,   -- of the display copy
  disk_bytes  INTEGER NOT NULL,                      -- both copies; 0 once the files are gone
  state       TEXT    NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','accepted','rejected','removed','taken_down','expired')),
  reason      TEXT,                                  -- reject reason code
  hidden      INTEGER NOT NULL DEFAULT 0,            -- 1 while three open reports hide it
  created_at  INTEGER NOT NULL, decided_at INTEGER,  -- decided_at is also when a removed row was removed
  decided_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (user_id, id)
) STRICT;
CREATE INDEX photos_place ON photos(place_id, state, decided_at);
CREATE INDEX photos_queue ON photos(created_at) WHERE state = 'pending';
CREATE INDEX photos_user  ON photos(user_id, seq DESC);
CREATE TABLE photo_flags (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  photo_seq  INTEGER NOT NULL REFERENCES photos(seq) ON DELETE CASCADE,
  device_id  TEXT    NOT NULL,                       -- the reporting device; not a foreign key
  reason     TEXT    NOT NULL CHECK (reason IN ('person','offensive','unlawful','private','copy','wrong_place','other')),
  note       TEXT,                                   -- 0 to 300 characters
  state      TEXT    NOT NULL DEFAULT 'open' CHECK (state IN ('open','kept','taken_down')),
  created_at INTEGER NOT NULL, decided_at INTEGER,
  UNIQUE (photo_seq, device_id)
) STRICT;
CREATE INDEX flags_open ON photo_flags(created_at) WHERE state = 'open';
