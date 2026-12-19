import assert from "node:assert/strict";
import test from "node:test";
import { createD1 } from "./auth-lib/testing.mjs";
import { applyMigrations, ensureSchema, MIGRATIONS } from "./db/schema.ts";

const tables = (db) => db.raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map((r) => r.name);

test("ensureSchema creates the tables and records the migration", async () => {
  const db = createD1();
  await ensureSchema(db);
  assert.deepEqual(
    tables(db).filter((n) => !n.startsWith("sqlite_")),
    [
      "app_jigseer_hits", "app_jigseer_puzzles",
      "app_party_post_comments", "app_party_post_events", "app_party_post_guests", "app_party_post_opens",
      "auth_backup_codes", "auth_challenges", "auth_events", "auth_passkeys", "auth_sessions", "auth_users", "schema_migrations",
    ],
  );
  const rows = db.raw.prepare("SELECT id FROM schema_migrations").all();
  assert.deepEqual(rows.map((r) => r.id), MIGRATIONS.map((m) => m.id));
});

test("applying again does nothing, and keeps data", async () => {
  const db = createD1();
  assert.deepEqual(await applyMigrations(db), MIGRATIONS.map((m) => m.id));
  db.raw.exec("INSERT INTO auth_users VALUES ('u', 'tom', 1)");
  assert.deepEqual(await applyMigrations(db), []);
  assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM auth_users").get().n, 1);
});

test("ensureSchema runs once per database, and retries after a failure", async () => {
  const db = createD1();
  let calls = 0;
  const counting = { ...db, prepare: (sql) => { calls++; return db.prepare(sql); } };
  await Promise.all([ensureSchema(counting), ensureSchema(counting)]);
  const after = calls;
  await ensureSchema(counting);
  assert.equal(calls, after, "memoised");

  const flaky = { ...db, prepare: () => { throw new Error("boom"); } };
  await assert.rejects(ensureSchema(flaky), /boom/);
  await assert.rejects(ensureSchema(flaky), /boom/, "a failed attempt is not cached");
});

test("two instances racing to migrate the same database both succeed", async () => {
  const db = createD1();
  await Promise.all([applyMigrations(db), applyMigrations(db), applyMigrations(db)]);
  assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM schema_migrations").get().n, MIGRATIONS.length);
});

test("migrations are well formed: ordered, unique and idempotent", () => {
  const ids = MIGRATIONS.map((m) => m.id);
  assert.deepEqual(ids, [...ids].sort());
  assert.equal(new Set(ids).size, ids.length);
  for (const m of MIGRATIONS) {
    assert.match(m.id, /^\d{4}_[a-z0-9_]+$/);
    for (const s of m.statements) {
      assert.match(s, /^(CREATE (UNIQUE )?(TABLE|INDEX) IF NOT EXISTS|INSERT OR IGNORE|ALTER TABLE)/, `not idempotent: ${s.slice(0, 60)}`);
    }
  }
});

test("a migration that fails because another instance already applied it is not an error", async () => {
  const db = createD1();
  await applyMigrations(db);
  // An ALTER that cannot be repeated, recorded as already applied by the "winner".
  const migrations = [{ id: "0002_extra", statements: ["ALTER TABLE auth_users ADD COLUMN note TEXT"] }];
  assert.deepEqual(await applyMigrations(db, migrations), ["0002_extra"]);
  db.raw.exec("DELETE FROM schema_migrations WHERE id = '0002_extra'");
  // Column already exists but the migration is unrecorded: a real failure, not a race.
  await assert.rejects(applyMigrations(db, migrations));
  // Same failure, but now a concurrent winner has recorded it.
  const racing = { ...db, batch: async (s) => { db.raw.exec("INSERT INTO schema_migrations VALUES ('0002_extra', 1)"); return db.batch(s); } };
  assert.deepEqual(await applyMigrations(racing, migrations), []);
});
