// Square tetromino fidget: the page. Rules are in squares.js; storage, export and import use browser-data.js.
import {
  ORIENTATIONS, PIECE_TYPES, SIZE, allSquares, emptyGrid, lift, orientationCount, piecesOn, place, placementAt, squareOn, turn,
} from "./squares.js";
import {
  backupDue, backupLastText, backupProblem, backupRemindAfter, cleanDeviceId, deviceBackupName, deviceInfo, loadDevice,
  mergeById, saveBackupFile, saveDeviceLabel,
} from "./browser-data.js";

const APP = "square-tetromino-fidget";
const PREFIX = APP + ":";
const SCHEMA = 1;
const ACTIONS = ["place", "remove", "clear", "square"];

/** @param {string} id */
const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

/** @type {Storage | null} */
let store = null;
try { store = localStorage; } catch { /* storage blocked: nothing is kept after the page closes */ }
/** @param {string} k */
function read(k) { try { return store ? store.getItem(PREFIX + k) : null; } catch { return null; } }
/** @param {string} k @param {string} v */
function write(k, v) { try { store?.setItem(PREFIX + k, v); } catch { /* storage full or blocked */ } }

const device = loadDevice(store, PREFIX);

/** @typedef {{ id: string, t: number, offset: number, deviceId?: string, action: string, piece?: string, rot?: number, row?: number, col?: number, square?: string, key?: string, count?: number }} LogEntry */
/** @type {LogEntry[]} */
let log = [];
try { log = cleanLog(JSON.parse(read("log") || "[]")); } catch { log = []; }

let grid = emptyGrid();
let nextId = 1;
try {
  for (const p of JSON.parse(read("grid") || "[]")) if (PIECE_TYPES.includes(p.type) && place(grid, p, nextId)) nextId++;
} catch { grid = emptyGrid(); }

/** @type {string} */
let selected = "T";
/** @type {Record<string, number>} */
const rots = Object.fromEntries(PIECE_TYPES.map((t) => [t, 0]));
/** @type {{ row: number, col: number } | null} */
let hover = null;
let filter = "all";
let showAllLog = false;
/** The finished square on its way off the grid: the grid is locked until it is cleared. @type {{ kind: "mono" | "multi", phase: "morph" | "meld" | "hold" } | null} */
let seq = null;
/** @type {ReturnType<typeof setTimeout>[]} */
let timers = [];
/** @type {ReturnType<typeof setTimeout> | undefined} */
let toastTimer;
// How long each stage of a finished square lasts, in milliseconds.
const MORPH_MS = 3000, MELD_MS = 3000, HOLD_MS = 3000, TOAST_MS = 12000;

const CHECKLIST = allSquares();

// ---- log ----

/** @param {any} list @returns {LogEntry[]} */
function cleanLog(list) {
  if (!Array.isArray(list)) return [];
  /** @type {LogEntry[]} */
  const out = [];
  for (const e of list) {
    if (!e || typeof e.id !== "string" || !e.id || !Number.isFinite(e.t) || !ACTIONS.includes(e.action)) continue;
    /** @type {LogEntry} */
    const r = { id: e.id.slice(0, 80), t: e.t, offset: Number.isInteger(e.offset) ? e.offset : 0, action: e.action };
    const dev = cleanDeviceId(e.deviceId);
    if (dev) r.deviceId = dev;
    if (e.action === "place" || e.action === "remove") {
      if (!PIECE_TYPES.includes(e.piece) || !Number.isInteger(e.rot) || !Number.isInteger(e.row) || !Number.isInteger(e.col)) continue;
      Object.assign(r, { piece: e.piece, rot: e.rot, row: e.row, col: e.col });
    } else if (e.action === "square") {
      if (typeof e.key !== "string" || (e.square !== "mono" && e.square !== "multi")) continue;
      Object.assign(r, { key: e.key.slice(0, 200), square: e.square });
    } else if (Number.isInteger(e.count)) r.count = e.count;
    out.push(r);
  }
  return out;
}

/** @param {Partial<LogEntry> & { action: string }} fields */
function record(fields) {
  const now = Date.now();
  const rand = globalThis.crypto?.randomUUID ? crypto.randomUUID().slice(0, 8) : Math.random().toString(16).slice(2, 10);
  log.push(/** @type {LogEntry} */ ({ id: `${now}-${device.id.slice(0, 6)}-${rand}`, t: now, offset: -new Date(now).getTimezoneOffset(), deviceId: device.id, ...fields }));
  saveLog();
}
function saveLog() { write("log", JSON.stringify(log)); }
function saveGrid() { write("grid", JSON.stringify(piecesOn(grid))); }

/** @returns {Map<string, { first: number, times: number }>} */
function completed() {
  /** @type {Map<string, { first: number, times: number }>} */
  const m = new Map();
  for (const e of log) {
    if (e.action !== "square" || !e.key) continue;
    const c = m.get(e.key);
    if (c) { c.times++; c.first = Math.min(c.first, e.t); } else m.set(e.key, { first: e.t, times: 1 });
  }
  return m;
}

/** @param {LogEntry} e */
function describe(e) {
  const at = `row ${(e.row ?? 0) + 1}, column ${(e.col ?? 0) + 1}`;
  const shape = e.piece ? `${e.piece}${orientationCount(/** @type {any} */ (e.piece)) > 1 ? ` (turn ${(e.rot ?? 0) + 1} of ${orientationCount(/** @type {any} */ (e.piece))})` : ""}` : "";
  if (e.action === "place") return `Placed ${shape} at ${at}`;
  if (e.action === "remove") return `Picked up ${shape} from ${at}`;
  if (e.action === "clear") return `Cleared the grid (${e.count ?? 0} pieces)`;
  const isNew = completed().get(e.key || "")?.first === e.t;
  return `Completed a ${e.square} square${isNew ? ", new on the checklist" : ""}`;
}

// ---- grid ----

function say(text) { $("status").textContent = text; }

function renderPalette() {
  const el = $("palette");
  el.textContent = "";
  for (const type of PIECE_TYPES) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "piece" + (type === selected ? " on" : "");
    b.setAttribute("aria-pressed", String(type === selected));
    b.setAttribute("aria-label", `${type} piece, turn ${rots[type] + 1} of ${orientationCount(type)}`);
    b.append(miniSvg(type, rots[type]));
    b.addEventListener("click", () => {
      if (selected === type) rots[type] = turn(type, rots[type]);
      selected = type;
      renderPalette();
      renderGrid();
    });
    el.append(b);
  }
}

const NS = "http://www.w3.org/2000/svg";
/** @param {string} type @param {number} rot */
function miniSvg(type, rot) {
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 4 4");
  svg.setAttribute("aria-hidden", "true");
  const cells = ORIENTATIONS[/** @type {any} */ (type)][rot];
  const h = Math.max(...cells.map((p) => p[0])) + 1, w = Math.max(...cells.map((p) => p[1])) + 1;
  for (const [r, c] of cells) {
    const rect = document.createElementNS(NS, "rect");
    rect.setAttribute("x", String(c + (4 - w) / 2));
    rect.setAttribute("y", String(r + (4 - h) / 2));
    rect.setAttribute("width", "1");
    rect.setAttribute("height", "1");
    rect.setAttribute("class", "t-" + type);
    svg.append(rect);
  }
  return svg;
}

/** @type {HTMLButtonElement[]} */
const cellEls = [];
function buildGrid() {
  const el = $("grid");
  for (let r = 0; r < SIZE; r++) for (let c = 0; c < SIZE; c++) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "cell";
    b.addEventListener("click", () => tapCell(r, c));
    b.addEventListener("pointerenter", () => { hover = { row: r, col: c }; renderGrid(); });
    b.addEventListener("focus", () => { hover = { row: r, col: c }; renderGrid(); });
    el.append(b);
    cellEls.push(b);
  }
  el.addEventListener("pointerleave", () => { hover = null; renderGrid(); });
}

function renderGrid() {
  const preview = hover && !seq && !grid[hover.row][hover.col] ? placementAt(grid, /** @type {any} */ (selected), rots[selected], hover.row, hover.col) : null;
  const ghost = new Set();
  if (preview) for (const [r, c] of ORIENTATIONS[preview.type][preview.rot]) ghost.add((preview.row + r) * SIZE + preview.col + c);
  $("grid").className = "grid" + (seq ? ` ${seq.kind} ${seq.phase}` : "");
  cellEls.forEach((b, i) => {
    const r = Math.floor(i / SIZE), c = i % SIZE;
    const cell = grid[r][c];
    b.className = "cell" + (cell ? " t-" + cell.type : "") + (!cell && ghost.has(i) ? " ghost t-" + selected : "");
    b.textContent = cell ? cell.type : "";
    // Draw a rule between neighbouring cells that belong to different pieces.
    const same = (/** @type {number} */ rr, /** @type {number} */ cc) => cell && grid[rr]?.[cc]?.id === cell.id;
    b.style.borderTopColor = same(r - 1, c) ? "transparent" : "";
    b.style.borderBottomColor = same(r + 1, c) ? "transparent" : "";
    b.style.borderLeftColor = same(r, c - 1) ? "transparent" : "";
    b.style.borderRightColor = same(r, c + 1) ? "transparent" : "";
    b.setAttribute("aria-label", `Row ${r + 1}, column ${c + 1}, ${cell ? `${cell.type} piece, pick it up` : `empty, place ${selected}`}`);
  });
  const n = piecesOn(grid).length;
  $("clear").toggleAttribute("disabled", n === 0 || !!seq);
  $("count").textContent = `${n} of 4 pieces placed`;
}

/** @param {number} r @param {number} c */
function tapCell(r, c) {
  if (seq) return;
  const cell = grid[r][c];
  if (cell) {
    const p = lift(grid, r, c);
    if (!p) return;
    record({ action: "remove", piece: p.type, rot: p.rot, row: p.row, col: p.col });
    selected = p.type;
    rots[p.type] = p.rot;
    say(`Picked up ${p.type}.`);
  } else {
    const p = placementAt(grid, /** @type {any} */ (selected), rots[selected], r, c);
    if (!p) { say(`${selected} does not fit there. Turn it or pick another spot.`); return; }
    place(grid, p, nextId++);
    record({ action: "place", piece: p.type, rot: p.rot, row: p.row, col: p.col });
    const sq = squareOn(grid);
    if (sq) {
      const isNew = !completed().has(sq.key);
      record({ action: "square", square: sq.kind, key: sq.key });
      saveGrid();
      renderAll();
      finishSquare(sq.kind, sq.key, isNew);
      return;
    } else say(`Placed ${p.type}.`);
  }
  saveGrid();
  renderAll();
}

// ---- checklist and log ----

/** @param {{ pieces: import("./squares.js").Placement[] }} item @param {boolean} done */
function thumb(item, done) {
  const g = emptyGrid();
  item.pieces.forEach((p, i) => place(g, p, i + 1));
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "-0.1 -0.1 4.2 4.2");
  svg.setAttribute("aria-hidden", "true");
  for (let r = 0; r < SIZE; r++) for (let c = 0; c < SIZE; c++) {
    const cell = /** @type {NonNullable<typeof g[0][0]>} */ (g[r][c]);
    const rect = document.createElementNS(NS, "rect");
    rect.setAttribute("x", String(c)); rect.setAttribute("y", String(r));
    rect.setAttribute("width", "1"); rect.setAttribute("height", "1");
    rect.setAttribute("class", done ? "t-" + cell.type : "todo");
    svg.append(rect);
    const edge = (/** @type {number} */ x1, /** @type {number} */ y1, /** @type {number} */ x2, /** @type {number} */ y2) => {
      const l = document.createElementNS(NS, "line");
      l.setAttribute("x1", String(x1)); l.setAttribute("y1", String(y1)); l.setAttribute("x2", String(x2)); l.setAttribute("y2", String(y2));
      svg.append(l);
    };
    if (g[r][c + 1]?.id !== cell.id) edge(c + 1, r, c + 1, r + 1);
    if (g[r + 1]?.[c]?.id !== cell.id) edge(c, r + 1, c + 1, r + 1);
    if (c === 0) edge(0, r, 0, r + 1);
    if (r === 0) edge(c, 0, c + 1, 0);
  }
  return svg;
}

function renderChecklist() {
  const done = completed();
  const el = $("checklist");
  el.textContent = "";
  for (const kind of /** @type {const} */ (["mono", "multi"])) {
    const items = CHECKLIST.filter((s) => s.kind === kind);
    const have = items.filter((s) => done.has(s.key)).length;
    const h = document.createElement("h3");
    h.textContent = `${kind === "mono" ? "Mono squares" : "Multi squares"}: ${have} of ${items.length}`;
    el.append(h);
    const ul = document.createElement("ul");
    ul.className = "sheet";
    for (const s of items) {
      const d = done.get(s.key);
      if ((filter === "done" && !d) || (filter === "todo" && d)) continue;
      const li = document.createElement("li");
      li.className = d ? "got" : "";
      li.append(thumb(s, !!d));
      const label = s.pieces.map((p) => `${p.type}${p.rot + 1}`).join(" ");
      li.title = `${label}${d ? `, first made ${new Date(d.first).toLocaleString()}, ${d.times} time${d.times === 1 ? "" : "s"}` : ", not yet made"}`;
      ul.append(li);
    }
    el.append(ul);
  }
  const have = CHECKLIST.filter((s) => done.has(s.key)).length;
  $("total").textContent = `${have} of ${CHECKLIST.length} squares made`;
  $("open-checklist").textContent = `Checklist: ${have} of ${CHECKLIST.length}`;
}

function renderLog() {
  const ol = $("log");
  ol.textContent = "";
  const shown = showAllLog ? log.length : Math.min(log.length, 50);
  for (let i = log.length - 1; i >= log.length - shown; i--) {
    const e = log[i];
    const li = document.createElement("li");
    const t = document.createElement("time");
    t.dateTime = new Date(e.t).toISOString();
    t.textContent = new Date(e.t).toLocaleTimeString();
    li.append(t, " ", describe(e));
    ol.append(li);
  }
  $("log-empty").hidden = log.length > 0;
  const more = $("log-more");
  more.hidden = log.length <= 50;
  more.textContent = showAllLog ? "Show latest 50" : `Show all ${log.length} moves`;
  $("log-count").textContent = `${log.length} move${log.length === 1 ? "" : "s"}`;
}

function renderAll() {
  renderPalette();
  renderGrid();
  renderChecklist();
  renderLog();
  renderBackup();
}

// ---- finished square ----

/** @param {"mono" | "multi"} kind @param {string} key @param {boolean} isNew */
function finishSquare(kind, key, isNew) {
  seq = { kind, phase: "morph" };
  say(`A ${kind} square.`);
  renderGrid();
  showToast(kind, key, isNew);
  // The colors turn gold or silver with the pieces still showing, then the pieces merge into one block, then it clears.
  timers.push(setTimeout(() => { if (seq) { seq.phase = "meld"; renderGrid(); } }, MORPH_MS));
  timers.push(setTimeout(() => { if (seq) { seq.phase = "hold"; renderGrid(); } }, MORPH_MS + MELD_MS));
  timers.push(setTimeout(clearSquare, MORPH_MS + MELD_MS + HOLD_MS));
}

function clearSquare() {
  for (const t of timers) clearTimeout(t);
  timers = [];
  const n = piecesOn(grid).length;
  grid = emptyGrid();
  if (n) record({ action: "clear", count: n });
  seq = null;
  saveGrid();
  say("Square cleared. Build the next one.");
  renderAll();
}

/** @param {"mono" | "multi"} kind @param {string} key @param {boolean} isNew */
function showToast(kind, key, isNew) {
  const item = CHECKLIST.find((s) => s.key === key);
  const done = completed().get(key);
  const have = CHECKLIST.filter((s) => completed().has(s.key)).length;
  const toast = /** @type {HTMLDialogElement} */ ($("toast"));
  $("toast-title").textContent = `${kind === "mono" ? "Mono" : "Multi"} square complete`;
  const body = $("toast-body");
  body.textContent = "";
  if (item) {
    const wrap = document.createElement("div");
    wrap.className = "toast-thumb sheet";
    wrap.append(thumb(item, true));
    body.append(wrap);
  }
  const text = document.createElement("div");
  const line = (/** @type {string} */ t) => { const p = document.createElement("p"); p.textContent = t; text.append(p); };
  line(isNew ? "New on the checklist." : `Already on the checklist: made ${done?.times ?? 1} times.`);
  line(`${have} of ${CHECKLIST.length} squares made, ${CHECKLIST.filter((s) => s.kind === kind && completed().has(s.key)).length} of ${CHECKLIST.filter((s) => s.kind === kind).length} ${kind}.`);
  if (item) {
    const ul = document.createElement("ul");
    for (const p of item.pieces) {
      const li = document.createElement("li");
      const n = orientationCount(p.type);
      li.textContent = `${p.type}${n > 1 ? `, turn ${p.rot + 1} of ${n}` : ""}, top left at row ${p.row + 1}, column ${p.col + 1}`;
      ul.append(li);
    }
    text.append(ul);
  }
  body.append(text);
  clearTimeout(toastTimer);
  if (!toast.open) toast.show();
  toastTimer = setTimeout(() => toast.close(), TOAST_MS);
}

// ---- backup ----

function renderBackup() {
  const now = Date.now();
  const last = read("lastBackupAt");
  $("last-backup").textContent = `Last backup: ${backupLastText(last, now)}`;
  $("banner").hidden = !backupDue({ hasData: log.length > 0, lastBackupAt: last, remindAfter: read("remindAfter"), now });
  /** @type {HTMLInputElement} */ ($("device-label")).value = device.label;
  $("device-code").textContent = device.id.slice(0, 6);
}

async function exportBackup() {
  const now = new Date();
  const text = JSON.stringify({
    app: APP, schema: SCHEMA, exportedAt: now.toISOString(), device: deviceInfo(device), settings: {}, log,
  }, null, 2);
  const result = await saveBackupFile(deviceBackupName(APP, now.toISOString().slice(0, 10), device), text);
  if (result !== "cancelled") {
    write("lastBackupAt", now.toISOString());
    say("Backup saved.");
  }
  renderBackup();
}

/** @type {LogEntry[] | null} */
let pending = null;
/** @param {File} file */
async function chooseImport(file) {
  try {
    const data = JSON.parse(await file.text());
    const problem = backupProblem(data, APP, SCHEMA, { label: "square tetromino fidget" });
    if (problem) return say(problem);
    pending = cleanLog(data.log);
    $("import-text").textContent = `${pending.length} moves in ${file.name}. You have ${log.length} on this device.`;
    /** @type {HTMLDialogElement} */ ($("import-dialog")).showModal();
  } catch {
    say("That file could not be read as a backup.");
  }
}

/** @param {boolean} replace */
function finishImport(replace) {
  if (!pending) return;
  if (replace) {
    log = pending.sort((a, b) => a.t - b.t);
    say(`Replaced this device's log with ${log.length} moves.`);
  } else {
    const r = mergeById(log, pending, (inc, old) => inc.t > old.t);
    log = r.items.sort((a, b) => a.t - b.t);
    say(`Added ${r.added} moves; ${r.kept + r.replaced} were already here.`);
  }
  if (replace) write("lastBackupAt", new Date().toISOString());
  pending = null;
  saveLog();
  renderAll();
}

// ---- wiring ----

buildGrid();
$("open-checklist").addEventListener("click", () => { renderChecklist(); /** @type {HTMLDialogElement} */ ($("checklist-dialog")).showModal(); });
$("close-checklist").addEventListener("click", () => /** @type {HTMLDialogElement} */ ($("checklist-dialog")).close());
$("toast-close").addEventListener("click", () => { clearTimeout(toastTimer); /** @type {HTMLDialogElement} */ ($("toast")).close(); });
// A finished square left on the grid by an earlier visit is cleared.
if (squareOn(grid)) { const n = piecesOn(grid).length; grid = emptyGrid(); record({ action: "clear", count: n }); saveGrid(); }
$("rotate").addEventListener("click", () => { rots[selected] = turn(/** @type {any} */ (selected), rots[selected]); renderPalette(); renderGrid(); });
$("clear").addEventListener("click", () => {
  const n = piecesOn(grid).length;
  if (!n) return;
  grid = emptyGrid();
  record({ action: "clear", count: n });
  saveGrid();
  say("Grid cleared.");
  renderAll();
});
addEventListener("keydown", (e) => {
  if (e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === "r" || e.key === "R") $("rotate").click();
  const i = "1234567".indexOf(e.key);
  if (i >= 0) { selected = PIECE_TYPES[i]; renderPalette(); renderGrid(); }
});
for (const r of document.querySelectorAll('input[name="filter"]')) {
  r.addEventListener("change", () => { filter = /** @type {HTMLInputElement} */ (r).value; renderChecklist(); });
}
$("log-more").addEventListener("click", () => { showAllLog = !showAllLog; renderLog(); });
$("export").addEventListener("click", exportBackup);
$("banner-export").addEventListener("click", exportBackup);
$("banner-later").addEventListener("click", () => { write("remindAfter", backupRemindAfter(Date.now())); renderBackup(); });
$("device-label").addEventListener("change", (e) => { saveDeviceLabel(store, PREFIX, device, /** @type {HTMLInputElement} */ (e.target).value); renderBackup(); });
$("import-file").addEventListener("change", (e) => {
  const input = /** @type {HTMLInputElement} */ (e.target);
  if (input.files?.[0]) chooseImport(input.files[0]);
  input.value = "";
});
$("import-merge").addEventListener("click", () => finishImport(false));
$("import-replace").addEventListener("click", () => finishImport(true));
$("import-cancel").addEventListener("click", () => { pending = null; });
try { navigator.storage?.persist?.(); } catch { /* ignore */ }
renderAll();
