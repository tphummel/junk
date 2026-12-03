// Tests for the catalog walk, backup format and reminder logic in web/nes-journal/, plus the page's service worker file list.
// Run with `npm test`.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import GAMES from "../web/nes-journal/games.js";
import { APP, SCHEMA, WEEK_MS, ago, backupDue, backupFileName, buildBackup, makeEntry, mergeEntries, nextIndex, normalizeEntry, parseBackup, stats } from "../web/nes-journal/logic.js";

const T0 = Date.UTC(2026, 11, 1, 12);
const log = (ix, at, known = true, notes = "") => makeEntry(GAMES[ix][0], known, notes, at, -300);

test("the catalog is a fixed list of unique titles with six columns", () => {
  assert.equal(GAMES.length, 713);
  assert.equal(new Set(GAMES.map((g) => g[0])).size, GAMES.length);
  assert.ok(GAMES.every((g) => g.length === 6 && g.every((c) => typeof c === "string")));
});

test("makeEntry stores identity, answer, trimmed notes, time and offset", () => {
  assert.deepEqual(makeEntry("Tetris 2", false, "  red box \n", T0, -300), { id: "Tetris 2", known: false, notes: "red box", at: T0, offset: -300 });
});

test("nextIndex starts at `start`, then follows the most recent entry and skips logged games", () => {
  assert.equal(nextIndex([], 5), 5);
  assert.equal(nextIndex([log(5, T0)], 0), 6);
  assert.equal(nextIndex([log(5, T0), log(7, T0 + 1), log(8, T0 + 2)], 0), 9);
  assert.equal(nextIndex([log(6, T0 + 5), log(3, T0)], 0), 7, "the most recent entry decides, not the highest index");
  assert.equal(nextIndex([log(GAMES.length - 1, T0)], 0), 0, "wraps around");
  assert.equal(nextIndex([log(0, T0), log(1, T0 + 1)], 0), 2);
  assert.equal(nextIndex(GAMES.map((_, i) => log(i, T0 + i)), 0), null, "everything logged");
});

test("stats has no NaN before anything is logged and counts known, unknown and notes", () => {
  const z = stats([]);
  assert.deepEqual([z.progress, z.knownPct, z.unknownPct, z.noteChars], [0, 0, 0, 0]);
  const s = stats([log(0, T0, true, "abc"), log(1, T0 + 1, false), log(2, T0 + 2, false, "de")]);
  assert.deepEqual([s.logged, s.known, s.unknown, s.notes, s.noteChars], [3, 1, 2, 2, 5]);
  assert.equal(Math.round(s.knownPct), 33);
});

test("normalizeEntry drops malformed entries and titles outside the catalog", () => {
  const ok = { id: GAMES[0][0], known: true, at: T0 };
  assert.deepEqual(normalizeEntry(ok), { id: GAMES[0][0], known: true, notes: "", at: T0, offset: 0 });
  for (const bad of [null, { ...ok, id: "Not A Game" }, { ...ok, known: "true" }, { ...ok, at: "now" }]) assert.equal(normalizeEntry(bad), null);
});

test("backup round trip, and a bad or newer file changes nothing", () => {
  const entries = [log(1, T0), log(2, T0 + 1, false, "hi")];
  const file = buildBackup(entries, { start: 4 }, T0);
  assert.deepEqual([file.app, file.schema, file.exportedAt], [APP, SCHEMA, new Date(T0).toISOString()]);
  const ok = parseBackup(JSON.stringify(file));
  assert.ok(ok.ok);
  assert.deepEqual([ok.entries, ok.start, ok.dropped], [entries, 4, 0]);
  for (const bad of ["not json", { ...file, app: "other" }, { ...file, schema: SCHEMA + 1 }, { ...file, schema: 0 }, { ...file, entries: "x" }]) {
    assert.equal(parseBackup(typeof bad === "string" ? bad : JSON.stringify(bad)).ok, false);
  }
  const mixed = parseBackup(JSON.stringify({ ...file, settings: { start: -1 }, entries: [...entries, { id: 1 }, { ...entries[0], id: "Not A Game" }] }));
  assert.ok(mixed.ok);
  assert.deepEqual([mixed.entries.length, mixed.dropped, mixed.start], [2, 2, null]);
  assert.equal(backupFileName(T0), "nes-journal-backup-2026-12-01.json");
});

test("mergeEntries keeps the existing copy, sorts by time and is safe to repeat", () => {
  const theirs = [log(1, T0 + 9, false, "theirs"), log(0, T0 - 5)];
  const once = mergeEntries([log(1, T0, true, "mine")], theirs);
  assert.deepEqual(once.map((e) => [e.id, e.notes]), [[GAMES[0][0], ""], [GAMES[1][0], "mine"]]);
  assert.deepEqual(mergeEntries(once, theirs), once);
});

test("backupDue and ago follow the weekly rule", () => {
  const base = { hasData: true, lastBackupAt: null, remindAfter: null, now: T0 };
  const iso = (ms) => new Date(ms).toISOString();
  assert.equal(backupDue({ ...base, hasData: false }), false);
  assert.equal(backupDue(base), true, "never backed up");
  assert.equal(backupDue({ ...base, lastBackupAt: iso(T0 - WEEK_MS) }), false, "exactly 7 days is not yet due");
  assert.equal(backupDue({ ...base, lastBackupAt: iso(T0 - WEEK_MS - 1) }), true);
  assert.equal(backupDue({ ...base, remindAfter: iso(T0 + 1000) }), false, "snoozed");
  assert.equal(backupDue({ ...base, remindAfter: iso(T0 - 1000) }), true);
  assert.deepEqual([ago(null, T0), ago(iso(T0), T0), ago(iso(T0 - 86400000), T0), ago(iso(T0 - 9 * 86400000), T0)], ["never", "today", "1 day ago", "9 days ago"]);
});

test("the service worker precaches every file the page loads", () => {
  const sw = readFileSync(new URL("../web/nes-journal/sw.js", import.meta.url), "utf8");
  const listed = [...sw.matchAll(/'\/nes-journal\/([^']*)'/g)].map((m) => m[1]).filter(Boolean);
  for (const f of ["app.js", "games.js", "logic.js", "storage.js", "manifest.webmanifest", "icon.svg", "icon-192.png", "icon-512.png", "apple-touch-icon.png"]) {
    assert.ok(listed.includes(f), `${f} is precached`);
  }
  for (const f of listed) assert.ok(existsSync(new URL(`../web/nes-journal/${f}`, import.meta.url)), `${f} exists`);
});
