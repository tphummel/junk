// Tests for the Roll & Write rules, computer players and backup logic in web/lost-cities/, plus the page's service worker file list.
// Run with `npm test`.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import {
  SHEET, accelKind, accelerate, availableDice, choose, computersAct, endTurn, expeditionScore, exhausted, gameOver, isValidState,
  kindsFor, newGame, playerScore, rollDice, sheetScore, skipAccel, turnComplete, winners,
} from "../web/lost-cities/engine.js";
import { backupDue, backupFileName, buildBackup, makeRecord, mergeGames, normalizeGame, parseBackup, WEEK_MS } from "../web/lost-cities/store.js";

const names = ["You", "Ava", "Ben", "Cy"];

/** A game in the "active" phase with chosen dice. */
function rolled(n, c) {
  const s = newGame(1, names);
  rollDice(s);
  s.dice = { n, c };
  return s;
}
/** Everyone refuses, to move to the next turn. */
function passTurn(s) {
  rollDice(s);
  for (const p of [s.active, ...names.map((_, i) => i).filter((i) => i !== s.active)]) choose(s, p, "refuse");
  endTurn(s);
}

test("a roll is three d10 (0-9) and three colour dice (six expeditions), repeatable from the seed", () => {
  for (let seed = 1; seed < 200; seed++) {
    const s = rollDice(newGame(seed, names));
    assert.equal(s.dice.n.length, 3);
    assert.equal(s.dice.c.length, 3);
    assert.ok(s.dice.n.every((v) => Number.isInteger(v) && v >= 0 && v <= 9));
    assert.ok(s.dice.c.every((v) => Number.isInteger(v) && v >= 0 && v <= 5));
    assert.deepEqual(rollDice(newGame(seed, names)).dice, s.dice);
  }
});

test("the active player takes one of each; others choose from the four in the middle; several may pick the same", () => {
  const s = rolled([7, 2, 5], [0, 3, 3]);
  assert.deepEqual(availableDice(s, 0), { n: [0, 1, 2], c: [0, 1, 2] });
  choose(s, 0, { n: 0, c: 1, kind: "write" });
  assert.deepEqual(availableDice(s, 1), { n: [1, 2], c: [0, 2] });
  assert.throws(() => choose(s, 1, { n: 0, c: 0, kind: "write" }), /taken/);
  assert.throws(() => choose(s, 1, { n: 1, c: 1, kind: "write" }), /taken/);
  choose(s, 1, { n: 1, c: 0, kind: "write" });
  choose(s, 2, { n: 1, c: 0, kind: "write" });
  choose(s, 3, "refuse");
  assert.equal(turnComplete(s), true);
  assert.deepEqual(s.sheets[0].cols[3], [7]);
  assert.deepEqual(s.sheets[1].cols[0], [2]);
  assert.deepEqual(s.sheets[2].cols[0], [2]);
  assert.equal(s.sheets[3].dice, 1);
  endTurn(s);
  assert.equal(s.active, 1);
  assert.equal(s.phase, "roll");
});

test("if the active player refuses, all six dice stay in the middle", () => {
  const s = rolled([7, 2, 5], [0, 3, 3]);
  choose(s, 0, "refuse");
  assert.deepEqual(availableDice(s, 1), { n: [0, 1, 2], c: [0, 1, 2] });
  assert.equal(s.sheets[0].dice, 1);
});

test("expeditions: smallest number is 1, numbers never decrease, 0 reads as 10", () => {
  const s = newGame(1, names);
  const sh = s.sheets[0];
  assert.deepEqual(kindsFor(sh, 1, 0), ["write"]);
  sh.cols[0] = [4];
  assert.deepEqual(kindsFor(sh, 3, 0), []);
  assert.deepEqual(kindsFor(sh, 4, 0), ["write"]); // equal is allowed
  assert.deepEqual(kindsFor(sh, 0, 0), ["write"]); // a 0 is a 10 once started
  assert.deepEqual(kindsFor(newGame(1, names).sheets[0], 0, 0), ["double", "write"]);
});

test("double circle: only a 0, only before starting; starting without it marks a line; X doubles the score", () => {
  const s = newGame(1, names);
  const sh = s.sheets[0];
  sh.circle[1] = "x";
  sh.cols[1] = [1, 2, 3, 4, 5]; // 20 points in the default table
  assert.equal(expeditionScore(sh, 1), SHEET.expedition[5] * 2);
  sh.circle[2] = "x"; // X with nothing written: -50 doubled
  assert.equal(expeditionScore(sh, 2), -100);
  const t = rolled([3, 0, 0], [0, 0, 0]);
  choose(t, 0, { n: 0, c: 0, kind: "write" });
  assert.equal(t.sheets[0].circle[0], "line");
  assert.deepEqual(kindsFor(t.sheets[0], 0, 0), ["write"]);
});

test("arrow boxes grant an acceleration that repeats the top number (1 for a new expedition); artefact boxes shade artefacts", () => {
  const s = newGame(1, names);
  const sh = s.sheets[0];
  const green = 3; // arrow in the second box
  sh.cols[green] = [5];
  s.phase = "active";
  s.dice = { n: [5, 5, 5], c: [green, green, green] };
  choose(s, 0, { n: 0, c: 0, kind: "write" });
  assert.deepEqual(sh.cols[green], [5, 5]);
  assert.equal(s.accel[0], 1);
  accelerate(s, 0, green);
  assert.deepEqual(sh.cols[green], [5, 5, 5]); // the third box has no arrow: no chain
  assert.equal(s.accel[0], 0);
  s.accel[0] = 1;
  accelerate(s, 0, 0);
  assert.deepEqual(sh.cols[0], [1]);
  assert.equal(sh.circle[0], "line");
  s.accel[0] = 1;
  skipAccel(s, 0);
  assert.equal(s.accel[0], 0);
  assert.throws(() => accelerate(s, 0, green), /no acceleration/);
  // red has artefacts in its third box
  sh.cols[0] = [1, 1];
  s.phase = "active";
  s.done[0] = false;
  s.dice = { n: [2, 2, 2], c: [0, 0, 0] };
  choose(s, 0, { n: 0, c: 0, kind: "write" });
  assert.equal(sh.artefacts, 1);
});

test("an acceleration onto another arrow box chains", () => {
  const s = newGame(1, names);
  const sh = s.sheets[0];
  sh.cols[3] = [2, 2, 2]; // green: next box (4th) is an artefact, then arrow in the 5th
  sh.cols[4] = [3]; // blue: next box (2nd) is an arrow
  s.accel[0] = 1;
  accelerate(s, 0, 4);
  assert.deepEqual(sh.cols[4], [3, 3]);
  assert.equal(s.accel[0], 1);
});

test("a full expedition can claim its artefact once", () => {
  const s = newGame(1, names);
  const sh = s.sheets[0];
  sh.cols[0] = [1, 1, 1, 1, 1, 1, 1, 1, 4];
  assert.deepEqual(kindsFor(sh, 4, 0), ["top"]);
  assert.deepEqual(kindsFor(sh, 3, 0), []);
  s.phase = "active";
  s.dice = { n: [4, 4, 4], c: [0, 0, 0] };
  choose(s, 0, { n: 0, c: 0, kind: "top" });
  assert.equal(sh.artefacts, 1);
  assert.deepEqual(kindsFor(sh, 4, 0), []);
  assert.equal(accelKind(s, 0, 0), null);
});

test("bridges: the first to pass gets 20, everyone passing the same turn gets it, later players get nothing", () => {
  const s = newGame(1, names);
  s.sheets[0].cols[4] = [1, 1, 1, 1, 1, 1];
  s.sheets[1].cols[4] = [1, 1, 1, 1, 1, 1];
  s.sheets[2].cols[4] = [1, 1, 1, 1, 1, 1];
  s.phase = "active";
  s.dice = { n: [2, 2, 2], c: [4, 4, 4] };
  choose(s, 0, { n: 0, c: 0, kind: "write" });
  choose(s, 1, { n: 1, c: 1, kind: "write" });
  choose(s, 3, "refuse");
  assert.equal(s.sheets[0].bonus, 1);
  assert.equal(s.sheets[1].bonus, 1);
  s.turn++; // a later turn
  choose(s, 2, { n: 2, c: 2, kind: "write" });
  assert.equal(s.sheets[2].bonus, 0);
});

test("refusing shades dice symbols; nine make a player exhausted and score 0 there, but keep the bridge bonus", () => {
  const s = newGame(1, names);
  for (let i = 0; i < 9; i++) passTurn(s);
  assert.ok(s.sheets.every((sh) => sh.dice === 9));
  assert.ok(names.every((_, p) => exhausted(s, p)));
  assert.equal(s.over, true);
  assert.equal(sheetScore(s.sheets[0]), 20 * 1 /* bridge */);
  assert.equal(gameOver(s), true);
});

test("scoring tables: three or fewer boxes are negative; an expedition with no entries scores 0", () => {
  assert.ok([1, 2, 3].every((n) => SHEET.expedition[n] < 0));
  assert.ok([4, 5, 6, 7, 8, 9].every((n) => SHEET.expedition[n] > 0));
  assert.equal(SHEET.expedition[0], 0);
  assert.equal(SHEET.dice[9], 0);
  assert.equal(SHEET.artefacts[9], 100);
  assert.equal(SHEET.dice[8], 70);
});

test("computers finish valid games", () => {
  for (let seed = 1; seed <= 20; seed++) {
    const s = newGame(seed, names);
    while (!s.over) {
      rollDice(s);
      computersAct(s, []);
      assert.equal(turnComplete(s), true);
      endTurn(s);
    }
    assert.ok(isValidState(s));
    const w = winners(s);
    assert.ok(w.every((p) => playerScore(s, p) === playerScore(s, w[0])));
  }
});

test("a JSON snapshot of the game (used by undo) restores to an identical, valid state", () => {
  const s = rolled([3, 4, 7], [0, 1, 2]);
  const snap = JSON.stringify(s);
  choose(s, 0, { n: 0, c: 0, kind: "write" });
  computersAct(s, [0]);
  const back = JSON.parse(snap);
  assert.ok(isValidState(back));
  assert.deepEqual(back.sheets[0].cols[0], []);
  assert.equal(back.done[0], false);
  assert.deepEqual(back.dice, { n: [3, 4, 7], c: [0, 1, 2] });
  // the dice are repeatable, so replaying from the snapshot offers the same choice
  assert.deepEqual(availableDice(back, 0), { n: [0, 1, 2], c: [0, 1, 2] });
});

test("backup round trip, merge is idempotent, bad files change nothing", () => {
  const s = newGame(4, names, 1000);
  while (!s.over) {
    rollDice(s);
    computersAct(s, []);
    endTurn(s);
  }
  const device = { id: "0b9d7a54-1c1e-4f0c-8f1e-2b6f2a8c9d10", label: "Kitchen iPad" };
  const rec = makeRecord(s, 5000, -420, device.id);
  assert.equal(rec.deviceId, device.id);
  const file = buildBackup([rec], { name: "You" }, 6000, device);
  assert.deepEqual(file.device, { id: device.id, label: "Kitchen iPad" });
  assert.deepEqual(Object.keys(file).slice(0, 5), ["app", "schema", "exportedAt", "device", "settings"]);
  const parsed = parseBackup(JSON.stringify(file));
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.games, [rec]);
  assert.equal(mergeGames(mergeGames([], parsed.games), parsed.games).length, 1);
  assert.equal(parseBackup("nope").ok, false);
  assert.equal(parseBackup(JSON.stringify({ app: "other", schema: 1, games: [] })).ok, false);
  assert.equal(parseBackup(JSON.stringify({ app: "lost-cities", schema: 99, games: [] })).ok, false);
  assert.equal(normalizeGame({ id: "x" }), null);
});

test("device: file name and records carry it, older files without it still import", () => {
  const device = { id: "0b9d7a54-1c1e-4f0c-8f1e-2b6f2a8c9d10", label: "" };
  assert.equal(backupFileName(Date.parse("2026-12-17T10:00:00Z"), device), "lost-cities-backup-2026-12-17-0b9d7a.json");
  assert.equal(backupFileName(Date.parse("2026-12-17T10:00:00Z"), { ...device, label: "Kitchen iPad" }), "lost-cities-backup-2026-12-17-kitchen-ipad.json");
  assert.deepEqual(buildBackup([], {}, 0, device).device, { id: device.id }, "no label, no label key");
  const s = newGame(4, names, 1000);
  const rec = makeRecord(s, 5000, 0, device.id);
  // a file written before devices were tracked: no device member, no deviceId on the game
  const { deviceId, ...old } = rec;
  const legacy = parseBackup(JSON.stringify({ app: "lost-cities", schema: 1, exportedAt: "2026-12-01T00:00:00.000Z", settings: {}, games: [old] }));
  assert.ok(legacy.ok);
  assert.equal(legacy.games[0].deviceId, undefined);
  assert.equal("deviceId" in legacy.games[0], false);
  // a malformed device id is dropped, a good one kept (and normalized to lower case)
  assert.equal(normalizeGame({ ...rec, deviceId: "not-a-uuid" }).deviceId, undefined);
  assert.equal(normalizeGame({ ...rec, deviceId: device.id.toUpperCase() }).deviceId, device.id);
  // the same game from two devices has one id, so merging keeps one copy and the copy already here
  const there = { ...rec, deviceId: "11111111-2222-4333-8444-555555555555" };
  assert.deepEqual(mergeGames([rec], [there]), [rec]);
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
