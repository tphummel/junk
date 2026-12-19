// Database schema, applied by the Worker itself (ADR 0007). There is no deploy-time migration step:
// the first request that needs the database in each Worker instance runs `ensureSchema`, so production,
// every preview branch and local dev set themselves up.
//
// Rules for MIGRATIONS:
//   - Append only. Never edit or reorder a migration that has shipped; add a new one.
//   - Write statements idempotently where SQLite allows (CREATE ... IF NOT EXISTS, INSERT OR IGNORE). Two
//     instances can race to apply the same migration; a migration is one atomic batch, and a loser whose
//     batch fails is fine if the winner has recorded the migration (ALTER TABLE ADD COLUMN relies on this).
//   - Be backwards compatible with the code still serving traffic: add, don't rename or drop in the same release.
//   - Tables are prefixed by feature (ADR 0007).

export interface Migration {
  /** Sortable, unique, never reused: `NNNN_name`. */
  id: string;
  statements: string[];
}

export const MIGRATIONS: Migration[] = [
  {
    // Passkey accounts (ADR 0008). Times are epoch milliseconds.
    id: "0001_auth",
    statements: [
      `CREATE TABLE IF NOT EXISTS auth_users (
  id          TEXT PRIMARY KEY,
  username    TEXT NOT NULL UNIQUE COLLATE NOCASE,
  created_at  INTEGER NOT NULL
)`,
      `CREATE TABLE IF NOT EXISTS auth_passkeys (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES auth_users(id),
  public_key      TEXT NOT NULL,
  counter         INTEGER NOT NULL DEFAULT 0,
  transports      TEXT NOT NULL DEFAULT '[]',
  aaguid          TEXT NOT NULL DEFAULT '',
  device_type     TEXT NOT NULL DEFAULT '',
  backed_up       INTEGER NOT NULL DEFAULT 0,
  nickname        TEXT NOT NULL,
  created_at      INTEGER NOT NULL,
  last_used_at    INTEGER,
  deactivated_at  INTEGER
)`,
      `CREATE INDEX IF NOT EXISTS auth_passkeys_user ON auth_passkeys(user_id)`,
      `CREATE TABLE IF NOT EXISTS auth_challenges (
  id          TEXT PRIMARY KEY,
  kind        TEXT NOT NULL,
  user_id     TEXT,
  challenge   TEXT NOT NULL,
  data        TEXT NOT NULL DEFAULT '{}',
  expires_at  INTEGER NOT NULL
)`,
      `CREATE TABLE IF NOT EXISTS auth_sessions (
  id_hash         TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES auth_users(id),
  method          TEXT NOT NULL,
  created_at      INTEGER NOT NULL,
  last_seen_at    INTEGER NOT NULL,
  expires_at      INTEGER NOT NULL,
  unlocked_until  INTEGER NOT NULL,
  ip              TEXT NOT NULL DEFAULT '',
  user_agent      TEXT NOT NULL DEFAULT '',
  revoked_at      INTEGER,
  revoked_reason  TEXT
)`,
      `CREATE INDEX IF NOT EXISTS auth_sessions_user ON auth_sessions(user_id)`,
      `CREATE TABLE IF NOT EXISTS auth_backup_codes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     TEXT NOT NULL REFERENCES auth_users(id),
  code_hash   TEXT NOT NULL,
  batch       INTEGER NOT NULL,
  created_at  INTEGER NOT NULL,
  used_at     INTEGER
)`,
      `CREATE INDEX IF NOT EXISTS auth_backup_codes_user ON auth_backup_codes(user_id)`,
      `CREATE UNIQUE INDEX IF NOT EXISTS auth_backup_codes_hash ON auth_backup_codes(user_id, code_hash)`,
      `CREATE TABLE IF NOT EXISTS auth_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     TEXT,
  kind        TEXT NOT NULL,
  detail      TEXT NOT NULL DEFAULT '',
  ip          TEXT NOT NULL DEFAULT '',
  user_agent  TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL
)`,
      `CREATE INDEX IF NOT EXISTS auth_events_user ON auth_events(user_id, id)`,
      `CREATE INDEX IF NOT EXISTS auth_events_ip ON auth_events(ip, created_at)`,
    ],
  },
  {
    // party-post (api/party-post/README.md). Times are the party's local wall-clock text plus an IANA zone; created_at and
    // updated_at are epoch milliseconds. Every host statement carries user_id; every guest statement carries event_id.
    id: "0002_party_post",
    statements: [
      `CREATE TABLE IF NOT EXISTS app_party_post_events (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL REFERENCES auth_users(id),
  title          TEXT NOT NULL,
  starts_local   TEXT NOT NULL,
  ends_local     TEXT,
  tz             TEXT NOT NULL,
  place          TEXT NOT NULL DEFAULT '',
  description    TEXT NOT NULL DEFAULT '',
  host_message   TEXT NOT NULL DEFAULT '',
  rsvp_deadline  TEXT,
  max_party      INTEGER NOT NULL DEFAULT 4,
  token          TEXT NOT NULL,
  closed         INTEGER NOT NULL DEFAULT 0,
  extra_opens    INTEGER NOT NULL DEFAULT 0,
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL
)`,
      `CREATE INDEX IF NOT EXISTS app_party_post_events_user ON app_party_post_events(user_id, created_at)`,
      `CREATE UNIQUE INDEX IF NOT EXISTS app_party_post_events_token ON app_party_post_events(token)`,
      `CREATE TABLE IF NOT EXISTS app_party_post_guests (
  id           TEXT PRIMARY KEY,
  event_id     TEXT NOT NULL REFERENCES app_party_post_events(id),
  name         TEXT NOT NULL,
  response     TEXT NOT NULL,
  party_size   INTEGER NOT NULL,
  secret_hash  TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
)`,
      `CREATE INDEX IF NOT EXISTS app_party_post_guests_event ON app_party_post_guests(event_id, created_at)`,
      `CREATE TABLE IF NOT EXISTS app_party_post_comments (
  id          TEXT PRIMARY KEY,
  event_id    TEXT NOT NULL REFERENCES app_party_post_events(id),
  guest_id    TEXT NOT NULL REFERENCES app_party_post_guests(id),
  guest_name  TEXT NOT NULL,
  body        TEXT NOT NULL,
  created_at  INTEGER NOT NULL
)`,
      `CREATE INDEX IF NOT EXISTS app_party_post_comments_event ON app_party_post_comments(event_id, created_at)`,
      `CREATE TABLE IF NOT EXISTS app_party_post_opens (
  event_id   TEXT NOT NULL REFERENCES app_party_post_events(id),
  viewer_id  TEXT NOT NULL,
  first_at   INTEGER NOT NULL,
  last_at    INTEGER NOT NULL,
  opens      INTEGER NOT NULL,
  PRIMARY KEY (event_id, viewer_id)
)`,
    ],
  },
  {
    // Hosted Jigseer (api/jigseer/README.md). A puzzle id is a random UUID and the link is the permission to use it. Times are
    // epoch milliseconds. 0004 adds the owner. The indexes serve the transcript, leaderboard, story and live-update queries.
    id: "0003_jigseer",
    statements: [
      `CREATE TABLE IF NOT EXISTS app_jigseer_puzzles (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  total_pieces  INTEGER,
  notes         TEXT,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
)`,
      `CREATE TABLE IF NOT EXISTS app_jigseer_hits (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  puzzle_id         TEXT NOT NULL REFERENCES app_jigseer_puzzles(id) ON DELETE CASCADE,
  player_name       TEXT NOT NULL,
  connection_count  INTEGER NOT NULL DEFAULT 1,
  ip_address        TEXT,
  user_agent        TEXT,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL
)`,
      `CREATE INDEX IF NOT EXISTS app_jigseer_hits_created ON app_jigseer_hits(puzzle_id, created_at)`,
      `CREATE INDEX IF NOT EXISTS app_jigseer_hits_updated ON app_jigseer_hits(puzzle_id, updated_at)`,
    ],
  },
  {
    // Hosted Jigseer: a puzzle has an owner, the signed-in account that created it (api/jigseer/README.md). Only the owner can
    // delete it; link holders write its hits and settings. Nullable because ALTER TABLE ADD COLUMN cannot add a NOT NULL
    // column without a default; the app always sets it, and 0003 never shipped a row.
    id: "0004_jigseer_owner",
    statements: [
      `ALTER TABLE app_jigseer_puzzles ADD COLUMN user_id TEXT REFERENCES auth_users(id)`,
      `CREATE INDEX IF NOT EXISTS app_jigseer_puzzles_user ON app_jigseer_puzzles(user_id, created_at)`,
    ],
  },
];

const ready = new WeakMap<object, Promise<void>>();

/** Applies pending migrations once per database binding per Worker instance. Safe to call on every request. */
export function ensureSchema(db: D1Database): Promise<void> {
  const existing = ready.get(db);
  if (existing) return existing;
  const p = applyMigrations(db).then(() => undefined, (err) => {
    ready.delete(db); // try again on the next request
    throw err;
  });
  ready.set(db, p);
  return p;
}

export async function applyMigrations(db: D1Database, migrations: Migration[] = MIGRATIONS): Promise<string[]> {
  await db.prepare("CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)").run();
  const done = new Set((await db.prepare("SELECT id FROM schema_migrations").all<{ id: string }>()).results.map((r) => r.id));
  const applied: string[] = [];
  for (const m of migrations) {
    if (done.has(m.id)) continue;
    try {
      await db.batch([
        ...m.statements.map((s) => db.prepare(s)),
        db.prepare("INSERT OR IGNORE INTO schema_migrations (id, applied_at) VALUES (?, ?)").bind(m.id, Date.now()),
      ]);
      applied.push(m.id);
    } catch (err) {
      // The batch is atomic, so if another instance applied this migration first it is recorded now: not an error.
      const row = await db.prepare("SELECT id FROM schema_migrations WHERE id = ?").bind(m.id).first();
      if (!row) throw err;
    }
  }
  return applied;
}
