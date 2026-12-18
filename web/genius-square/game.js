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

/** The seven dice. Each face is a square; a roll never uses the same square twice. */
export const DICE = [
  ["A1", "B1", "C1", "A2", "B2", "A3"],
  ["D1", "E1", "F1", "D2", "E2", "F2"],
  ["C2", "B3", "C3", "D3", "A4", "B4"],
  ["E3", "F3", "C4", "D4", "E4", "F4"],
  ["A5", "B5", "C5", "D5", "A6", "B6"],
  ["E5", "F5", "C6", "D6", "E6", "F6"],
  ["B2", "C3", "D4", "E5", "C5", "D2"],
];

/** @param {string} name e.g. "B3" @returns {Cell} */
export function parseCell(name) {
  return [name.charCodeAt(0) - 65, Number(name[1]) - 1];
}

/** @param {Cell} cell */
export function cellName([r, c]) {
  return String.fromCharCode(65 + r) + (c + 1);
}

/** Small seeded generator so a day's roll is the same for everyone. @param {number} seed */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Roll all seven dice and keep rolling until the squares can be filled. @param {() => number} rng @returns {string[]} */
export function roll(rng = Math.random) {
  for (;;) {
    const out = rollOnce(rng);
    if (solve(out)) return out;
  }
}

/** One throw of the dice; a die that lands on a taken square is rolled again. @param {() => number} rng */
function rollOnce(rng) {
  const taken = new Set();
  const out = [];
  for (const die of DICE) {
    let face;
    do {
      face = die[Math.floor(rng() * die.length)];
    } while (taken.has(face));
    taken.add(face);
    out.push(face);
  }
  return out;
}

/** Seed for a calendar day, e.g. "2026-12-18". @param {string} day */
export function daySeed(day) {
  let h = 2166136261;
  for (const ch of day) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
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
