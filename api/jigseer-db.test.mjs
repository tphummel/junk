import assert from "node:assert/strict";
import test from "node:test";
import { ensureSchema } from "./db/schema.ts";
import { createD1 } from "./auth-lib/testing.mjs";

const now = Date.UTC(2026, 10, 14, 10);

async function ready() {
  const db = createD1();
  await ensureSchema(db);
  db.raw.exec("PRAGMA foreign_keys = ON"); // D1 enforces foreign keys by default
  return db.raw;
}

test("the jigseer migration creates the tables and the hot-path indexes", async () => {
  const sqlite = await ready();
  const names = (type) => sqlite.prepare("SELECT name FROM sqlite_master WHERE type = ?").all(type).map((r) => r.name);
  assert.ok(names("table").includes("app_jigseer_puzzles"));
  assert.ok(names("table").includes("app_jigseer_hits"));
  assert.ok(names("index").includes("app_jigseer_hits_created"));
  assert.ok(names("index").includes("app_jigseer_hits_updated"));
});

test("hot-path hit queries use an index, not a scan", async () => {
  const sqlite = await ready();
  for (const sql of [
    "SELECT * FROM app_jigseer_hits WHERE puzzle_id = 'A' ORDER BY created_at DESC, id DESC",
    "SELECT MAX(updated_at) FROM app_jigseer_hits WHERE puzzle_id = 'A'",
  ]) {
    const plan = sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all().map((r) => r.detail).join(" | ");
    assert.match(plan, /USING (COVERING )?INDEX app_jigseer_hits_/, plan);
  }
});

test("deleting a puzzle deletes its hits", async () => {
  const sqlite = await ready();
  sqlite.prepare("INSERT INTO app_jigseer_puzzles (id, name, created_at, updated_at) VALUES ('A', 'Alps', ?, ?)").run(now, now);
  sqlite.prepare("INSERT INTO app_jigseer_hits (puzzle_id, player_name, created_at, updated_at) VALUES ('A', 'Sam', ?, ?)").run(now, now);
  sqlite.prepare("DELETE FROM app_jigseer_puzzles WHERE id = 'A'").run();
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM app_jigseer_hits").get().n, 0);
});

test("a hit needs an existing puzzle", async () => {
  const sqlite = await ready();
  assert.throws(() =>
    sqlite.prepare("INSERT INTO app_jigseer_hits (puzzle_id, player_name, created_at, updated_at) VALUES ('NOPE', 'Sam', ?, ?)").run(now, now),
  );
});

test("0004 upgrades a database that already has 0003 and a puzzle, leaving the old row without an owner", async () => {
  const { applyMigrations, MIGRATIONS } = await import("./db/schema.ts");
  const db = createD1();
  const before = MIGRATIONS.filter((m) => m.id <= "0003_jigseer");
  await applyMigrations(db, before);
  db.raw.prepare("INSERT INTO app_jigseer_puzzles (id, name, created_at, updated_at) VALUES ('old', 'Old', 1, 1)").run();
  assert.deepEqual(await applyMigrations(db), ["0004_jigseer_owner"]);
  assert.equal(db.raw.prepare("SELECT user_id FROM app_jigseer_puzzles WHERE id = 'old'").get().user_id, null);
});
