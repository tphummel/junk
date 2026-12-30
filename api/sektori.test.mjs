// Tests for web/sektori/logic.js: the six games from the paper tracker are entered as written and must read back the same.
// Run with `npm test`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { COUNTS, DEFAULTS, formatClock, formatDuration, formatNumber, formatRun, makeRun, newestFirst, normalizeRun, parseClock, parseCount, parseDate, parseDistance, parseDuration, parseWorldSeq, summary } from "../web/sektori/logic.js";

const OFFSET = -480; // the notebook's owner was on Pacific time
const DEVICE = "0b9d7a54-1c1e-4f0c-8f1e-2b6f2a8c9d10";

// Columns in sheet order: date, time of day, score, game time, world seq, glimmer, stack up, evo, kills, mini boss, bonus wave,
// art chain, travel distance, shield lost, tokens, strikes, pads, letters collected, rainbow modes, max chain, max strike combo.
const COLUMNS = ["date", "time", "score", "gameTime", "worldSeq", "glimmer", "stackUp", "evo", "kills", "miniBoss", "bonusWave", "artChain", "travel", "shieldLost", "tokens", "strikes", "pads", "letters", "rainbow", "maxChain", "maxStrikeCombo"];
const ROWS = [
  "2026-11-05|12:48p|1,215,300|10m 12s|2/5|1,465|9|3|2,177|1|5|0|2,085.1|4|57|72|17|11|1|750|5",
  "2026-11-06|4:31p|3,035,730|19m 3s|3/5|2,993|17|12|4,450|2|8|1|4,737.5|10|104|154|62|17|2|745|5",
  "2026-11-08|2:22p|4,213,680|23m 15s|4/4|3,848|19|14|6,274|3|12|1|6,175.4|9|138|197|72|21|3|999|5",
  "2026-11-09|1:39p|566,480|5m 32s|1/5|668|3|4|925|1|2|1|1,139.3|5|29|41|12|3|0|273|5",
  "2026-11-10|2:54p|484,330|4m 43s|1/5|658|5|1|984|0|2|0|156.6|2|28|36|9|5|0|348|5",
  "2026-12-09|4:10p|4,959,610|28m 11s|5/1|3,841|26|16|6,658|3|14|2|7,165.8|8|148|212|85|21|3|797|5",
].map((row) => Object.fromEntries(row.split("|").map((v, i) => [COLUMNS[i], v])));

const enter = (typed, n = 1) => makeRun(typed, { id: `r${n}`, now: 1_800_000_000_000, offset: OFFSET, deviceId: DEVICE });
const saved = ROWS.map((r, i) => {
  const out = enter(r, i + 1);
  assert.ok(out.ok, out.error);
  return out.run;
});

test("every sample game from the sheet is accepted and reads back exactly as written", () => {
  saved.forEach((run, i) => {
    const text = formatRun(run);
    for (const col of COLUMNS) assert.equal(text[col], ROWS[i][col], `row ${i + 1} ${col}`);
  });
});

test("mode, difficulty and ship default to Campaign, Experience and Redeemer; decks have no default", () => {
  assert.deepEqual(DEFAULTS, { mode: "Campaign", difficulty: "Experience", ship: "Redeemer" });
  for (const run of saved) assert.deepEqual([run.mode, run.difficulty, run.ship, run.decks], ["Campaign", "Experience", "Redeemer", []]);
  const first = saved[0];
  assert.deepEqual(
    [first.score, first.gameSeconds, first.sequence, first.level, first.glimmer, first.travel, first.letters, first.rainbow, first.maxChain, first.maxStrikeCombo],
    [1215300, 612, 2, 5, 1465, 2085.1, 11, 1, 750, 5],
  );
});

test("a game keeps its own mode, difficulty, ship and up to eight decks, trimmed with blanks dropped", () => {
  const typed = { ...ROWS[0], mode: " Daily  challenge ", difficulty: "Veteran", ship: "Vanguard", decks: ["Blaster", " ", "Shield  Wall", "", "d3", "d4", "d5", "d6", "d7", "d8", "d9"] };
  const out = enter(typed);
  assert.ok(out.ok);
  assert.deepEqual([out.run.mode, out.run.difficulty, out.run.ship], ["Daily challenge", "Veteran", "Vanguard"]);
  assert.deepEqual(out.run.decks, ["Blaster", "Shield Wall", "d3", "d4", "d5", "d6", "d7", "d8"]);
});

test("the date and time are stored as an instant plus the offset, and come back as the same local date and time", () => {
  assert.equal(saved[0].at, Date.UTC(2026, 10, 5, 20, 48));
  assert.equal(saved[0].offset, OFFSET);
  assert.equal(saved[5].at, Date.UTC(2026, 11, 10, 0, 10), "4:10p Pacific is the next day in UTC");
  assert.deepEqual(saved.map((r) => formatRun(r).date), ROWS.map((r) => r.date));
});

test("only the date, time and score are required; counts left blank are not stored", () => {
  const out = enter({ date: "2026-11-05", time: "12:48p", score: "100" });
  assert.ok(out.ok);
  assert.deepEqual(Object.keys(out.run).sort(), ["at", "decks", "deviceId", "difficulty", "id", "mode", "offset", "score", "ship", "updatedAt"]);
  assert.equal(formatRun(out.run).gameTime, "");
  for (const bad of [{ date: "" }, { date: "2026-02-30" }, { time: "25:00" }, { time: "" }, { score: "" }, { score: "1.5" }, { gameTime: "soon" }, { worldSeq: "0/5" }, { glimmer: "-3" }, { travel: "far" }, { rainbow: "x" }]) {
    const r = enter({ ...ROWS[0], ...bad });
    assert.equal(r.ok, false, JSON.stringify(bad));
    assert.match(r.error, /\w/);
  }
});

test("typing helpers accept the forms used on paper", () => {
  assert.equal(parseCount("1,215,300"), 1215300);
  assert.equal(parseCount("12a"), null);
  assert.equal(parseDistance("156.6"), 156.6);
  assert.equal(parseDistance("1,139.3"), 1139.3);
  assert.deepEqual([parseDuration("10m 12s"), parseDuration("10m12s"), parseDuration("10:12"), parseDuration("28m"), parseDuration("45s"), parseDuration("1m 75s"), parseDuration("")], [612, 612, 612, 1680, 45, null, null]);
  assert.equal(formatDuration(1691), "28m 11s");
  assert.deepEqual(parseWorldSeq("4/4"), { sequence: 4, level: 4 });
  assert.deepEqual(parseWorldSeq("5/1"), { sequence: 5, level: 1 }, "sequence 5, level 1");
  assert.deepEqual([parseClock("12:48p"), parseClock("12:05a"), parseClock("4:31 PM"), parseClock("16:31"), parseClock("13:00p")], [768, 5, 991, 991, null]);
  assert.deepEqual([formatClock(0), formatClock(768), formatClock(991)], ["12:00a", "12:48p", "4:31p"]);
  assert.equal(formatNumber(1234.5, 1), "1,234.5");
  assert.equal(parseDate("2026-13-01"), null);
});

test("games list newest first and the summary counts them", () => {
  assert.deepEqual(newestFirst(saved).map((r) => r.id), ["r6", "r5", "r4", "r3", "r2", "r1"]);
  const s = summary(saved);
  assert.deepEqual([s.games, s.best, s.average, s.playSeconds], [6, 4959610, 2412522, 612 + 1143 + 1395 + 332 + 283 + 1691]);
  assert.deepEqual(summary([]), { games: 0, best: 0, average: 0, playSeconds: 0 });
});

test("a record survives a backup file round trip, and bad records are dropped", () => {
  for (const run of saved) assert.deepEqual(normalizeRun(JSON.parse(JSON.stringify(run))), run);
  assert.equal(COUNTS.length, 15);
  assert.equal(normalizeRun({ ...saved[0], id: "" }), null);
  assert.equal(normalizeRun({ ...saved[0], score: "5" }), null);
  assert.equal(normalizeRun({ ...saved[0], at: "now" }), null);
  const messy = normalizeRun({ ...saved[0], deviceId: "nope", kills: -4, glimmer: 1.5, sequence: 0, level: 3, mode: "", decks: ["a", 3, "b"] });
  assert.equal(messy.deviceId, undefined);
  assert.deepEqual([messy.kills, messy.glimmer, messy.sequence, messy.mode, messy.decks], [undefined, undefined, undefined, "Campaign", ["a", "b"]]);
});
