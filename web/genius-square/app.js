import { PIECES, SIZE, cellName, orientations, solve } from "./game.js";
import { blockedFor, puzzleNumber } from "./puzzles.js";

/** @typedef {[number, number]} Cell */

const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));
const boardEl = $("board");
const trayEl = $("tray");
const statusEl = $("status");
const timerEl = $("timer");

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const GAP = 3;
const LIFT = 72; // a finger hides the piece it drags, so the piece rides above it
const DRAG_START = 8;
const HOLD_MS = 180; // a finger must rest this long on a piece before it drags; a quick swipe scrolls the page
const DOUBLE_TAP_MS = 350;

/** Each piece cycles through every distinct rotation and mirror image as it is tapped. */
const spins = new Map(PIECES.map((p) => [p.id, orientations(/** @type {Cell[]} */ (p.cells))]));
const spinAt = new Map(PIECES.map((p) => [p.id, 0]));
/** @type {Map<string, Cell[]>} piece id to the squares it covers on the board */
let placed = new Map();
/** @type {string[]} */ let blocked = [];
/** The calendar day on screen, as "YYYY-MM-DD". */
let shown = "";
let startedAt = 0;
let elapsed = 0;
/** @type {ReturnType<typeof setInterval> | null} */ let ticker = null;
let finished = false;

const shapeOf = (id) => /** @type {Cell[]} */ (spins.get(id))[/** @type {number} */ (spinAt.get(id))];
const fmt = (ms) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
const say = (text) => (statusEl.textContent = text);
const inside = ([r, c]) => r >= 0 && c >= 0 && r < SIZE && c < SIZE;

// Board and tray are built once so a drag never loses the element under the finger.
const cellEls = new Map();
boardEl.innerHTML = "<span></span>" + Array.from({ length: SIZE }, (_, c) => `<span class="axis">${c + 1}</span>`).join("");
for (let r = 0; r < SIZE; r++) {
  boardEl.insertAdjacentHTML("beforeend", `<span class="axis">${String.fromCharCode(65 + r)}</span>`);
  for (let c = 0; c < SIZE; c++) {
    const el = document.createElement("div");
    el.className = "cell";
    el.dataset.cell = cellName([r, c]);
    boardEl.append(el);
    cellEls.set(el.dataset.cell, el);
  }
}
const tileEls = new Map();
for (const p of PIECES) {
  const el = document.createElement("div");
  el.className = "piece";
  el.dataset.id = p.id;
  el.dataset.piece = p.id;
  el.setAttribute("aria-label", p.name);
  trayEl.append(el);
  tileEls.set(p.id, el);
  drawTile(p.id);
}

/** Draw a piece's current orientation in its tray tile. */
function drawTile(id) {
  const shape = shapeOf(id);
  const rows = Math.max(...shape.map((c) => c[0])) + 1;
  const cols = Math.max(...shape.map((c) => c[1])) + 1;
  const on = new Set(shape.map(([r, c]) => `${r},${c}`));
  let html = `<span class="mini" style="grid-template-columns:repeat(${cols},1fr)">`;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) html += `<i${on.has(`${r},${c}`) ? "" : ' class="gap"'}></i>`;
  /** @type {HTMLElement} */ (tileEls.get(id)).innerHTML = html + "</span>";
}

/** Colour the squares: blocked, placed pieces, and the preview of a drag in progress. @param {{ cells: Cell[], ok: boolean } | null} [preview] */
function paint(preview = null) {
  const owner = new Map();
  for (const name of blocked) owner.set(name, "blocked");
  for (const [id, cells] of placed) for (const c of cells) owner.set(cellName(c), id);
  const ghost = new Set(preview ? preview.cells.filter(inside).map(cellName) : []);
  for (const [name, el] of cellEls) {
    const o = owner.get(name);
    el.className = "cell" + (o === "blocked" ? " blocked" : o ? " filled" : ghost.has(name) ? (preview?.ok ? " ghost" : " nofit") : "");
    if (o && o !== "blocked") el.dataset.piece = o;
    else delete el.dataset.piece;
    el.dataset.owner = o && o !== "blocked" ? o : "";
  }
  for (const [id, el] of tileEls) el.classList.toggle("down", placed.has(id));
  $("count").textContent = `${placed.size} of ${PIECES.length} placed`;
}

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

function reset() {
  stopTimer();
  placed = new Map();
  elapsed = 0;
  finished = false;
  timerEl.textContent = "0:00";
  paint();
}

/** Load the puzzle for a calendar day. @param {Date} date */
function showDay(date) {
  shown = date.toLocaleDateString("sv");
  const n = puzzleNumber(date.getMonth() + 1, date.getDate());
  blocked = blockedFor(n);
  $("day").textContent = `${MONTHS[date.getMonth()]} ${date.getDate()}`;
  $("num").textContent = `Puzzle ${n} of 366`;
  reset();
  say("Drag the pieces onto the board.");
}

/** Today's puzzle again if the date has rolled over since the page was loaded. */
function checkDay() {
  if (shown !== new Date().toLocaleDateString("sv")) showDay(new Date());
}
addEventListener("visibilitychange", () => !document.hidden && checkDay());
addEventListener("focus", checkDay);

// Dragging. Tap a tray piece to turn it; drag a piece to the board; double-tap a placed piece to send it back.
/** @type {{ id: string, from: "tray" | "board", old: Cell[] | null, x: number, y: number, moved: boolean, armed: boolean, hold: ReturnType<typeof setTimeout> | null, el: Element, ghost: HTMLElement | null, pitch: number, spot: { cells: Cell[], ok: boolean } | null } | null} */
let drag = null;
let lastTap = { id: "", at: 0 };

addEventListener("pointerdown", (e) => {
  if (drag || !(e.target instanceof Element)) return;
  const tile = e.target.closest(".piece");
  const cell = e.target.closest(".cell.filled");
  const id = tile instanceof HTMLElement && !tile.classList.contains("down") ? tile.dataset.id : cell instanceof HTMLElement ? cell.dataset.owner : "";
  if (!id) return;
  const d = { id, from: /** @type {"tray" | "board"} */ (tile ? "tray" : "board"), old: placed.get(id) ?? null, x: e.clientX, y: e.clientY, moved: false, armed: e.pointerType === "mouse", hold: null, el: /** @type {Element} */ (tile ?? cell), ghost: null, pitch: 0, spot: null };
  if (!d.armed) {
    d.hold = setTimeout(() => {
      d.armed = true;
      d.el.classList.add("held");
      navigator.vibrate?.(10);
    }, HOLD_MS);
  }
  drag = d;
});

addEventListener("pointermove", (e) => {
  if (!drag) return;
  if (!drag.moved) {
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < DRAG_START) return;
    if (!drag.armed) return endPress(); // moved before the hold: the page scrolls instead
    liftPiece(drag);
  }
  moveGhost(drag, e);
});

addEventListener("pointerup", (e) => {
  if (!drag) return;
  const d = drag;
  endPress();
  if (!d.moved) return tap(d);
  d.ghost?.remove();
  trayEl.classList.remove("dragging");
  if (d.spot?.ok) {
    placed.set(d.id, d.spot.cells);
    startTimer();
    if (placed.size === PIECES.length) {
      stopTimer();
      finished = true;
      elapsed = Date.now() - startedAt;
      timerEl.textContent = fmt(elapsed);
      say(`Solved in ${fmt(elapsed)}.`);
    } else {
      say(`${PIECES.length - placed.size} left.`);
    }
  } else if (d.old) {
    placed.set(d.id, d.old); // dropped nowhere useful: back where it was
  } else {
    say("That piece doesn't fit there.");
  }
  paint();
});

/** Forget the current press. */
function endPress() {
  if (!drag) return;
  if (drag.hold) clearTimeout(drag.hold);
  drag.el.classList.remove("held");
  drag = null;
}

// Once a piece is held, the finger belongs to the piece and the page must not scroll under it.
addEventListener("touchmove", (e) => drag?.armed && e.cancelable && e.preventDefault(), { passive: false });
addEventListener("contextmenu", (e) => drag && e.preventDefault());

addEventListener("pointercancel", () => {
  if (!drag) return;
  drag.ghost?.remove();
  if (drag.moved && drag.old) placed.set(drag.id, drag.old);
  endPress();
  trayEl.classList.remove("dragging");
  paint();
});

/** @param {NonNullable<typeof drag>} d */
function liftPiece(d) {
  d.moved = true;
  finished = false;
  const first = /** @type {HTMLElement} */ (cellEls.get("A1"));
  d.pitch = first.getBoundingClientRect().width + GAP;
  if (d.from === "board") placed.delete(d.id);
  paint();
  trayEl.classList.add("dragging");
  const shape = shapeOf(d.id);
  const rows = Math.max(...shape.map((c) => c[0])) + 1;
  const cols = Math.max(...shape.map((c) => c[1])) + 1;
  const g = document.createElement("div");
  g.className = "flying";
  g.dataset.piece = d.id;
  g.style.cssText = `width:${cols * d.pitch - GAP}px;height:${rows * d.pitch - GAP}px;grid-template-columns:repeat(${cols},1fr);grid-template-rows:repeat(${rows},1fr)`;
  const on = new Set(shape.map(([r, c]) => `${r},${c}`));
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) g.insertAdjacentHTML("beforeend", `<i${on.has(`${r},${c}`) ? "" : ' class="gap"'}></i>`);
  document.body.append(g);
  d.ghost = g;
}

/** @param {NonNullable<typeof drag>} d @param {PointerEvent} e */
function moveGhost(d, e) {
  const g = /** @type {HTMLElement} */ (d.ghost);
  const w = g.offsetWidth;
  const h = g.offsetHeight;
  const lift = e.pointerType === "mouse" ? 0 : LIFT;
  const left = e.clientX - w / 2;
  const top = e.clientY - h / 2 - lift;
  g.style.transform = `translate(${left}px, ${top}px)`;
  // The square under the piece's top-left corner is where it will land.
  const a1 = /** @type {HTMLElement} */ (cellEls.get("A1")).getBoundingClientRect();
  const col = Math.round((left - a1.left) / d.pitch);
  const row = Math.round((top - a1.top) / d.pitch);
  const cells = shapeOf(d.id).map(([r, c]) => /** @type {Cell} */ ([r + row, c + col]));
  const taken = new Set(blocked);
  for (const [id, cs] of placed) if (id !== d.id) for (const c of cs) taken.add(cellName(c));
  const ok = cells.every((c) => inside(c) && !taken.has(cellName(c)));
  d.spot = { cells, ok };
  paint(d.spot);
}

/** A press that did not move. @param {NonNullable<typeof drag>} d */
function tap(d) {
  if (d.from === "tray") {
    const list = /** @type {Cell[][]} */ (spins.get(d.id));
    spinAt.set(d.id, ((spinAt.get(d.id) ?? 0) + 1) % list.length);
    drawTile(d.id);
    return;
  }
  const now = Date.now();
  if (lastTap.id === d.id && now - lastTap.at < DOUBLE_TAP_MS) {
    placed.delete(d.id);
    finished = false;
    lastTap = { id: "", at: 0 };
    paint();
    say("Back in the tray.");
  } else {
    lastTap = { id: d.id, at: now };
  }
}

$("clear").addEventListener("click", () => {
  reset();
  say("All pieces are back in the tray.");
});
$("reveal").addEventListener("click", () => {
  const answer = solve(blocked);
  if (!answer) return;
  stopTimer();
  placed = new Map(answer.map((p) => [p.id, p.cells]));
  finished = true;
  paint();
  say("Solution shown. Clear the board to try again.");
});

showDay(new Date());
