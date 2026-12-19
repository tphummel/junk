// Genius Square rules: a 6x6 grid, seven blocked squares from seven dice, nine pieces that fill the rest.
// Cells are [row, col], 0-based; row 0 is "A" and col 0 is "1".

export const SIZE = 6;

/** @typedef {[number, number]} Cell */

/** Pieces by id. Shapes are in one orientation; use orientations() for the rest. */
export const PIECES = [
  { id: "dot", name: "Single", cells: [[0, 0]] },
  { id: "duo", name: "Pair", cells: [[0, 0], [0, 1]] },
  { id: "bar3", name: "Bar of three", cells: [[0, 0], [0, 1], [0, 2]] },
  { id: "bend3", name: "Corner of three", cells: [[0, 0], [1, 0], [1, 1]] },
  { id: "bar4", name: "Bar of four", cells: [[0, 0], [0, 1], [0, 2], [0, 3]] },
  { id: "hook4", name: "Hook", cells: [[0, 0], [1, 0], [1, 1], [1, 2]] },
  { id: "step4", name: "Step", cells: [[0, 1], [0, 2], [1, 0], [1, 1]] },
  { id: "tee4", name: "Tee", cells: [[0, 0], [0, 1], [0, 2], [1, 1]] },
  { id: "box4", name: "Box", cells: [[0, 0], [0, 1], [1, 0], [1, 1]] },
];

/** @param {Cell[]} cells normalized so min row and min col are 0, sorted */
function normalize(cells) {
  const r = Math.min(...cells.map((c) => c[0]));
  const c = Math.min(...cells.map((x) => x[1]));
  return cells.map(([a, b]) => /** @type {Cell} */ ([a - r, b - c])).sort((p, q) => p[0] - q[0] || p[1] - q[1]);
}

/** Rotate a quarter turn clockwise. @param {Cell[]} cells */
export function rotate(cells) {
  return normalize(cells.map(([r, c]) => [c, -r]));
}

/** Mirror left to right. @param {Cell[]} cells */
export function flip(cells) {
  return normalize(cells.map(([r, c]) => [r, -c]));
}

/** Distinct rotations and mirrors of a shape. @param {Cell[]} cells */
export function orientations(cells) {
  const seen = new Map();
  let cur = normalize(cells);
  for (let f = 0; f < 2; f++) {
    for (let i = 0; i < 4; i++) {
      seen.set(JSON.stringify(cur), cur);
      cur = rotate(cur);
    }
    cur = flip(cur);
  }
  return [...seen.values()];
}

/** @param {string} name e.g. "B3" @returns {Cell} */
export function parseCell(name) {
  return [name.charCodeAt(0) - 65, Number(name[1]) - 1];
}

/** @param {Cell} cell */
export function cellName([r, c]) {
  return String.fromCharCode(65 + r) + (c + 1);
}

const ALL_ORIENTATIONS = PIECES.map((p) => orientations(/** @type {Cell[]} */ (p.cells)));

/**
 * Find one way to fill every open square.
 * @param {string[]} blocked square names
 * @param {Set<string>} [fixed] pieces already placed are not considered; pass ids to leave out
 * @returns {{ id: string, cells: Cell[] }[] | null}
 */
export function solve(blocked, fixed = new Set()) {
  const grid = Array.from({ length: SIZE * SIZE }, () => false);
  for (const b of blocked) {
    const [r, c] = parseCell(b);
    grid[r * SIZE + c] = true;
  }
  const used = PIECES.map((p) => fixed.has(p.id));
  const placed = [];
  function first() {
    return grid.indexOf(false);
  }
  function go() {
    const at = first();
    if (at < 0) return true;
    const r0 = Math.floor(at / SIZE);
    const c0 = at % SIZE;
    for (let i = 0; i < PIECES.length; i++) {
      if (used[i]) continue;
      for (const o of ALL_ORIENTATIONS[i]) {
        // anchor: the first cell in reading order lands on the first open square
        const dr = r0 - o[0][0];
        const dc = c0 - o[0][1];
        const cells = o.map(([r, c]) => /** @type {Cell} */ ([r + dr, c + dc]));
        if (cells.some(([r, c]) => r < 0 || c < 0 || r >= SIZE || c >= SIZE || grid[r * SIZE + c])) continue;
        for (const [r, c] of cells) grid[r * SIZE + c] = true;
        used[i] = true;
        placed.push({ id: PIECES[i].id, cells });
        if (go()) return true;
        placed.pop();
        used[i] = false;
        for (const [r, c] of cells) grid[r * SIZE + c] = false;
      }
    }
    return false;
  }
  return go() ? placed : null;
}
