// Tests for the rules, AI and backup logic in web/lost-cities/, plus the page's service worker file list.
// Run with `npm test`.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import {
  canPlay, computerTurn, discardCard, drawDeck, drawDiscard, drawableDiscards, isValidState, newGame, playCard, playerScore,
  scoreExpedition, winners,
} from "../web/lost-cities/engine.js";
import { backupDue, buildBackup, makeRecord, mergeGames, normalizeGame, parseBackup, WEEK_MS } from "../web/lost-cities/store.js";

const names = ["You", "Ava", "Ben", "Cy"];
// card = color * 12 + k; k 0-2 handshakes, k 3..11 numbers 2..10
const num = (color, v) => color * 12 + v + 1;
const hs = (color, i = 0) => color * 12 + i;

test("deal: 60 unique cards, 8 per hand, 28 left", () => {
  const s = newGame(1, names);
  assert.equal(s.deck.length, 28);
  assert.ok(s.hands.every((h) => h.length === 8));
  assert.ok(isValidState(s));
});

test("expedition scoring", () => {
  assert.equal(scoreExpedition([]), 0);
  assert.equal(scoreExpedition([num(0, 2)]), -18);
  assert.equal(scoreExpedition([hs(0), num(0, 5), num(0, 10)]), -10);
  assert.equal(scoreExpedition([hs(0), hs(0, 1), num(0, 10), num(0, 9)]), (19 - 20) * 3);
  assert.equal(scoreExpedition([2, 3, 4, 5, 6, 7, 8, 9].map((v) => num(1, v))), 44 - 20 + 20);
});

test("ascending order and handshakes first", () => {
  const s = newGame(2, names);
  playCard(Object.assign(s, { hands: [[num(0, 5), num(0, 3), hs(0), num(0, 7)], ...s.hands.slice(1)] }), 0, num(0, 5));
  s.phase = "play";
  assert.equal(canPlay(s, 0, num(0, 3)), false);
  assert.equal(canPlay(s, 0, num(0, 5)), false);
  assert.equal(canPlay(s, 0, hs(0)), false);
  assert.equal(canPlay(s, 0, num(0, 7)), true);
});

test("turn flow: cannot draw back the pile just discarded to", () => {
  const s = newGame(3, names);
  const card = s.hands[0][0];
  discardCard(s, 0, card);
  assert.deepEqual(drawableDiscards(s, 0), []);
  assert.throws(() => drawDiscard(s, 0, Math.floor(card / 12)));
  drawDeck(s, 0);
  assert.equal(s.turn, 1);
  assert.equal(s.hands[0].length, 8);
});

test("game ends when the deck runs out; computers finish valid games", () => {
  for (let seed = 1; seed <= 25; seed++) {
    const s = newGame(seed, names);
    let n = 0;
    while (!s.over) {
      computerTurn(s, s.turn);
      assert.ok(++n <= 200);
    }
    assert.equal(s.deck.length, 0);
    assert.ok(isValidState(s));
    assert.ok(winners(s).includes(winners(s).find((p) => playerScore(s, p) === Math.max(...names.map((_, q) => playerScore(s, q))))));
  }
});

test("backup round trip, merge is idempotent, bad files change nothing", () => {
  const s = newGame(4, names, 1000);
  while (!s.over) computerTurn(s, s.turn);
  const rec = makeRecord(s, 5000, -420);
  const text = JSON.stringify(buildBackup([rec], { name: "You" }, 6000));
  const parsed = parseBackup(text);
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.games, [rec]);
  assert.equal(mergeGames(mergeGames([], parsed.games), parsed.games).length, 1);
  assert.equal(parseBackup("nope").ok, false);
  assert.equal(parseBackup(JSON.stringify({ app: "other", schema: 1, games: [] })).ok, false);
  assert.equal(parseBackup(JSON.stringify({ app: "lost-cities", schema: 99, games: [] })).ok, false);
  assert.equal(normalizeGame({ id: "x" }), null);
});

test("weekly reminder", () => {
  const now = Date.parse("2026-12-01T00:00:00Z");
  const base = { hasData: true, lastBackupAt: null, remindAfter: null, now };
  assert.equal(backupDue(base), true);
  assert.equal(backupDue({ ...base, hasData: false }), false);
  assert.equal(backupDue({ ...base, lastBackupAt: new Date(now - WEEK_MS + 1000).toISOString() }), false);
  assert.equal(backupDue({ ...base, lastBackupAt: new Date(now - WEEK_MS - 1000).toISOString() }), true);
  assert.equal(backupDue({ ...base, remindAfter: new Date(now + 1000).toISOString() }), false);
});

test("service worker precaches every file the page needs", () => {
  const sw = readFileSync("web/lost-cities/sw.js", "utf8");
  const files = [...sw.matchAll(/'\/lost-cities\/([^']*)'/g)].map((m) => m[1]);
  for (const f of files) assert.ok(f === "" || existsSync(`web/lost-cities/${f}`), f);
  for (const f of ["app.js", "engine.js", "store.js"]) assert.ok(files.includes(f), f);
});
