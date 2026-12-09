-- 0001_core: accounts, devices, sign-in, deletion requests, browser sessions, mail log (design server.md 3.3).
-- All tables are STRICT. Time is integer Unix seconds (UTC); days are TEXT 'YYYY-MM-DD' unless a column says days since 1970.
CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL) STRICT;

CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;         -- 'created_at', 'last_window_sweep', 'last_maturity_sweep'
CREATE TABLE counters (name TEXT PRIMARY KEY, value INTEGER NOT NULL) STRICT;  -- 'sync', 'status'
INSERT INTO counters(name, value) VALUES ('sync', 0), ('status', 0);

CREATE TABLE users (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,        -- never reused
  email       TEXT    NOT NULL UNIQUE,                  -- lower-case, normalised
  created_at  INTEGER NOT NULL,
  sync_id     TEXT    NOT NULL,                         -- 8 base64url chars, random; part of the sync cursor
  muted_at    INTEGER,
  sandbox     INTEGER NOT NULL DEFAULT 0 CHECK (sandbox IN (0,1))   -- the store-reviewer account
) STRICT;

CREATE TABLE devices (
  id            TEXT    PRIMARY KEY,                    -- 16 base64url chars (12 random bytes)
  token_hash    BLOB    NOT NULL UNIQUE,                -- SHA-256 of the 32-byte token
  user_id       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  platform      TEXT    NOT NULL CHECK (platform IN ('android','ios','web','test')),
  label         TEXT    NOT NULL DEFAULT '',
  app_version   TEXT    NOT NULL DEFAULT '',
  created_at    INTEGER NOT NULL,
  last_seen_day INTEGER NOT NULL,                       -- days since 1970-01-01; written at most once a day
  signed_in_at  INTEGER
) STRICT;
CREATE INDEX devices_user ON devices(user_id) WHERE user_id IS NOT NULL;
CREATE INDEX devices_idle ON devices(last_seen_day) WHERE user_id IS NULL;

CREATE TABLE logins (
  request      TEXT    PRIMARY KEY,                     -- 24 base64url chars (18 random bytes)
  link_hash    BLOB    NOT NULL UNIQUE,                 -- SHA-256 of the 32-byte link
  kind         TEXT    NOT NULL CHECK (kind IN ('app','web')),
  device_id    TEXT    REFERENCES devices(id) ON DELETE CASCADE,   -- NULL for web (review) sign-ins
  email        TEXT    NOT NULL,
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  approved_at  INTEGER,
  withdrawn_at INTEGER,
  user_id      INTEGER REFERENCES users(id) ON DELETE CASCADE      -- set when approved
) STRICT;
CREATE INDEX logins_device ON logins(device_id) WHERE approved_at IS NULL AND withdrawn_at IS NULL;
CREATE INDEX logins_email_time ON logins(email, created_at);
CREATE INDEX logins_expiry ON logins(expires_at);

CREATE TABLE deletions (
  id          TEXT    PRIMARY KEY,                      -- 16 base64url chars
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  link_hash   BLOB    NOT NULL UNIQUE,
  code_hash   BLOB    NOT NULL,                         -- HMAC-SHA256(secret, id || code)
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  attempts    INTEGER NOT NULL DEFAULT 0,
  used_at     INTEGER
) STRICT;
CREATE INDEX deletions_user ON deletions(user_id, created_at);

CREATE TABLE web_sessions (
  id_hash     BLOB    PRIMARY KEY,                      -- SHA-256 of the cookie value
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,                         -- absolute: created_at + 12 h
  last_seen_at INTEGER NOT NULL                         -- idle limit 2 h
) STRICT;

CREATE TABLE mail_log (at INTEGER NOT NULL, kind TEXT NOT NULL) STRICT;       -- sign-in, deletion, review; for the hourly ceiling
CREATE INDEX mail_log_at ON mail_log(at);

CREATE TABLE blocked_emails (email_hmac BLOB PRIMARY KEY, created_at INTEGER NOT NULL) STRICT;   -- muted accounts that were deleted
