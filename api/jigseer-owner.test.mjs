import assert from "node:assert/strict";
import test from "node:test";
import { createD1 } from "./auth-lib/testing.mjs";
import { collectUserData, deleteUserData, USER_DATA } from "./auth-lib/user-data.ts";
import { ensureSchema } from "./db/schema.ts";
import "./jigseer.ts"; // registers the app's export and delete
import * as jdb from "./jigseer/db.ts";
import { newPuzzleId } from "./jigseer/id.ts";

const T = Date.UTC(2026, 11, 19, 12);

async function world() {
  const D1 = createD1();
  await ensureSchema(D1);
  D1.raw.exec("PRAGMA foreign_keys = ON");
  for (const [id, name] of [["u-tom", "tom"], ["u-sam", "sam"]]) {
    D1.raw.prepare("INSERT INTO auth_users (id, username, created_at) VALUES (?, ?, ?)").run(id, name, T);
  }
  const hit = (puzzleId, player, n = 1) =>
    D1.raw
      .prepare(
        "INSERT INTO app_jigseer_hits (puzzle_id, player_name, connection_count, ip_address, user_agent, created_at, updated_at) VALUES (?, ?, ?, '203.0.113.9', 'UA/1', ?, ?)",
      )
      .run(puzzleId, player, n, T, T);
  const count = (table, where = "1=1") => D1.raw.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get().n;
  return { D1, hit, count };
}

test("a puzzle is created owned by the account, with a trimmed, limited name", async () => {
  const { D1 } = await world();
  const p = await jdb.createPuzzle(D1, "u-tom", newPuzzleId(), `  ${"x".repeat(300)}  `, 500, T);
  assert.equal(p.user_id, "u-tom");
  assert.equal(p.name.length, jdb.MAX_NAME);
  assert.equal((await jdb.findPuzzle(D1, p.id)).total_pieces, 500);
});

test("an account can own at most MAX_PUZZLES_PER_USER puzzles; another account is not affected", async () => {
  const { D1 } = await world();
  for (let i = 0; i < jdb.MAX_PUZZLES_PER_USER; i++) assert.ok(await jdb.createPuzzle(D1, "u-tom", newPuzzleId(), `p${i}`, null, T + i));
  assert.equal(await jdb.createPuzzle(D1, "u-tom", newPuzzleId(), "one too many", null, T), null);
  assert.ok(await jdb.createPuzzle(D1, "u-sam", newPuzzleId(), "sam's", null, T));
});

test("anyone can look a puzzle up by id; only its owner is the owner; listing is per account", async () => {
  const { D1 } = await world();
  const mine = await jdb.createPuzzle(D1, "u-tom", newPuzzleId(), "Alps", null, T);
  const theirs = await jdb.createPuzzle(D1, "u-sam", newPuzzleId(), "Coast", null, T + 1);
  assert.equal((await jdb.findPuzzle(D1, theirs.id)).name, "Coast");
  assert.equal(await jdb.isOwner(D1, "u-tom", mine.id), true);
  assert.equal(await jdb.isOwner(D1, "u-tom", theirs.id), false);
  assert.deepEqual((await jdb.listOwned(D1, "u-tom")).map((p) => p.id), [mine.id]);
  assert.equal(await jdb.findPuzzle(D1, "no-such-id"), null);
});

test("only the owner can delete a puzzle; a link holder or another account cannot", async () => {
  const { D1, hit, count } = await world();
  const p = await jdb.createPuzzle(D1, "u-tom", newPuzzleId(), "Alps", null, T);
  hit(p.id, "Ann");
  assert.equal(await jdb.deleteOwned(D1, "u-sam", p.id), false);
  assert.equal(await jdb.deleteOwned(D1, "u-tom", "no-such-id"), false);
  assert.equal(count("app_jigseer_puzzles"), 1);
  assert.equal(count("app_jigseer_hits"), 1);
  assert.equal(await jdb.deleteOwned(D1, "u-tom", p.id), true);
  assert.equal(count("app_jigseer_puzzles"), 0);
  assert.equal(count("app_jigseer_hits"), 0);
});

test("export holds only the caller's puzzles, with players but no addresses or user agents", async () => {
  const { D1, hit } = await world();
  const mine = await jdb.createPuzzle(D1, "u-tom", newPuzzleId(), "Alps", 1000, T);
  const theirs = await jdb.createPuzzle(D1, "u-sam", newPuzzleId(), "Coast", null, T);
  hit(mine.id, "Ann", 3);
  hit(theirs.id, "Bob");
  const out = await jdb.exportForUser(D1, "u-tom");
  assert.equal(out.schema, 1);
  assert.deepEqual(out.puzzles.map((p) => p.id), [mine.id]);
  assert.deepEqual(out.puzzles[0].hits.map((h) => [h.player, h.connections]), [["Ann", 3]]);
  const text = JSON.stringify(out);
  assert.doesNotMatch(text, /203\.0\.113\.9|UA\/1|Bob|Coast/);
});

test("deleting an account's data removes its puzzles and hits and nobody else's", async () => {
  const { D1, hit, count } = await world();
  const mine = await jdb.createPuzzle(D1, "u-tom", newPuzzleId(), "Alps", null, T);
  const theirs = await jdb.createPuzzle(D1, "u-sam", newPuzzleId(), "Coast", null, T);
  hit(mine.id, "Ann");
  hit(theirs.id, "Bob");
  await jdb.deleteAllForUser(D1, "u-tom");
  assert.equal(count("app_jigseer_puzzles"), 1);
  assert.equal(count("app_jigseer_hits"), 1);
  assert.equal((await jdb.findPuzzle(D1, theirs.id)).name, "Coast");
  await jdb.deleteAllForUser(D1, "u-tom"); // safe to run again
});

test("the app registers with the account's export and delete", async () => {
  assert.ok(USER_DATA.some((o) => o.name === "jigseer"));
  const { D1 } = await world();
  const p = await jdb.createPuzzle(D1, "u-tom", newPuzzleId(), "Alps", null, T);
  const apps = await collectUserData({ DB: D1 }, "u-tom");
  assert.deepEqual(apps.jigseer.puzzles.map((x) => x.id), [p.id]);
  await deleteUserData({ DB: D1 }, "u-tom");
  assert.equal(await jdb.countOwned(D1, "u-tom"), 0);
});

test("the owner column migration keeps the user-id index", async () => {
  const { D1 } = await world();
  const plan = D1.raw
    .prepare("EXPLAIN QUERY PLAN SELECT * FROM app_jigseer_puzzles WHERE user_id = 'u' ORDER BY created_at DESC")
    .all()
    .map((r) => r.detail)
    .join(" | ");
  assert.match(plan, /USING INDEX app_jigseer_puzzles_user/, plan);
});
