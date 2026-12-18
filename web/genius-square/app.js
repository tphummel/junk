import { PIECES, SIZE, cellName, daySeed, flip, mulberry32, parseCell, roll, rotate, solve } from "./game.js";

/** @typedef {[number, number]} Cell */

const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));
const boardEl = $("board");
const trayEl = $("tray");
const statusEl = $("status");
const timerEl = $("timer");
const rollEl = $("roll");

/** @type {string[]} */ let blocked = [];
/** @type {Map<string, Cell[]>} */ let placed = new Map();
/** @type {Map<string, Cell[]>} */ const shapes = new Map(PIECES.map((p) => [p.id, /** @type {Cell[]} */ (p.cells)]));
/** @type {string | null} */ let selected = null;
/** @type {Cell | null} */ let hover = null;
let startedAt = 0;
let elapsed = 0;
/** @type {ReturnType<typeof setInterval> | null} */ let ticker = null;
let finished = false;
let label = "";

const fmt = (ms) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

function stopTimer() {
  if (ticker) clearInterval(ticker);
  ticker = null;
}

function startTimer() {
  if (ticker || finished) return;
  startedAt = Date.now() - elapsed;
  ticker = setInterval(() => {
    elapsed = Date.now() - startedAt;
    timerEl.textContent = fmt(elapsed);
  }, 500);
}

function newGame(squares, name) {
  blocked = squares;
  label = name;
  clearBoard();
  rollEl.textContent = `${name}: blocked ${squares.join(", ")}`;
  say(`${name}. Pick a piece, then tap a square.`);
}

function clearBoard() {
  stopTimer();
  placed = new Map();
  for (const p of PIECES) shapes.set(p.id, /** @type {Cell[]} */ (p.cells));
  selected = null;
  hover = null;
  elapsed = 0;
  finished = false;
  timerEl.textContent = "0:00";
  render();
}

function say(text) {
  statusEl.textContent = text;
}

/** Where the selected piece would land with its first cell on the given square. */
function footprint(id, at) {
  const shape = /** @type {Cell[]} */ (shapes.get(id));
  const dr = at[0] - shape[0][0];
  const dc = at[1] - shape[0][1];
  return shape.map(([r, c]) => /** @type {Cell} */ ([r + dr, c + dc]));
}

function occupied() {
  const map = new Map();
  for (const name of blocked) map.set(name, "blocked");
  for (const [id, cells] of placed) for (const c of cells) map.set(cellName(c), id);
  return map;
}

function fits(cells, map) {
  return cells.every(([r, c]) => r >= 0 && c >= 0 && r < SIZE && c < SIZE && !map.has(cellName([r, c])));
}

function render() {
  const map = occupied();
  const ghost = selected && hover && !placed.has(selected) ? footprint(selected, hover) : null;
  const ghostOk = ghost ? fits(ghost, map) : false;
  const ghostNames = new Set(ghost ? ghost.filter(([r, c]) => r >= 0 && c >= 0 && r < SIZE && c < SIZE).map(cellName) : []);

  const parts = ['<span></span>'];
  for (let c = 0; c < SIZE; c++) parts.push(`<span class="axis">${c + 1}</span>`);
  for (let r = 0; r < SIZE; r++) {
    parts.push(`<span class="axis">${String.fromCharCode(65 + r)}</span>`);
    for (let c = 0; c < SIZE; c++) {
      const name = cellName([r, c]);
      const owner = map.get(name);
      const cls = ["cell"];
      let text = "empty";
      if (owner === "blocked") {
        cls.push("blocked");
        text = "blocked";
      } else if (owner) {
        cls.push("filled");
        text = PIECES.find((p) => p.id === owner)?.name ?? "piece";
      } else if (ghostNames.has(name)) {
        cls.push(ghostOk ? "ghost" : "nofit");
      }
      const style = owner && owner !== "blocked" ? ` data-piece="${owner}"` : "";
      parts.push(`<button type="button" class="${cls.join(" ")}"${style} data-cell="${name}" aria-label="${name}, ${text}"></button>`);
    }
  }
  boardEl.innerHTML = parts.join("");

  trayEl.innerHTML = PIECES.map((p) => {
    const shape = /** @type {Cell[]} */ (shapes.get(p.id));
    const rows = Math.max(...shape.map((c) => c[0])) + 1;
    const cols = Math.max(...shape.map((c) => c[1])) + 1;
    const on = new Set(shape.map(([r, c]) => `${r},${c}`));
    let cells = "";
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) cells += `<i${on.has(`${r},${c}`) ? "" : ' class="gap"'}></i>`;
    const cls = ["piece"];
    if (selected === p.id) cls.push("selected");
    if (placed.has(p.id)) cls.push("down");
    return `<button type="button" class="${cls.join(" ")}" data-piece="${p.id}" data-id="${p.id}" aria-pressed="${selected === p.id}" aria-label="${p.name}${placed.has(p.id) ? ", on the board" : ""}"><span class="mini" style="grid-template-columns:repeat(${cols},1fr)">${cells}</span></button>`;
  }).join("");

  const n = placed.size;
  $("count").textContent = `${n} of ${PIECES.length} pieces placed`;
  $("rotate").toggleAttribute("disabled", !selected);
  $("flip").toggleAttribute("disabled", !selected);
}

function select(id) {
  if (placed.has(id)) {
    placed.delete(id);
    finished = false;
  }
  selected = id;
  say(`${PIECES.find((p) => p.id === id)?.name} selected. Tap a square to put its first square there.`);
  render();
}

function tryPlace(name) {
  const at = parseCell(name);
  if (!selected) {
    // Tapping a placed piece picks it back up.
    const owner = occupied().get(name);
    if (owner && owner !== "blocked") select(owner);
    else say("Pick a piece first.");
    return;
  }
  const cells = footprint(selected, at);
  if (!fits(cells, occupied())) {
    say("That piece doesn't fit there.");
    return;
  }
  placed.set(selected, cells);
  selected = null;
  startTimer();
  if (placed.size === PIECES.length) {
    stopTimer();
    finished = true;
    elapsed = Date.now() - startedAt;
    timerEl.textContent = fmt(elapsed);
    say(`Solved in ${fmt(elapsed)}.`);
  } else {
    say(`${PIECES.length - placed.size} pieces left.`);
  }
  render();
}

function turn(kind) {
  if (!selected) return;
  const cur = /** @type {Cell[]} */ (shapes.get(selected));
  shapes.set(selected, kind === "rotate" ? rotate(cur) : flip(cur));
  render();
}

boardEl.addEventListener("click", (e) => {
  const el = /** @type {HTMLElement} */ (e.target).closest("[data-cell]");
  if (el instanceof HTMLElement) tryPlace(/** @type {string} */ (el.dataset.cell));
});
boardEl.addEventListener("pointerover", (e) => {
  const el = /** @type {HTMLElement} */ (e.target).closest("[data-cell]");
  if (!(el instanceof HTMLElement) || !selected || e.pointerType === "touch") return;
  const at = parseCell(/** @type {string} */ (el.dataset.cell));
  if (hover && hover[0] === at[0] && hover[1] === at[1]) return;
  hover = at;
  render();
});
boardEl.addEventListener("pointerleave", () => {
  if (!hover) return;
  hover = null;
  render();
});
trayEl.addEventListener("click", (e) => {
  const el = /** @type {HTMLElement} */ (e.target).closest("[data-id]");
  if (el instanceof HTMLElement) select(/** @type {string} */ (el.dataset.id));
});
$("rotate").addEventListener("click", () => turn("rotate"));
$("flip").addEventListener("click", () => turn("flip"));
$("new").addEventListener("click", () => newGame(roll(), "New roll"));
$("daily").addEventListener("click", () => {
  const day = new Date().toLocaleDateString("sv");
  newGame(roll(mulberry32(daySeed(day))), `Today's roll`);
});
$("clear").addEventListener("click", () => {
  clearBoard();
  say("Board cleared.");
});
$("reveal").addEventListener("click", () => {
  const answer = solve(blocked);
  if (!answer) return;
  stopTimer();
  placed = new Map(answer.map((p) => [p.id, p.cells]));
  selected = null;
  finished = true;
  say("Solution shown. Clear the board to try again.");
  render();
});
addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || /** @type {HTMLElement} */ (e.target).tagName === "INPUT") return;
  if (e.key === "r" || e.key === "R") turn("rotate");
  if (e.key === "f" || e.key === "F") turn("flip");
  if (e.key === "Escape" && selected) {
    selected = null;
    render();
  }
});

newGame(roll(), "New roll");
