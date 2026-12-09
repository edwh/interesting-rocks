-- 0004_suggestions: suggested data sources (design server.md 3.3).
CREATE TABLE suggestions (
  seq         INTEGER PRIMARY KEY AUTOINCREMENT,
  id          TEXT    NOT NULL,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,   -- NULL after the person is gone (kept only if accepted or done)
  name TEXT NOT NULL, url TEXT, covers TEXT NOT NULL, layer TEXT, size TEXT,
  format TEXT NOT NULL, licence TEXT NOT NULL, why TEXT, i_run_it INTEGER NOT NULL DEFAULT 0, contact_ok INTEGER NOT NULL DEFAULT 0,
  body_hash   BLOB    NOT NULL,
  status      TEXT    NOT NULL DEFAULT 'new' CHECK (status IN ('new','seen','accepted','declined','done')),
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  UNIQUE (user_id, id)
) STRICT;
CREATE INDEX suggestions_status ON suggestions(status, seq);
