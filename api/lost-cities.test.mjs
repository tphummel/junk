// Tests for the dice rules, computer players and backup logic in web/lost-cities/, plus the page's service worker file list.
// Run with `npm test`.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import {
  ROUNDS, allPicked, canPlace, chooseActive, chooseOther, computersPick, isValidState, newGame, playerScore, remainingDice,
  resolveRound, rollDice, scoreExpedition, submitActive, submitOther, winners,
} from "../web/lost-cities/engine.js";
import { backupDue, buildBackup, makeRecord, mergeGames, normalizeGame, parseBackup, WEEK_MS } from "../web/lost-cities/store.js";

const names = ["You", "Ava", "Ben", "Cy"];

/** A game in the "active" phase with chosen dice. */
function rolled(n, e) {
  const s = newGame(1, names);
  rollDice(s);
  s.dice = { n, e };
  return s;
}

test("a roll is three d10 (0-9) and three d6 (six expeditions), and is repeatable from the seed", () => {
  for (let seed = 1; seed < 200; seed++) {
    const s = rollDice(newGame(seed, names));
    assert.equal(s.dice.n.length, 3);
    assert.equal(s.dice.e.length, 3);
    assert.ok(s.dice.n.every((v) => Number.isInteger(v) && v >= 0 && v <= 9));
    assert.ok(s.dice.e.every((v) => Number.isInteger(v) && v >= 0 && v <= 5));
    assert.deepEqual(rollDice(newGame(seed, names)).dice, s.dice);
  }
});

test("expedition scoring: unstarted 0, sum minus 10, bonus for eight numbers", () => {
  assert.equal(scoreExpedition([]), 0);
  assert.equal(scoreExpedition([0]), -10);
  assert.equal(scoreExpedition([3, 5, 9]), 7);
  assert.equal(scoreExpedition([0, 1, 2, 3, 4, 5, 6, 7]), 28 - 10 + 20);
});

test("numbers must rise within an expedition", () => {
  const s = newGame(1, names);
  s.sheets[0][2] = [4];
  assert.equal(canPlace(s, 0, 4, 2), false);
  assert.equal(canPlace(s, 0, 3, 2), false);
  assert.equal(canPlace(s, 0, 5, 2), true);
  assert.equal(canPlace(s, 0, 0, 1), true);
});

test("the active player takes one of each; the others choose from what is left, or scratch", () => {
  const s = rolled([7, 2, 5], [0, 3, 3]);
  submitActive(s, { n: 0, e: 1 });
  assert.deepEqual(remainingDice(s), { n: [1, 2], e: [0, 2] });
  assert.throws(() => submitOther(s, 1, { n: 0, e: 0 }), /taken/);
  assert.throws(() => submitOther(s, 1, { n: 1, e: 1 }), /taken/);
  submitOther(s, 1, { n: 1, e: 0 });
  submitOther(s, 2, { n: 1, e: 0 }); // several players may pick the same dice
  assert.equal(allPicked(s), false);
  submitOther(s, 3, "scratch");
  assert.equal(allPicked(s), true);
  const lines = resolveRound(s);
  assert.equal(lines.length, 4);
  assert.deepEqual(s.sheets[0][3], [7]);
  assert.deepEqual(s.sheets[1][0], [2]);
  assert.deepEqual(s.sheets[2][0], [2]);
  assert.equal(s.sheets[3].flat().length, 0);
  assert.equal(s.active, 1);
  assert.equal(s.round, 1);
  assert.equal(s.phase, "roll");
});

test("a placement that does not fit is refused, but scratching is always allowed", () => {
  const s = rolled([1, 2, 3], [0, 0, 1]);
  s.sheets[0][0] = [9];
  assert.throws(() => submitActive(s, { n: 0, e: 0 }), /cannot place/);
  submitActive(s, { n: 0, e: 0 }, true);
  assert.equal(s.picks[0], "scratch");
});

test("the game lasts 16 rounds, everyone rolls four times, and computers finish valid games", () => {
  assert.equal(ROUNDS, 16);
  for (let seed = 1; seed <= 25; seed++) {
    const s = newGame(seed, names);
    const rolls = [0, 0, 0, 0];
    while (!s.over) {
      rolls[s.active]++;
      rollDice(s);
      computersPick(s, []);
      assert.equal(allPicked(s), true);
      resolveRound(s);
    }
    assert.deepEqual(rolls, [4, 4, 4, 4]);
    assert.ok(isValidState(s));
    const w = winners(s);
    assert.ok(w.every((p) => playerScore(s, p) === playerScore(s, w[0])));
  }
});

test("a computer scratches rather than start an expedition it cannot profit from", () => {
  const s = rolled([0, 0, 0], [0, 1, 2]);
  s.round = ROUNDS - 1;
  assert.equal(chooseOther(s, 1), "scratch");
  assert.equal(chooseActive(s, 0).scratch, true);
});

test("backup round trip, merge is idempotent, bad files change nothing", () => {
  const s = newGame(4, names, 1000);
  while (!s.over) {
    rollDice(s);
    computersPick(s, []);
    resolveRound(s);
  }
  const rec = makeRecord(s, 5000, -420);
  const parsed = parseBackup(JSON.stringify(buildBackup([rec], { name: "You" }, 6000)));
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
