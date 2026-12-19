// Square tetromino fidget: the rules. Pure data and functions, no DOM or storage.
// A 4x4 grid filled by exactly four whole tetrominoes is a perfect square. Four of the same piece make a mono square
// (gold in the full Tetris game); a mix makes a multi square (silver). The checklist holds every way to tile the 4x4
// with four tetrominoes. Each orientation of a piece counts as its own shape, so two tilings are different when any
// piece sits in a different place or faces a different way.

/** @typedef {"I" | "O" | "T" | "S" | "Z" | "J" | "L"} PieceType */
/** @typedef {[number, number]} Cell [row, column] */
/** @typedef {{ type: PieceType, rot: number, row: number, col: number }} Placement rot indexes ORIENTATIONS[type]; row and col are the top-left of the piece's bounding box */
/** @typedef {{ type: PieceType, rot: number, id: number } | null} GridCell */

export const SIZE = 4;
/** @type {readonly PieceType[]} */
export const PIECE_TYPES = ["I", "O", "T", "S", "Z", "J", "L"];

const SPAWN = {
  I: [[0, 0, 0, 0], [1, 1, 1, 1], [0, 0, 0, 0], [0, 0, 0, 0]],
  O: [[1, 1], [1, 1]],
  T: [[0, 1, 0], [1, 1, 1], [0, 0, 0]],
  S: [[0, 1, 1], [1, 1, 0], [0, 0, 0]],
  Z: [[1, 1, 0], [0, 1, 1], [0, 0, 0]],
  J: [[1, 0, 0], [1, 1, 1], [0, 0, 0]],
  L: [[0, 0, 1], [1, 1, 1], [0, 0, 0]],
};

/** @param {number[][]} m */
function rotateMatrix(m) {
  const n = m.length;
  return m.map((_, r) => m.map((__, c) => m[n - 1 - c][r]));
}

/** Cells moved so the top row and left column are 0, in reading order. @param {number[][]} m @returns {Cell[]} */
function normalizedCells(m) {
  /** @type {Cell[]} */
  const out = [];
  m.forEach((row, r) => row.forEach((v, c) => v && out.push([r, c])));
  const r0 = Math.min(...out.map((p) => p[0]));
  const c0 = Math.min(...out.map((p) => p[1]));
  return out.map(([r, c]) => /** @type {Cell} */ ([r - r0, c - c0])).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

/** @type {Record<PieceType, Cell[][]>} every distinct orientation of each piece, clockwise from the spawn shape */
export const ORIENTATIONS = /** @type {any} */ ({});
for (const type of PIECE_TYPES) {
  /** @type {Cell[][]} */
  const list = [];
  const seen = new Set();
  let m = SPAWN[type];
  for (let i = 0; i < 4; i++) {
    const cells = normalizedCells(m);
    const key = cells.join(";");
    if (!seen.has(key)) {
      seen.add(key);
      list.push(cells);
    }
    m = rotateMatrix(m);
  }
  ORIENTATIONS[type] = list;
}

/** Distinct orientations of a piece: 1 for O, 2 for I, S and Z, 4 for T, J and L. @param {PieceType} type */
export function orientationCount(type) {
  return ORIENTATIONS[type].length;
}

/** The orientation after a quarter turn clockwise. @param {PieceType} type @param {number} rot */
export function turn(type, rot) {
  return (rot + 1) % orientationCount(type);
}

/** @returns {GridCell[][]} */
export function emptyGrid() {
  return Array.from({ length: SIZE }, () => /** @type {GridCell[]} */ (Array(SIZE).fill(null)));
}

/**
 * The grid cells a placement covers, or null if any falls outside the grid.
 * @param {Placement} p @returns {Cell[] | null}
 */
export function coverage(p) {
  /** @type {Cell[]} */
  const out = [];
  for (const [r, c] of ORIENTATIONS[p.type][p.rot]) {
    const row = p.row + r, col = p.col + c;
    if (row < 0 || col < 0 || row >= SIZE || col >= SIZE) return null;
    out.push([row, col]);
  }
  return out;
}

/**
 * Where a piece lands when the player points at a cell. The pointed cell is covered by the piece's first block in
 * reading order if that fits; otherwise by its next block, and so on, so a piece can be dropped by any of its blocks.
 * @param {GridCell[][]} grid @param {PieceType} type @param {number} rot @param {number} row @param {number} col
 * @returns {Placement | null}
 */
export function placementAt(grid, type, rot, row, col) {
  for (const [r, c] of ORIENTATIONS[type][rot]) {
    const p = { type, rot, row: row - r, col: col - c };
    const cells = coverage(p);
    if (cells && cells.every(([rr, cc]) => !grid[rr][cc])) return p;
  }
  return null;
}

/**
 * Put a piece on the grid. Returns false and changes nothing if it does not fit.
 * @param {GridCell[][]} grid @param {Placement} p @param {number} id unique among the pieces on the grid
 */
export function place(grid, p, id) {
  const cells = coverage(p);
  if (!cells || cells.some(([r, c]) => grid[r][c])) return false;
  for (const [r, c] of cells) grid[r][c] = { type: p.type, rot: p.rot, id };
  return true;
}

/**
 * Take the piece covering a cell off the grid.
 * @param {GridCell[][]} grid @param {number} row @param {number} col
 * @returns {Placement | null} where the piece was
 */
export function lift(grid, row, col) {
  const hit = grid[row][col];
  if (!hit) return null;
  let r0 = SIZE, c0 = SIZE;
  for (let r = 0; r < SIZE; r++) for (let c = 0; c < SIZE; c++) {
    if (grid[r][c]?.id === hit.id) {
      grid[r][c] = null;
      r0 = Math.min(r0, r);
      c0 = Math.min(c0, c);
    }
  }
  return { type: hit.type, rot: hit.rot, row: r0, col: c0 };
}

/** The pieces on a grid, as placements. @param {GridCell[][]} grid @returns {Placement[]} */
export function piecesOn(grid) {
  /** @type {Map<number, Placement>} */
  const m = new Map();
  for (let r = 0; r < SIZE; r++) for (let c = 0; c < SIZE; c++) {
    const cell = grid[r][c];
    if (!cell) continue;
    const e = m.get(cell.id);
    if (!e) m.set(cell.id, { type: cell.type, rot: cell.rot, row: r, col: c });
    else e.col = Math.min(e.col, c);
  }
  return [...m.values()];
}

/**
 * Identity of a filled grid: its four pieces, each as type, orientation and corner, in a fixed order. Two grids with
 * the same key are the same square. @param {readonly Placement[]} pieces
 */
export function squareKey(pieces) {
  return pieces.map((p) => `${p.type}${p.rot}@${p.row},${p.col}`).sort().join(" ");
}

/**
 * Whether the grid holds a perfect square, and which kind. A full grid is made of four whole pieces.
 * @param {GridCell[][]} grid
 * @returns {{ kind: "mono" | "multi", key: string } | null}
 */
export function squareOn(grid) {
  for (const row of grid) for (const cell of row) if (!cell) return null;
  const pieces = piecesOn(grid);
  if (pieces.length !== 4) return null;
  const kind = new Set(pieces.map((p) => p.type)).size === 1 ? "mono" : "multi";
  return { kind, key: squareKey(pieces) };
}

/**
 * Every way to fill the 4x4 with four tetrominoes: the checklist. Found by always covering the first empty cell.
 * @returns {{ key: string, kind: "mono" | "multi", pieces: Placement[] }[]} monos first, then multis, each in a stable order
 */
export function allSquares() {
  /** @type {{ key: string, kind: "mono" | "multi", pieces: Placement[] }[]} */
  const out = [];
  const grid = emptyGrid();
  let used = 0;
  function fill() {
    let r0 = -1, c0 = -1;
    outer: for (let r = 0; r < SIZE; r++) for (let c = 0; c < SIZE; c++) if (!grid[r][c]) { r0 = r; c0 = c; break outer; }
    if (r0 < 0) {
      const found = squareOn(grid);
      if (found) out.push({ key: found.key, kind: found.kind, pieces: piecesOn(grid) });
      return;
    }
    for (const type of PIECE_TYPES) {
      ORIENTATIONS[type].forEach((cells, rot) => {
        // The first empty cell in reading order must be the piece's own first cell in reading order.
        const p = { type, rot, row: r0 - cells[0][0], col: c0 - cells[0][1] };
        const cover = coverage(p);
        if (!cover || cover.some(([r, c]) => grid[r][c])) return;
        used++;
        for (const [r, c] of cover) grid[r][c] = { type, rot, id: used };
        fill();
        for (const [r, c] of cover) grid[r][c] = null;
      });
    }
  }
  fill();
  return out.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "mono" ? -1 : 1));
}
