import assert from "node:assert/strict";
import test from "node:test";
import { solve } from "../web/genius-square/game.js";
import { PUZZLES, blockedFor, puzzleNumber } from "../web/genius-square/puzzles.js";

test("366 distinct puzzles, each with seven blocked squares and a solution", () => {
  assert.equal(PUZZLES.length, 366);
  assert.equal(new Set(PUZZLES).size, 366);
  for (let n = 1; n <= 366; n++) {
    const blocked = blockedFor(n);
    assert.equal(new Set(blocked).size, 7, `puzzle ${n}`);
    assert.ok(solve(blocked), `puzzle ${n} has no solution`);
  }
});

test("days map to the same puzzle in every year, with Feb 29 last", () => {
  assert.equal(puzzleNumber(1, 1), 1);
  assert.equal(puzzleNumber(2, 28), 59);
  assert.equal(puzzleNumber(3, 1), 60);
  assert.equal(puzzleNumber(12, 31), 365);
  assert.equal(puzzleNumber(2, 29), 366);
  const seen = new Set();
  for (let m = 1; m <= 12; m++) {
    const last = new Date(2024, m, 0).getDate();
    for (let d = 1; d <= last; d++) seen.add(puzzleNumber(m, d));
  }
  assert.equal(seen.size, 366);
});
