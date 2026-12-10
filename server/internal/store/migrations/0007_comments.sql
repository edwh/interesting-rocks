-- 0007_comments: comments from people on a place and reports of them (docs/app/design/comments.md 4.1, decisions I-47
-- to I-52). Runs whether or not COMMENTS_ENABLED is set.
CREATE TABLE comments (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  id         TEXT    NOT NULL,                      -- client UUIDv7
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key        TEXT    NOT NULL UNIQUE,               -- 22 random base64url chars: the public id
  place_id   TEXT NOT NULL, layer TEXT NOT NULL, place_name TEXT NOT NULL, place_lat5 INTEGER NOT NULL, place_lon5 INTEGER NOT NULL,
  day        TEXT    NOT NULL,                      -- the day written, on the phone
  body       TEXT    NOT NULL,                      -- the comment's text as cleaned; '' once removed
  credit     TEXT    NOT NULL,                      -- the name, frozen for this comment
  licence    TEXT    NOT NULL CHECK (licence = 'CC-BY-SA-4.0'),
  agreement  INTEGER NOT NULL, agreed_at INTEGER NOT NULL,
  body_hash  BLOB    NOT NULL,                      -- of the canonical record, for the idempotency check
  flags      INTEGER NOT NULL DEFAULT 0,            -- 1 url, 2 email, 4 phone in the text, as reports
  state      TEXT    NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','accepted','rejected','removed','taken_down','expired')),
  reason     TEXT,                                  -- reject reason code
  hidden     INTEGER NOT NULL DEFAULT 0,            -- 1 while three open reports hide it
  created_at INTEGER NOT NULL, decided_at INTEGER,  -- decided_at is also when a removed row was removed
  decided_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (user_id, id)
) STRICT;
CREATE INDEX comments_place ON comments(place_id, state, day);
CREATE INDEX comments_queue ON comments(created_at) WHERE state = 'pending';
CREATE INDEX comments_user  ON comments(user_id, seq DESC);
CREATE TABLE comment_flags (
  seq         INTEGER PRIMARY KEY AUTOINCREMENT,
  comment_seq INTEGER NOT NULL REFERENCES comments(seq) ON DELETE CASCADE,
  device_id   TEXT    NOT NULL,                     -- the reporting device; not a foreign key
  reason      TEXT    NOT NULL CHECK (reason IN ('offensive','private','spam','misleading','unlawful','other')),
  note        TEXT,                                 -- 0 to 300 characters
  state       TEXT    NOT NULL DEFAULT 'open' CHECK (state IN ('open','kept','taken_down')),
  created_at  INTEGER NOT NULL, decided_at INTEGER,
  UNIQUE (comment_seq, device_id)
) STRICT;
CREATE INDEX comment_flags_open ON comment_flags(created_at) WHERE state = 'open';
