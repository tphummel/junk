// Lost Cities: Roll & Write vs three computer players. Rendering and input only; rules and AI are in engine.js, saving in store.js.
import {
  BOXES, BRIDGE_AT, EXPEDITIONS, PLAYERS, SHEET, accelKind, accelerate, artefactScore, autoAccelerate, availableDice, bestChoice,
  bonusScore, choose, diceScore, endTurn, exhausted, expeditionScore, isValidState, kindsFor, lastNumber, newGame, playerScore,
  rollDice, skipAccel, turnComplete, winners,
} from "./engine.js";
import { loadDevice, saveDeviceLabel, DEVICE_LABEL_MAX } from "./device.js";
import {
  ago, backupDue, backupFileName, buildBackup, clearGames, loadGames, lsGet, lsSet, makeRecord, mergeGames, parseBackup,
  persist, saveGames, stats,
} from "./store.js";

const SHAPES = ["♥", "●", "■", "▲", "✚", "✶"];
const CLS = ["r", "o", "y", "g", "b", "p"];
const OPPONENTS = ["Ava", "Ben", "Cy"];
const AI_DELAY = 800;
const root = /** @type {HTMLElement} */ (document.getElementById("app"));

/** @type {import("./engine.js").State} */
let s;
/** @type {import("./store.js").GameRecord[]} */
let games = [];
/** Selected number die and colour die (indices into s.dice). @type {number | null} */
let selN = null;
/** @type {number | null} */
let selC = null;
let busy = false;
/** Bumped to cancel a computer turn already in progress (undo, new game). */
let runId = 0;
/** JSON snapshots of the game taken just before each of the human's choices, newest last. @type {string[]} */
let undoStack = [];
const UNDO_LIMIT = 30;
let recorded = false;
let notice = "";
/** @type {{ games: import("./store.js").GameRecord[], settings: any, name: string } | null} */
let pendingImport = null;
const settings = { name: lsGet("name") || "You" };
const store = (() => {
  try {
    return localStorage;
  } catch {
    return null;
  }
})();
/** This device: a random id made on first use and an optional label, kept on this device only. */
const device = loadDevice(store, "lost-cities:");

const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const now = () => Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const me = () => s.sheets[0];

function save() {
  s.log = s.log.slice(-40);
  lsSet("current", JSON.stringify({ s, recorded, undo: undoStack }));
}

/** Remember the game as it is now, so the next choice can be undone. */
function snapshot() {
  undoStack.push(JSON.stringify(s));
  if (undoStack.length > UNDO_LIMIT) undoStack.shift();
}

function start() {
  s = newGame(Math.floor(Math.random() * 2 ** 31), [settings.name, ...OPPONENTS]);
  selN = selC = null;
  recorded = false;
  undoStack = [];
  runId++;
  busy = false;
  save();
}

function restore() {
  try {
    const saved = JSON.parse(lsGet("current") || "null");
    if (saved && isValidState(saved.s)) {
      s = saved.s;
      s.log = Array.isArray(s.log) ? s.log : [];
      recorded = !!saved.recorded;
      undoStack = Array.isArray(saved.undo) ? saved.undo.filter((x) => typeof x === "string").slice(-UNDO_LIMIT) : [];
      s.names[0] = settings.name;
      return true;
    }
  } catch {
    /* fall through to a new game */
  }
  return false;
}

// ---- rendering ----

/** Is the human being asked to choose dice right now? */
function choosing() {
  if (s.over || s.done[0] || s.accel[0] > 0) return false;
  return (s.phase === "active" && s.active === 0) || (s.phase === "others" && s.active !== 0);
}

const selKinds = () => (choosing() && selN !== null && selC !== null ? kindsFor(me(), s.dice.n[selN], s.dice.c[selC]) : []);

function status() {
  if (s.over) {
    const w = winners(s).map((p) => s.names[p]);
    return `Game over. ${w.length === 1 ? `${w[0]} wins` : `Tie: ${w.join(", ")}`}.`;
  }
  if (s.accel[0] > 0) return `Acceleration! Pick an expedition to move up one box (${s.accel[0]} to use), or skip.`;
  if (s.phase === "roll") return s.active === 0 ? "Your roll: roll all six dice." : `${s.names[s.active]} is rolling…`;
  if (choosing()) {
    return s.active === 0
      ? "Pick one number die and one colour die, then write them, or scratch."
      : s.taken
        ? `${s.names[s.active]} took two dice. Pick one number and one colour from the rest, or scratch.`
        : `${s.names[s.active]} scratched, so all six dice are free. Pick one of each, or scratch.`;
  }
  return "Waiting for the others…";
}

function diceRow() {
  if (s.phase === "roll") return `<p class="muted">Turn ${s.turn + 1}.${s.over ? "" : ` ${esc(s.names[s.active])} rolls.`}</p>`;
  const av = choosing() ? availableDice(s, 0) : { n: [], c: [] };
  const t = s.taken;
  const nBtn = s.dice.n.map((v, i) => {
    const isTaken = !!t && t.n === i;
    return `<button class="die d10 ${selN === i ? "sel" : ""} ${isTaken ? "taken" : ""}" data-act="dn" data-i="${i}" ${av.n.includes(i) ? "" : "disabled"} aria-pressed="${selN === i}" aria-label="number ${v}${v === 0 ? " (reads as 10, or doubles)" : ""}${isTaken ? ", taken" : ""}">${v}</button>`;
  }).join("");
  const cBtn = s.dice.c.map((v, i) => {
    const isTaken = !!t && t.c === i;
    return `<button class="die d6 ${CLS[v]} ${selC === i ? "sel" : ""} ${isTaken ? "taken" : ""}" data-act="dc" data-i="${i}" ${av.c.includes(i) ? "" : "disabled"} aria-pressed="${selC === i}" aria-label="${EXPEDITIONS[v]}${isTaken ? ", taken" : ""}">${SHAPES[v]}</button>`;
  }).join("");
  return `<p class="muted">Turn ${s.turn + 1}. ${esc(s.names[s.active])} rolled${s.taken ? " and took two dice" : s.done[s.active] ? " and scratched" : ""}.</p>
    <div class="dice" aria-label="Number dice">${nBtn}</div><div class="dice" aria-label="Colour dice">${cBtn}</div>`;
}

function actions() {
  if (s.over) return "";
  if (s.accel[0] > 0) {
    const btns = EXPEDITIONS.map((name, c) => {
      const k = accelKind(s, 0, c);
      const label = !k ? "full" : k === "top" ? "🏺" : lastNumber(me(), c) || 1;
      return `<button class="die d6 ${CLS[c]}" data-act="accel" data-i="${c}" ${k ? "" : "disabled"} aria-label="accelerate ${name}">${SHAPES[c]}<small>${label}</small></button>`;
    }).join("");
    return `<div class="dice small">${btns}</div><div class="row"><button data-act="skipaccel">Skip acceleration</button></div>`;
  }
  if (s.phase === "roll" && s.active === 0) return `<div class="row"><button class="primary big" data-act="roll">🎲 Roll the dice</button></div>`;
  if (!choosing()) return "";
  const kinds = selKinds();
  const v = selN === null ? 0 : s.dice.n[selN];
  const c = selC === null ? 0 : s.dice.c[selC];
  const label = { write: `Write ${v === 0 ? 10 : v} in ${EXPEDITIONS[c]}`, double: `Double ${EXPEDITIONS[c]} (✕)`, top: `Claim ${EXPEDITIONS[c]} artefact` };
  const hint = selN !== null && selC !== null && !kinds.length
    ? `That doesn't fit: ${EXPEDITIONS[c]} is at ${lastNumber(me(), c)}, and a number must be equal or higher.` : "";
  const btns = kinds.map((k) => `<button class="primary" data-act="play" data-kind="${k}">${label[k]}</button>`).join("");
  return `<div class="row">${btns}<button data-act="refuse">Scratch (refuse the dice)</button></div><p class="muted" aria-live="polite">${esc(hint)}</p>`;
}

function opponents() {
  return `<div class="opps">${OPPONENTS.map((_, i) => {
    const p = i + 1;
    const sh = s.sheets[p];
    const mini = sh.cols.map((col, c) => `<span class="mini-box c${c} ${col.length ? "full" : ""}" title="${EXPEDITIONS[c]}: ${col.length} of ${BOXES} boxes${sh.circle[c] === "x" ? ", doubled" : ""}">${col.length || "–"}${sh.circle[c] === "x" ? "<i>×2</i>" : ""}</span>`).join("");
    return `<div class="opp"><b>${esc(s.names[p])}: ${playerScore(s, p)}${s.active === p && !s.over ? ' <em class="roller">🎲 rolls</em>' : ""}</b><div class="mini">${mini}</div>
      <small>Pots ${sh.artefacts} · Scratches ${sh.dice}${exhausted(s, p) ? " · exhausted" : ""}</small></div>`;
  }).join("")}</div>`;
}

/** Status of bridge b as a tag on the board: open, yours, or closed. @param {number} b */
function bridgeTag(b) {
  const rec = s.bridges[b];
  if (!rec) return { text: "20", cls: "open", title: "bridge open: the first to pass gets 20" };
  if (rec.winners.includes(0)) return { text: "✔20", cls: "won", title: "you got the bonus" };
  return { text: "✕", cls: "closed", title: `closed: ${rec.winners.map((w) => s.names[w]).join(", ")} got the bonus` };
}

/** The board mirrors the printed score sheet: expeditions climb from the bottom, pots and scratches on the right. */
function sheet() {
  const sh = me();
  const targetC = choosing() && selC !== null ? s.dice.c[selC] : -1;
  const range = (f) => Array.from({ length: 6 }, (_, c) => f(c));
  const rows = [];

  // points boxes along the top: each expedition (doubled ones marked), pots, scratches, bonus
  rows.push([
    `<span></span>`,
    ...range((c) => `<span class="tot ${c === targetC ? "target" : ""}" title="${EXPEDITIONS[c]} points">${expeditionScore(sh, c)}${sh.circle[c] === "x" ? "<i>×2</i>" : ""}</span>`),
    `<span></span>`,
    `<span class="tot" title="pot points">${artefactScore(sh)}</span>`,
    `<span class="tot" title="scratch points">${diceScore(sh)}</span>`,
    `<span class="tot" title="bonus bridge points">${bonusScore(sh)}</span>`,
  ]);
  // the pot at the top of each expedition
  rows.push([
    `<span></span>`,
    ...range((c) => `<span class="box top c${c} ${sh.top[c] ? "full" : ""} ${c === targetC ? "target" : ""}" title="${EXPEDITIONS[c]} top pot${sh.top[c] ? " (claimed)" : ""}"><i class="mark">🏺</i></span>`),
    `<span></span>`, `<span></span>`, `<span></span>`, `<span></span>`,
  ]);
  const bridgeRow = () => [
    `<span class="lab">⚑</span>`,
    ...range((c) => { const g = bridgeTag(c); return `<span class="tag ${g.cls}" title="${EXPEDITIONS[c]} ${g.title}">${g.text}</span>`; }),
    `<span></span>`,
    ...[6, 7].map((b) => { const g = bridgeTag(b); return `<span class="tag ${g.cls}" title="${b === 6 ? "pots" : "scratches"} ${g.title}">${g.text}</span>`; }),
    `<span></span>`,
  ];
  // nine box rows, box 9 at the top; the bridge tags sit between box 7 and box 6, as on the sheet
  for (let i = BOXES - 1; i >= 0; i--) {
    rows.push([
      `<span class="lab">${SHEET.expedition[i + 1]}</span>`,
      ...range((c) => {
        const col = sh.cols[c];
        const box = SHEET.layout[c][i];
        const icon = box === "arrow" ? "⇧" : box === "artefact" ? "🏺" : "";
        const filled = i < col.length;
        return `<span class="box c${c} ${filled ? "full" : ""} ${i === col.length ? "next" : ""} ${box} ${c === targetC ? "target" : ""}" title="${EXPEDITIONS[c]} box ${i + 1}${box === "arrow" ? ": accelerator" : box === "artefact" ? ": pot" : ""}">${filled ? col[i] : ""}${icon ? `<i class="mark">${icon}</i>` : ""}</span>`;
      }),
      `<span></span>`,
      `<span class="box pot ${i < sh.artefacts ? "full" : ""}" title="pot ${i + 1}"><i class="mark">🏺</i></span>`,
      `<span class="box scr ${i < sh.dice ? "full" : ""}" title="scratch ${i + 1}"><i class="mark">${i < sh.dice ? "✕" : "🎲"}</i></span>`,
      `<span class="lab">${SHEET.artefacts[i + 1]}${i === BOXES - 1 ? "<small>/0</small>" : ""}</span>`,
    ]);
    if (i === BRIDGE_AT - 1) rows.push(bridgeRow());
  }
  // double circles, then the symbols and the grand total
  rows.push([
    `<span class="lab">-50</span>`,
    ...range((c) => `<span class="circle c${c} ${sh.circle[c] === "x" ? "full" : ""}" title="${EXPEDITIONS[c]} double circle${sh.circle[c] === "x" ? ": doubled" : sh.circle[c] === "line" ? ": started without doubling" : ""}">${sh.circle[c] === "x" ? "✕" : sh.circle[c] === "line" ? "–" : "○"}</span>`),
    `<span></span>`,
    `<span class="grand">${esc(s.names[0])}<b>${playerScore(s, 0)}</b></span>`,
  ]);
  rows.push([
    `<span></span>`,
    ...range((c) => `<span class="sym" aria-label="${EXPEDITIONS[c]}">${SHAPES[c]}</span>`),
    `<span></span>`,
    `<span class="sym small">pots</span>`, `<span class="sym small">scratches</span>`, `<span></span>`,
  ]);
  return `<h2>Your sheet</h2><div class="board" role="group" aria-label="Your score sheet">${rows.map((r) => r.join("")).join("")}</div>
    <p class="counts"><b>Pots</b> ${sh.artefacts} of ${BOXES} · <b>Scratches</b> ${sh.dice} of ${BOXES}${exhausted(s, 0) ? " · <b>exhausted</b> (scratch column scores 0)" : ""} · <b>Bonus</b> ${bonusScore(sh)}</p>`;
}

/** Progress toward each of the eight bonus bridges for every player, who got the bonus, and the end-of-game conditions. */
function bridgesPanel() {
  const count = (p, b) => (b < 6 ? s.sheets[p].cols[b].length : b === 6 ? s.sheets[p].artefacts : s.sheets[p].dice);
  const rows = Array.from({ length: 8 }, (_, b) => {
    const rec = s.bridges[b];
    const label = b < 6 ? `<span class="chip c${b}">${SHAPES[b]}</span> ${EXPEDITIONS[b]}` : b === 6 ? "pots 🏺" : "scratches 🎲";
    const cells = s.names.map((_, p) => {
      const n = count(p, b);
      return `<td class="n ${n >= BRIDGE_AT ? "passed" : ""}">${n >= BRIDGE_AT ? "✔" : `${n}/${BRIDGE_AT}`}</td>`;
    }).join("");
    const status = rec ? `${rec.winners.map((w) => esc(s.names[w])).join(", ")} +20${rec.winners.includes(0) ? " ✔" : ""}` : "open";
    return `<tr class="${rec ? "closed" : ""}"><td>${label}</td>${cells}<td>${status}</td></tr>`;
  }).join("");
  const passed = s.bridges.filter(Boolean).length;
  const ex = s.names.filter((_, p) => exhausted(s, p)).length;
  return `<section><h2>Bridges and end of game</h2>
    <table><tr><th>Bridge</th>${s.names.map((n) => `<th class="n">${esc(n.slice(0, 4))}</th>`).join("")}<th>Bonus</th></tr>${rows}</table>
    <p class="muted">A bridge is passed by writing the 7th box of an expedition, or shading the 7th pot or scratch. The first player to pass it gets 20, and so does anyone passing it the same turn.</p>
    <p class="counts"><b>The game ends</b> after a turn when all ${s.names.length} players are exhausted (<b>${ex}</b> so far) or all 8 bridges are passed (<b>${passed}</b> so far).</p></section>`;
}

function lastLog() {
  const lines = s.log.slice(-8).reverse();
  return lines.length ? `<ul class="log" aria-label="Recent moves">${lines.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>` : "";
}

function results() {
  if (!s.over) return "";
  const w = winners(s);
  const rows = s.names.map((name, p) => {
    const sh = s.sheets[p];
    const cells = [...EXPEDITIONS.map((_, c) => expeditionScore(sh, c)), artefactScore(sh), diceScore(sh), bonusScore(sh)];
    return `<tr class="${w.includes(p) ? "winner" : ""}"><td>${esc(name)}${w.includes(p) ? " 🏆" : ""}</td>${cells.map((v) => `<td class="n">${v}</td>`).join("")}<td class="n">${playerScore(s, p)}</td></tr>`;
  }).join("");
  const heads = [...SHAPES.map((x, c) => `<th class="n" aria-label="${EXPEDITIONS[c]}">${x}</th>`), '<th class="n" aria-label="artefacts">🏺</th>', '<th class="n" aria-label="dice symbols">🎲</th>', '<th class="n" aria-label="bonus">⚑</th>'].join("");
  return `<section><h2>Final scores</h2><table><tr><th></th>${heads}<th class="n">Total</th></tr>${rows}</table></section>`;
}

function history() {
  const st = stats(games);
  const rows = [...games].reverse().slice(0, 10).map((g) => `<tr class="${g.winners.includes(0) ? "winner" : ""}"><td>${new Date(g.at).toLocaleDateString()}</td><td class="n">${g.players[0].score}</td><td class="n">${g.players.slice(1).map((p) => p.score).join(" / ")}</td><td>${g.winners.includes(0) ? "won" : esc(g.winners.map((i) => g.players[i].name).join(", "))}</td></tr>`).join("");
  const lastBackup = lsGet("lastBackupAt");
  return `<section><h2>History</h2>
    ${games.length ? `<p>${st.games} games, ${st.wins} won, average ${st.average}, best ${st.best}</p>
    <table><tr><th>Date</th><th class="n">You</th><th class="n">Ava / Ben / Cy</th><th>Winner</th></tr>${rows}</table>` : `<p class="muted">No finished games yet. They are saved on this device only.</p>`}
    <h2>Backup</h2>
    <p class="muted">Games live in this browser. Last backup: ${lastBackup ? `${new Date(lastBackup).toLocaleString()} (${ago(lastBackup, now())})` : "never"}.</p>
    <div class="row"><button data-act="export" ${games.length ? "" : "disabled"}>Export backup</button>
    <label class="row"><span>Import</span><input type="file" accept="application/json,.json" data-act="import"></label></div>
    <div class="row"><label>This device <input id="device-label" value="${esc(device.label)}" maxlength="${DEVICE_LABEL_MAX}" placeholder="Kitchen iPad" autocomplete="off"></label></div>
    <p class="muted">Optional. It goes in the backup file and its name, so you can tell your devices apart. Device code ${device.id.slice(0, 6)}.</p>
    <p class="muted" id="notice" role="status">${esc(notice)}</p></section>`;
}

function banner() {
  if (!backupDue({ hasData: games.length > 0, lastBackupAt: lsGet("lastBackupAt"), remindAfter: lsGet("remindAfter"), now: now() })) return "";
  return `<div class="banner" role="alert">Last backup: ${ago(lsGet("lastBackupAt"), now())}. Export now.
    <div class="row"><button class="primary" data-act="export">Export</button><button data-act="remind">Remind me tomorrow</button></div></div>`;
}

function importDialog() {
  if (!pendingImport) return "";
  const n = pendingImport.games.length;
  return `<dialog id="import-dialog" open aria-label="Import backup"><p>${n} game${n === 1 ? "" : "s"} in <b>${esc(pendingImport.name)}</b>. You have ${games.length} here.</p>
    <p class="muted">Merge adds games you do not have and is safe to repeat. Replace deletes your ${games.length} current game${games.length === 1 ? "" : "s"} first.</p>
    <div class="row"><button class="primary" data-act="merge">Merge</button><button data-act="replace">Replace</button>
    <button data-act="export">Export current first</button><button data-act="cancel-import">Cancel</button></div></dialog>`;
}

const RULES = `<details><summary>How to play</summary>
  <p>Each turn the active player rolls three number dice (0 to 9) and three colour dice. They take one of each (or scratch). Every other player then picks one number die and one colour die from the four left in the middle (or scratches); several players may pick the same dice. Everyone writes their combination on their own sheet.</p>
  <p><b>Expeditions</b> fill from the bottom, nine boxes. The first number is at least 1; each next number must be equal or higher. A 0 reads as 10 in an expedition. A 0 can instead put an ✕ in the double circle of an expedition you haven't started: that expedition then scores double, but you can't add the ✕ later, and an ✕ on an expedition you never continue costs −100.</p>
  <p><b>⇧ Acceleration</b> boxes let you move any expedition up one box with the same number as its top (a new expedition starts at 1); chains continue if that box is also ⇧. It can't mark a double circle. <b>🏺 Artefact</b> boxes shade an artefact. With a full expedition, a number that fits (or an acceleration) claims its 🏺 once.</p>
  <p><b>Scratching</b> (refusing the dice) shades a 🎲 scratch box. Nine scratches make you exhausted: that column scores 0 (eight scores 70). <b>Bridges</b>: the seventh box of a column, 🏺 or 🎲 passes a bridge worth 20 to the first player to pass it (everyone who passes it the same turn).</p>
  <p>The game ends after a turn in which every player is exhausted or all eight bridges have been passed. Expeditions score by boxes filled (three or fewer is negative), doubled by ✕. Works offline.</p></details>`;

function render() {
  const open = document.querySelector("details.settings")?.hasAttribute("open") ? " open" : "";
  root.innerHTML = `${banner()}
    <div class="row"><div id="status" role="status" aria-live="polite">${esc(status())}</div>${s.over
    ? '<button class="primary" data-act="new">New game</button>'
    : undoStack.length ? '<button data-act="undo" title="Take back your last choice (and what the computers did after it)">↶ Undo turn</button>' : ""}</div>
    ${opponents()}${diceRow()}${actions()}${sheet()}${lastLog()}
    ${bridgesPanel()}${results()}${history()}
    <details class="settings"${open}><summary>Settings</summary>
      <div class="row"><label>Your name <input id="name" value="${esc(settings.name)}" maxlength="20"></label>
      <button data-act="new">Abandon and start a new game</button></div></details>
    ${RULES}${importDialog()}`;
}

// ---- game flow ----

async function finishIfOver() {
  if (!s.over || recorded) return;
  recorded = true;
  const rec = makeRecord(s, now(), -new Date().getTimezoneOffset(), device.id);
  await saveGames([rec]);
  games = mergeGames(games, [rec]);
  persist();
}

/** Play the computers' parts until the human has to act (or the game ends). */
async function drive() {
  if (busy) return;
  busy = true;
  const id = runId;
  try {
    for (;;) {
      render();
      save();
      if (s.over || s.accel[0] > 0) break;
      if (s.phase === "roll") {
        if (s.active === 0) break;
        await sleep(AI_DELAY);
        if (id !== runId) return;
        rollDice(s);
      } else if (s.phase === "active") {
        if (s.active === 0 && !s.done[0]) break;
        await sleep(AI_DELAY);
        if (id !== runId) return;
        choose(s, s.active, bestChoice(s, s.active));
        autoAccelerate(s, s.active);
      } else {
        if (s.active !== 0 && !s.done[0]) break;
        if (!turnComplete(s)) {
          await sleep(AI_DELAY);
          if (id !== runId) return;
          for (let p = 1; p < PLAYERS; p++) {
            if (!s.done[p]) choose(s, p, bestChoice(s, p));
            autoAccelerate(s, p);
          }
        }
        if (s.accel[0] > 0) continue;
        if (turnComplete(s)) {
          selN = selC = null;
          endTurn(s);
        }
      }
    }
  } finally {
    if (id === runId) busy = false;
  }
  await finishIfOver();
  save();
  render();
}

function download(text, name) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function exportBackup() {
  const text = JSON.stringify(buildBackup(games, { name: settings.name }, now(), device), null, 2);
  const name = backupFileName(now(), device);
  try {
    const file = new File([text], name, { type: "application/json" });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: name });
      lsSet("lastBackupAt", new Date().toISOString());
      notice = "Shared.";
      return render();
    }
  } catch (e) {
    if (e?.name === "AbortError") return;
    /* otherwise fall back to a download */
  }
  download(text, name);
  lsSet("lastBackupAt", new Date().toISOString());
  notice = `Saved ${name}.`;
  render();
}

async function readImport(file) {
  const parsed = parseBackup(await file.text());
  if (!parsed.ok) {
    notice = parsed.error;
    return render();
  }
  pendingImport = { games: parsed.games, settings: parsed.settings, name: file.name };
  notice = parsed.dropped ? `${parsed.dropped} malformed record(s) in the file will be skipped.` : "";
  render();
}

async function applyImport(replace) {
  if (!pendingImport) return;
  if (replace) {
    await clearGames();
    games = [];
  }
  await saveGames(pendingImport.games);
  games = mergeGames(games, pendingImport.games);
  if (replace) lsSet("lastBackupAt", new Date().toISOString());
  notice = `Imported ${pendingImport.games.length} game(s).`;
  pendingImport = null;
  persist();
  render();
}

root.addEventListener("click", (e) => {
  const el = /** @type {HTMLElement | null} */ ((/** @type {HTMLElement} */ (e.target)).closest("[data-act]"));
  if (!el || el.tagName === "INPUT") return;
  const act = el.dataset.act;
  const i = Number(el.dataset.i);
  if (act === "undo") {
    if (s.over || !undoStack.length) return;
    try {
      const prev = JSON.parse(/** @type {string} */ (undoStack.pop()));
      if (!isValidState(prev)) return;
      runId++; // cancel any computer turn in progress
      busy = false;
      s = prev;
      s.names[0] = settings.name;
      selN = selC = null;
      drive();
    } catch {
      /* a bad snapshot is dropped */
    }
    return;
  }
  const ready = !busy && !s.over;
  if (act === "roll" && ready && s.phase === "roll" && s.active === 0) {
    rollDice(s);
    drive();
  } else if (act === "dn" && ready && choosing()) {
    selN = selN === i ? null : i;
    render();
  } else if (act === "dc" && ready && choosing()) {
    selC = selC === i ? null : i;
    render();
  } else if (act === "play" && ready && choosing() && selN !== null && selC !== null) {
    const kind = /** @type {"write" | "double" | "top"} */ (el.dataset.kind);
    if (!selKinds().includes(kind)) return;
    snapshot();
    choose(s, 0, { n: selN, c: selC, kind });
    selN = selC = null;
    drive();
  } else if (act === "refuse" && ready && choosing()) {
    snapshot();
    choose(s, 0, "refuse");
    selN = selC = null;
    drive();
  } else if (act === "accel" && ready && s.accel[0] > 0 && accelKind(s, 0, i)) {
    snapshot();
    accelerate(s, 0, i);
    drive();
  } else if (act === "skipaccel" && ready && s.accel[0] > 0) {
    snapshot();
    skipAccel(s, 0);
    drive();
  } else if (act === "new") {
    if (!s.over && s.turn > 0 && !confirm("Abandon this game and start a new one?")) return;
    start();
    drive();
  } else if (act === "export") exportBackup();
  else if (act === "remind") {
    lsSet("remindAfter", new Date(now() + 24 * 3600 * 1000).toISOString());
    render();
  } else if (act === "merge") applyImport(false);
  else if (act === "replace") applyImport(true);
  else if (act === "cancel-import") {
    pendingImport = null;
    render();
  }
});

root.addEventListener("change", (e) => {
  const el = /** @type {HTMLInputElement} */ (e.target);
  if (el.id === "device-label") {
    saveDeviceLabel(store, "lost-cities:", device, el.value);
    render();
  } else if (el.id === "name") {
    settings.name = el.value.trim() || "You";
    lsSet("name", settings.name);
    s.names[0] = settings.name;
    save();
    render();
  } else if (el.dataset.act === "import" && el.files?.[0]) {
    readImport(el.files[0]);
  }
});

addEventListener("dragover", (e) => e.preventDefault());
addEventListener("drop", (e) => {
  e.preventDefault();
  const f = e.dataTransfer?.files?.[0];
  if (f) readImport(f);
});

async function init() {
  if (!restore()) start();
  render();
  games = await loadGames();
  if (games.length) persist();
  await finishIfOver();
  drive();
}
init();
