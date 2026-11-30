-- Passkey accounts (ADR 0013). Times are epoch milliseconds.

CREATE TABLE auth_users (
  id          TEXT PRIMARY KEY,
  username    TEXT NOT NULL UNIQUE COLLATE NOCASE,
  created_at  INTEGER NOT NULL
);

CREATE TABLE auth_passkeys (
  id              TEXT PRIMARY KEY,            -- credential id, base64url
  user_id         TEXT NOT NULL REFERENCES auth_users(id),
  public_key      TEXT NOT NULL,               -- COSE key, base64url
  counter         INTEGER NOT NULL DEFAULT 0,
  transports      TEXT NOT NULL DEFAULT '[]',  -- JSON array
  aaguid          TEXT NOT NULL DEFAULT '',
  device_type     TEXT NOT NULL DEFAULT '',
  backed_up       INTEGER NOT NULL DEFAULT 0,
  nickname        TEXT NOT NULL,
  created_at      INTEGER NOT NULL,
  last_used_at    INTEGER,
  deactivated_at  INTEGER                      -- NULL = active, set = tombstone
);
CREATE INDEX auth_passkeys_user ON auth_passkeys(user_id);

-- One-time WebAuthn challenges.
CREATE TABLE auth_challenges (
  id          TEXT PRIMARY KEY,
  kind        TEXT NOT NULL,
  user_id     TEXT,
  challenge   TEXT NOT NULL,
  data        TEXT NOT NULL DEFAULT '{}',
  expires_at  INTEGER NOT NULL
);

CREATE TABLE auth_sessions (
  id_hash         TEXT PRIMARY KEY,            -- SHA-256 of the cookie token, hex
  user_id         TEXT NOT NULL REFERENCES auth_users(id),
  method          TEXT NOT NULL,               -- passkey | backup_code
  created_at      INTEGER NOT NULL,
  last_seen_at    INTEGER NOT NULL,
  expires_at      INTEGER NOT NULL,
  unlocked_until  INTEGER NOT NULL,
  ip              TEXT NOT NULL DEFAULT '',
  user_agent      TEXT NOT NULL DEFAULT '',
  revoked_at      INTEGER,
  revoked_reason  TEXT
);
CREATE INDEX auth_sessions_user ON auth_sessions(user_id);

CREATE TABLE auth_backup_codes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     TEXT NOT NULL REFERENCES auth_users(id),
  code_hash   TEXT NOT NULL,                   -- SHA-256 of normalized code, hex
  batch       INTEGER NOT NULL,
  created_at  INTEGER NOT NULL,
  used_at     INTEGER
);
CREATE INDEX auth_backup_codes_user ON auth_backup_codes(user_id);
CREATE UNIQUE INDEX auth_backup_codes_hash ON auth_backup_codes(user_id, code_hash);

CREATE TABLE auth_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     TEXT,
  kind        TEXT NOT NULL,
  detail      TEXT NOT NULL DEFAULT '',
  ip          TEXT NOT NULL DEFAULT '',
  user_agent  TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL
);
CREATE INDEX auth_events_user ON auth_events(user_id, id);
CREATE INDEX auth_events_ip ON auth_events(ip, created_at);
