-- 0008_visit_shares: visits people chose to share by a link (docs/app/design/server.md section 18, decision I-72). The page
-- at /visit/<key> is made from this row, the places database and the photo it names, looked up each time it is asked for.
CREATE TABLE visit_shares (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  key        TEXT    NOT NULL UNIQUE,               -- 22 random base64url chars: the address, known only to those given it
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  place_id   TEXT    NOT NULL,
  day        TEXT    NOT NULL,                      -- the day of the visit, on the phone
  photo_id   TEXT,                                  -- the client id of the photo the person chose, no foreign key; NULL for none
  credit     TEXT    NOT NULL,                      -- the name shown; '' for none
  words      TEXT    NOT NULL,                      -- the person's comment; '' for none
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX visit_shares_visit ON visit_shares(user_id, place_id, day);
