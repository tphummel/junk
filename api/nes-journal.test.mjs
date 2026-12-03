// Tests for the catalog walk, backup format and reminder logic in web/nes-journal/, plus the page's service worker file list.
// Run with `npm test`.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import GAMES from "../web/nes-journal/games.js";
import {
  APP, SCHEMA, WEEK_MS, ago, backupDue, backupFileName, buildBackup, makeEntry, mergeEntries, nextIndex, normalizeEntry, parseBackup, stats,
} from "../web/nes-journal/store.js";

const T0 = Date.UTC(2026, 11, 1, 12);
const log = (ix, at, known = true, notes = "") => makeEntry(GAMES[ix], known, notes, at, -300);

test("the catalog is a fixed list of unique titles with six columns", () => {
  assert.equal(GAMES.length, 713);
  assert.equal(new Set(GAMES.map((g) => g[0])).size, GAMES.length);
  assert.ok(GAMES.every((g) => g.length === 6 && g.every((c) => typeof c === "string")));
});

test("makeEntry records identity, time, offset and trimmed notes", () => {
  const e = makeEntry(GAMES[2], false, "  box art was red \n", T0, -300);
  assert.equal(e.id, GAMES[2][0]);
  assert.deepEqual([e.at, e.offset, e.known, e.notes, e.released], [T0, -300, false, "box art was red", GAMES[2][4]]);
});

test("nextIndex starts at the chosen position, then follows the last logged game and skips logged ones", () => {
  assert.equal(nextIndex(GAMES, [], 5), 5);
  assert.equal(nextIndex(GAMES, [log(5, T0)], 5), 6);
  assert.equal(nextIndex(GAMES, [log(5, T0), log(7, T0 + 1), log(8, T0 + 2)], 5), 9);
  assert.equal(nextIndex(GAMES, [log(6, T0 + 5), log(3, T0)], 0), 7, "the most recent entry decides, not the highest index");
  assert.equal(nextIndex(GAMES, [log(GAMES.length - 1, T0)], 0), 0, "wraps around");
  assert.equal(nextIndex(GAMES, [log(0, T0), log(1, T0 + 1)], 0), 2);
});

test("nextIndex clamps a bad start and returns null when everything is logged", () => {
  assert.equal(nextIndex(GAMES, [], 99999), GAMES.length - 1);
  assert.equal(nextIndex(GAMES, [], -4), 0);
  assert.equal(nextIndex(GAMES, GAMES.map((_, i) => log(i, T0 + i)), 0), null);
});

test("stats has no NaN before anything is logged and counts known, unknown and notes", () => {
  const z = stats([], GAMES.length);
  assert.deepEqual([z.progress, z.knownPct, z.unknownPct, z.noteChars], [0, 0, 0, 0]);
  const s = stats([log(0, T0, true, "abc"), log(1, T0 + 1, false), log(2, T0 + 2, false, "de")], 10);
  assert.deepEqual([s.logged, s.known, s.unknown, s.notes, s.noteChars, s.progress], [3, 1, 2, 2, 5, 30]);
  assert.equal(Math.round(s.knownPct), 33);
});

test("normalizeEntry drops malformed entries and fills defaults", () => {
  assert.equal(normalizeEntry(null), null);
  assert.equal(normalizeEntry({ id: "x", at: T0, title: "x", known: "true" }), null, "known must be a boolean");
  assert.equal(normalizeEntry({ id: "", at: T0, title: "x", known: true }), null);
  assert.equal(normalizeEntry({ id: "x", at: "now", title: "x", known: true }), null);
  assert.deepEqual(normalizeEntry({ id: "x", at: T0, title: "x", known: true }), { id: "x", at: T0, offset: 0, title: "x", developer: "", publisher: "", released: "", known: true, notes: "" });
});

test("backup round trip, and a bad or newer file changes nothing", () => {
  const entries = [log(1, T0), log(2, T0 + 1, false, "hi")];
  const file = buildBackup(entries, { start: 4 }, T0);
  assert.deepEqual([file.app, file.schema, file.exportedAt], [APP, SCHEMA, new Date(T0).toISOString()]);
  const ok = parseBackup(JSON.stringify(file));
  assert.ok(ok.ok);
  assert.deepEqual(ok.entries, entries);
  assert.deepEqual(ok.settings, { start: 4 });
  assert.equal(parseBackup("not json").ok, false);
  assert.equal(parseBackup(JSON.stringify({ ...file, app: "other" })).ok, false);
  assert.equal(parseBackup(JSON.stringify({ ...file, schema: SCHEMA + 1 })).ok, false);
  assert.equal(parseBackup(JSON.stringify({ ...file, schema: 0 })).ok, false);
  assert.equal(parseBackup(JSON.stringify({ ...file, entries: "x" })).ok, false);
  const mixed = parseBackup(JSON.stringify({ ...file, settings: { start: -1 }, entries: [...entries, { id: 1 }] }));
  assert.ok(mixed.ok);
  assert.deepEqual([mixed.entries.length, mixed.dropped, mixed.settings], [2, 1, {}]);
  assert.equal(backupFileName(T0), "nes-journal-backup-2026-12-01.json");
});

test("mergeEntries is keyed by id, keeps the existing copy, sorts by time and is safe to repeat", () => {
  const mine = [log(1, T0, true, "mine")];
  const theirs = [log(1, T0 + 9, false, "theirs"), log(0, T0 - 5)];
  const once = mergeEntries(mine, theirs);
  assert.deepEqual(once.map((e) => [e.id, e.notes]), [[GAMES[0][0], ""], [GAMES[1][0], "mine"]]);
  assert.deepEqual(mergeEntries(once, theirs), once);
});

test("backupDue and ago follow the weekly rule", () => {
  const base = { hasData: true, lastBackupAt: null, remindAfter: null, now: T0 };
  assert.equal(backupDue({ ...base, hasData: false }), false);
  assert.equal(backupDue(base), true, "never backed up");
  assert.equal(backupDue({ ...base, lastBackupAt: new Date(T0 - WEEK_MS).toISOString() }), false, "exactly 7 days is not yet due");
  assert.equal(backupDue({ ...base, lastBackupAt: new Date(T0 - WEEK_MS - 1).toISOString() }), true);
  assert.equal(backupDue({ ...base, remindAfter: new Date(T0 + 1000).toISOString() }), false, "snoozed");
  assert.equal(backupDue({ ...base, remindAfter: new Date(T0 - 1000).toISOString() }), true);
  assert.deepEqual([ago(null, T0), ago(new Date(T0).toISOString(), T0), ago(new Date(T0 - 86400000).toISOString(), T0), ago(new Date(T0 - 9 * 86400000).toISOString(), T0)], ["never", "today", "1 day ago", "9 days ago"]);
});

test("the service worker precaches every file the page loads", () => {
  const sw = readFileSync(new URL("../web/nes-journal/sw.js", import.meta.url), "utf8");
  const listed = [...sw.matchAll(/'\/nes-journal\/([^']*)'/g)].map((m) => m[1]).filter(Boolean);
  for (const f of ["app.js", "games.js", "store.js", "manifest.webmanifest", "icon.svg", "icon-192.png", "icon-512.png", "apple-touch-icon.png"]) {
    assert.ok(listed.includes(f), `${f} is precached`);
  }
  for (const f of listed) assert.ok(existsSync(new URL(`../web/nes-journal/${f}`, import.meta.url)), `${f} exists`);
});
