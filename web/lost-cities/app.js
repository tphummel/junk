// Lost Cities: Roll & Write vs three computer players. Rendering and input only; rules and AI are in engine.js, saving in store.js.
import {
  BOXES, BRIDGE_AT, EXPEDITIONS, PLAYERS, SHEET, accelKind, accelerate, artefactScore, autoAccelerate, availableDice, bestChoice,
  bonusScore, choose, diceScore, endTurn, exhausted, expeditionScore, isValidState, kindsFor, lastNumber, newGame, playerScore,
  rollDice, skipAccel, turnComplete, winners,
} from "./engine.js";
import {
  ago, backupDue, backupFileName, buildBackup, clearGames, loadGames, lsGet, lsSet, makeRecord, mergeGames, parseBackup,
  persist, saveGames, stats,
} from "./store.js";

const SHAPES = ["■", "●", "★", "◆", "▲", "✚"];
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
let recorded = false;
let notice = "";
/** @type {{ games: import("./store.js").GameRecord[], settings: any, name: string } | null} */
let pendingImport = null;
const settings = { name: lsGet("name") || "You" };

const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const now = () => Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const me = () => s.sheets[0];

function save() {
  s.log = s.log.slice(-40);
  lsSet("current", JSON.stringify({ s, recorded }));
}

function start() {
  s = newGame(Math.floor(Math.random() * 2 ** 31), [settings.name, ...OPPONENTS]);
  selN = selC = null;
  recorded = false;
  save();
}

function restore() {
  try {
    const saved = JSON.parse(lsGet("current") || "null");
    if (saved && isValidState(saved.s)) {
      s = saved.s;
      s.log = Array.isArray(s.log) ? s.log : [];
      recorded = !!saved.recorded;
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
      ? "Pick one number die and one colour die, then write them, or refuse."
      : s.taken
        ? `${s.names[s.active]} took two dice. Pick one number and one colour from the rest, or refuse.`
        : `${s.names[s.active]} refused, so all six dice are free. Pick one of each, or refuse.`;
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
  return `<p class="muted">Turn ${s.turn + 1}. ${esc(s.names[s.active])} rolled${s.taken ? " and took two dice" : s.done[s.active] ? " and refused" : ""}.</p>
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
  return `<div class="row">${btns}<button data-act="refuse">Refuse (shade a dice symbol)</button></div><p class="muted" aria-live="polite">${esc(hint)}</p>`;
}

function opponents() {
  return `<div class="opps">${OPPONENTS.map((_, i) => {
    const p = i + 1;
    const sh = s.sheets[p];
    const mini = sh.cols.map((col, c) => col.length ? `<span class="${CLS[c]}" title="${EXPEDITIONS[c]}: ${col.length} boxes">${col.length}</span>` : `<span class="empty">–</span>`).join("");
    return `<div class="opp ${s.active === p && !s.over ? "turn" : ""}"><b>${esc(s.names[p])}: ${playerScore(s, p)}</b><div class="mini">${mini}</div>
      <small>🏺 ${sh.artefacts} · 🎲 ${sh.dice}${exhausted(s, p) ? " · exhausted" : ""}</small></div>`;
  }).join("")}</div>`;
}

/** Bridge marker for column b on the human's sheet. @param {number} b */
function bridgeMark(b) {
  const rec = s.bridges[b];
  if (!rec) return "⚑20";
  return rec.winners.includes(0) ? "✔20" : "–";
}

function sheet() {
  const sh = me();
  const targetC = choosing() && selC !== null ? s.dice.c[selC] : -1;
  const cols = EXPEDITIONS.map((name, c) => {
    const col = sh.cols[c];
    const rows = [];
    for (let i = BOXES - 1; i >= 0; i--) {
      const box = SHEET.layout[c][i];
      const filled = i < col.length;
      const icon = box === "arrow" ? "⇧" : box === "artefact" ? "🏺" : "";
      const bridge = i === BRIDGE_AT - 1 ? ` <i class="bridge">${bridgeMark(c)}</i>` : "";
      rows.push(`<span class="box ${filled ? `${CLS[c]} full` : ""} ${box}">${filled ? col[i] : icon}${bridge}</span>`);
    }
    const circle = sh.circle[c] === "x" ? "✕2" : sh.circle[c] === "line" ? "–" : "○";
    return `<div class="col ${c === targetC ? "target" : ""}" role="group" aria-label="${name}: ${col.length} boxes, ${expeditionScore(sh, c)} points">
      <span class="head ${CLS[c]}">${SHAPES[c]}</span>${rows.join("")}<span class="foot" title="double circle / top artefact">${circle}${sh.top[c] ? "🏺" : ""}</span><small>${expeditionScore(sh, c)}</small></div>`;
  }).join("");
  /** @param {string} label @param {number} n @param {number} bridge @param {string} cls @param {number} score */
  const side = (label, n, bridge, cls, score) => {
    const rows = [];
    for (let i = BOXES - 1; i >= 0; i--) {
      rows.push(`<span class="box ${i < n ? `full ${cls}` : ""}">${i < n ? "■" : ""}${i === BRIDGE_AT - 1 ? ` <i class="bridge">${bridgeMark(bridge)}</i>` : ""}</span>`);
    }
    return `<div class="col side" role="group" aria-label="${label}: ${n} of ${BOXES}, ${score} points"><span class="head">${label === "artefacts" ? "🏺" : "🎲"}</span>${rows.join("")}<span class="foot">${n}</span><small>${score}</small></div>`;
  };
  return `<h2>Your sheet · ${playerScore(s, 0)} points</h2>
    <div class="sheet">${cols}${side("artefacts", sh.artefacts, 6, "a", artefactScore(sh))}${side("dice symbols", sh.dice, 7, "d", diceScore(sh))}</div>
    <p class="muted">Bonus bridges: ${bonusScore(sh)} points${exhausted(s, 0) ? " · you are exhausted: dice column scores 0" : ""}.</p>`;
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
  return `<section><h2>Final scores</h2><table><tr><th></th>${heads}<th class="n">Total</th></tr>${rows}</table>
    <div class="row"><button class="primary" data-act="new">New game</button></div></section>`;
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
  <p>Each turn the active player rolls three number dice (0 to 9) and three colour dice. They take one of each (or refuse). Every other player then picks one number die and one colour die from the four left in the middle (or refuses); several players may pick the same dice. Everyone writes their combination on their own sheet.</p>
  <p><b>Expeditions</b> fill from the bottom, nine boxes. The first number is at least 1; each next number must be equal or higher. A 0 reads as 10 in an expedition. A 0 can instead put an ✕ in the double circle of an expedition you haven't started: that expedition then scores double, but you can't add the ✕ later, and an ✕ on an expedition you never continue costs −100.</p>
  <p><b>⇧ Acceleration</b> boxes let you move any expedition up one box with the same number as its top (a new expedition starts at 1); chains continue if that box is also ⇧. It can't mark a double circle. <b>🏺 Artefact</b> boxes shade an artefact. With a full expedition, a number that fits (or an acceleration) claims its 🏺 once.</p>
  <p><b>Refusing</b> shades a 🎲 dice symbol. Nine shaded symbols make you exhausted: that column scores 0 (eight shaded scores 70). <b>Bridges</b>: the seventh box of a column, 🏺 or 🎲 passes a bridge worth 20 to the first player to pass it (everyone who passes it the same turn).</p>
  <p>The game ends after a turn in which every player is exhausted or all eight bridges have been passed. Expeditions score by boxes filled (three or fewer is negative), doubled by ✕. Works offline.</p></details>`;

function render() {
  const open = document.querySelector("details.settings")?.hasAttribute("open") ? " open" : "";
  root.innerHTML = `${banner()}
    <div id="status" role="status" aria-live="polite">${esc(status())}</div>
    ${opponents()}${diceRow()}${actions()}${sheet()}${lastLog()}
    ${results()}${history()}
    <details class="settings"${open}><summary>Settings</summary>
      <div class="row"><label>Your name <input id="name" value="${esc(settings.name)}" maxlength="20"></label>
      <button data-act="new">Abandon and start a new game</button></div></details>
    ${RULES}${importDialog()}`;
}

// ---- game flow ----

async function finishIfOver() {
  if (!s.over || recorded) return;
  recorded = true;
  const rec = makeRecord(s, now(), -new Date().getTimezoneOffset());
  await saveGames([rec]);
  games = mergeGames(games, [rec]);
  persist();
}

/** Play the computers' parts until the human has to act (or the game ends). */
async function drive() {
  if (busy) return;
  busy = true;
  try {
    for (;;) {
      render();
      save();
      if (s.over || s.accel[0] > 0) break;
      if (s.phase === "roll") {
        if (s.active === 0) break;
        await sleep(AI_DELAY);
        rollDice(s);
      } else if (s.phase === "active") {
        if (s.active === 0 && !s.done[0]) break;
        await sleep(AI_DELAY);
        choose(s, s.active, bestChoice(s, s.active));
        autoAccelerate(s, s.active);
      } else {
        if (s.active !== 0 && !s.done[0]) break;
        if (!turnComplete(s)) {
          await sleep(AI_DELAY);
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
    busy = false;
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
  const text = JSON.stringify(buildBackup(games, { name: settings.name }, now()), null, 2);
  const name = backupFileName(now());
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
    choose(s, 0, { n: selN, c: selC, kind });
    selN = selC = null;
    drive();
  } else if (act === "refuse" && ready && choosing()) {
    choose(s, 0, "refuse");
    selN = selC = null;
    drive();
  } else if (act === "accel" && ready && s.accel[0] > 0 && accelKind(s, 0, i)) {
    accelerate(s, 0, i);
    drive();
  } else if (act === "skipaccel" && ready && s.accel[0] > 0) {
    skipAccel(s, 0);
    drive();
  } else if (act === "new") {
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
  if (el.id === "name") {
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
