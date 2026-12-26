// Tests for the square tetromino fidget rules (web/square-tetromino-fidget/squares.js).
import assert from "node:assert/strict";
import { test } from "node:test";
import { ORIENTATIONS, PIECE_TYPES, allSquares, emptyGrid, lift, place, placementAt, squareOn } from "../web/square-tetromino-fidget/squares.js";

test("19 distinct orientations: O 1; I, S, Z 2; T, J, L 4", () => {
  assert.deepEqual(PIECE_TYPES.map((t) => ORIENTATIONS[t].length), [2, 1, 4, 2, 2, 4, 4]);
});

test("the checklist has 117 squares, 11 of them mono, none repeated", () => {
  const all = allSquares();
  assert.equal(all.length, 117);
  assert.equal(all.filter((s) => s.kind === "mono").length, 11);
  assert.equal(new Set(all.map((s) => s.key)).size, 117);
  assert.equal(all[0].kind, "mono");
});

test("four O pieces make a mono square, and it is on the checklist", () => {
  const g = emptyGrid();
  [[0, 0], [0, 2], [2, 0], [2, 2]].forEach(([row, col], i) => assert.ok(place(g, { type: "O", rot: 0, row, col }, i + 1)));
  const sq = squareOn(g);
  assert.equal(sq?.kind, "mono");
  assert.ok(allSquares().some((s) => s.key === sq?.key));
});

test("a mix of pieces is a multi square; an unfinished grid is none", () => {
  const g = emptyGrid();
  place(g, { type: "O", rot: 0, row: 0, col: 0 }, 1);
  assert.equal(squareOn(g), null);
  const first = allSquares().find((s) => s.kind === "multi");
  assert.ok(first);
  const h = emptyGrid();
  first.pieces.forEach((p, i) => place(h, p, i + 1));
  assert.equal(squareOn(h)?.key, first.key);
});

test("orientations are distinct items: horizontal and vertical I squares are two entries", () => {
  const monoI = allSquares().filter((s) => s.kind === "mono" && s.pieces[0].type === "I");
  assert.equal(monoI.length, 2);
});

test("placementAt can use any block of the piece, and lift returns what was placed", () => {
  const g = emptyGrid();
  const p = placementAt(g, "I", 0, 0, 3);
  assert.ok(p);
  place(g, p, 1);
  assert.deepEqual(lift(g, 0, 0), p);
  assert.equal(placementAt(g, "O", 0, 0, 0)?.row, 0);
  place(g, { type: "O", rot: 0, row: 0, col: 0 }, 2);
  assert.equal(placementAt(g, "O", 0, 0, 1), null);
});
