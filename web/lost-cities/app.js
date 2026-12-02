// Lost Cities dice game vs three computer players. Rendering and input only; rules and AI are in engine.js, saving in store.js.
import {
  EXPEDITIONS, PLAYERS, ROUNDS, allPicked, canPlace, chooseActive, chooseOther, expeditionScores, isValidState, newGame,
  playerScore, remainingDice, resolveRound, rollDice, submitActive, submitOther, winners,
} from "./engine.js";
import {
  ago, backupDue, backupFileName, buildBackup, clearGames, loadGames, lsGet, lsSet, makeRecord, mergeGames, parseBackup,
  persist, saveGames, stats,
} from "./store.js";

const SHAPES = ["★", "●", "▲", "◆", "■", "✚"];
const CLS = ["y", "w", "b", "g", "r", "p"];
const OPPONENTS = ["Ava", "Ben", "Cy"];
const AI_DELAY = 800;
const root = /** @type {HTMLElement} */ (document.getElementById("app"));

/** @type {import("./engine.js").State} */
let s;
/** @type {import("./store.js").GameRecord[]} */
let games = [];
/** Selected number die and expedition die (indices into s.dice). @type {number | null} */
let selN = null;
/** @type {number | null} */
let selE = null;
let busy = false;
let recorded = false;
let notice = "";
/** @type {{ games: import("./store.js").GameRecord[], settings: any, name: string } | null} */
let pendingImport = null;
const settings = { name: lsGet("name") || "You" };

const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const now = () => Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function save() {
  lsSet("current", JSON.stringify({ s, recorded }));
}

function start() {
  s = newGame(Math.floor(Math.random() * 2 ** 31), [settings.name, ...OPPONENTS]);
  selN = selE = null;
  recorded = false;
  save();
}

function restore() {
  try {
    const saved = JSON.parse(lsGet("current") || "null");
    if (saved && isValidState(saved.s)) {
      s = saved.s;
      s.lastRound = Array.isArray(s.lastRound) ? s.lastRound : [];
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

/** Which dice the human may pick from right now, or null. */
function myChoice() {
  if (s.over) return null;
  if (s.phase === "active" && s.active === 0) return { n: [0, 1, 2], e: [0, 1, 2], active: true };
  if (s.phase === "others" && s.active !== 0 && s.picks[0] === null) return { ...remainingDice(s), active: false };
  return null;
}

const selLegal = () => selN !== null && selE !== null && canPlace(s, 0, s.dice.n[selN], s.dice.e[selE]);

function status() {
  if (s.over) {
    const w = winners(s).map((p) => s.names[p]);
    return `Game over. ${w.length === 1 ? `${w[0]} wins` : `Tie: ${w.join(", ")}`}.`;
  }
  const who = s.active === 0 ? "You are" : `${s.names[s.active]} is`;
  if (s.phase === "roll") return s.active === 0 ? "Your roll: roll all six dice." : `${s.names[s.active]} is rolling…`;
  const c = myChoice();
  if (c && c.active) return "Pick one number die and one expedition die, then place it (or scratch).";
  if (c) return `${s.names[s.active]} took a number and an expedition. Pick one of each from the rest, or scratch.`;
  if (s.phase === "active") return `${who} choosing…`;
  return s.picks[0] === null ? "…" : "Waiting for the others…";
}

function diceRow() {
  if (s.phase === "roll") return `<p class="muted">Round ${Math.min(s.round + 1, ROUNDS)} of ${ROUNDS}. ${s.over ? "" : `${esc(s.names[s.active])} rolls.`}</p>`;
  const c = myChoice();
  const taken = s.activePick;
  const nBtn = s.dice.n.map((v, i) => {
    const isTaken = !!taken && taken.n === i;
    const can = !!c && c.n.includes(i);
    return `<button class="die d10 ${selN === i ? "sel" : ""} ${isTaken ? "taken" : ""}" data-act="dn" data-i="${i}" ${can ? "" : "disabled"} aria-pressed="${selN === i}" aria-label="number ${v}${isTaken ? ", taken" : ""}">${v}</button>`;
  }).join("");
  const eBtn = s.dice.e.map((v, i) => {
    const isTaken = !!taken && taken.e === i;
    const can = !!c && c.e.includes(i);
    return `<button class="die d6 ${CLS[v]} ${selE === i ? "sel" : ""} ${isTaken ? "taken" : ""}" data-act="de" data-i="${i}" ${can ? "" : "disabled"} aria-pressed="${selE === i}" aria-label="${EXPEDITIONS[v]} expedition${isTaken ? ", taken" : ""}">${SHAPES[v]}</button>`;
  }).join("");
  const hint = c && selN !== null && selE !== null
    ? selLegal() ? `Place ${s.dice.n[selN]} in ${EXPEDITIONS[s.dice.e[selE]]}.` : `Your ${EXPEDITIONS[s.dice.e[selE]]} expedition is already at ${s.sheets[0][s.dice.e[selE]].at(-1)}: a number must be higher.`
    : "";
  return `<p class="muted">Round ${s.round + 1} of ${ROUNDS}. ${esc(s.names[s.active])} rolled${taken ? " and chose" : ""}.</p>
    <div class="dice" aria-label="Number dice">${nBtn}</div><div class="dice" aria-label="Expedition dice">${eBtn}</div>
    <p class="muted" aria-live="polite">${esc(hint)}</p>`;
}

function actions() {
  const c = myChoice();
  if (s.phase === "roll" && !s.over && s.active === 0) return `<div class="row"><button class="primary big" data-act="roll">🎲 Roll the dice</button></div>`;
  if (!c) return "";
  const both = selN !== null && selE !== null;
  return `<div class="row"><button class="primary" data-act="place" ${selLegal() ? "" : "disabled"}>Place</button>
    <button data-act="scratch" ${c.active && !both ? "disabled" : ""}>Scratch${c.active ? " (take the dice, write nothing)" : ""}</button></div>`;
}

function opponents() {
  return `<div class="opps">${OPPONENTS.map((_, i) => {
    const p = i + 1;
    const mini = s.sheets[p].map((col, e) => col.length ? `<span class="${CLS[e]}" title="${EXPEDITIONS[e]}: ${col.join(", ")}">${col.at(-1)}</span>` : `<span class="empty">–</span>`).join("");
    return `<div class="opp ${s.active === p && !s.over ? "turn" : ""}"><b>${esc(s.names[p])}: ${playerScore(s, p)}</b><div class="mini">${mini}</div></div>`;
  }).join("")}</div>`;
}

function sheet() {
  const scores = expeditionScores(s, 0);
  const targetE = selE !== null && myChoice() ? s.dice.e[selE] : -1;
  const cols = EXPEDITIONS.map((name, e) => {
    const col = s.sheets[0][e];
    return `<div class="col ${e === targetE ? "target" : ""}" role="group" aria-label="Your ${name} expedition: ${col.length ? col.join(", ") : "empty"}, ${scores[e]} points">
      <span class="head ${CLS[e]}">${SHAPES[e]}</span>${col.map((n) => `<span class="card ${CLS[e]}">${n}</span>`).join("")}<small>${col.length ? scores[e] : "–"}</small></div>`;
  }).join("");
  return `<h2>Your sheet · ${playerScore(s, 0)} points</h2><div class="sheet">${cols}</div>`;
}

function lastRound() {
  if (!s.lastRound.length) return "";
  return `<p class="muted"><b>Last round:</b> ${s.lastRound.map((l) => `${esc(l.name)} ${esc(l.text)}`).join(" · ")}</p>`;
}

function results() {
  if (!s.over) return "";
  const w = winners(s);
  const rows = s.names.map((name, p) => {
    const e = expeditionScores(s, p);
    return `<tr class="${w.includes(p) ? "winner" : ""}"><td>${esc(name)}${w.includes(p) ? " 🏆" : ""}</td>${e.map((v, c) => `<td class="n ${s.sheets[p][c].length ? "" : "muted"}">${s.sheets[p][c].length ? v : "–"}</td>`).join("")}<td class="n">${playerScore(s, p)}</td></tr>`;
  }).join("");
  return `<section><h2>Final scores</h2><table><tr><th></th>${SHAPES.map((x, c) => `<th class="n" aria-label="${EXPEDITIONS[c]}">${x}</th>`).join("")}<th class="n">Total</th></tr>${rows}</table>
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
  <p>Each round the active player rolls three number dice (0 to 9) and three expedition dice (six expeditions, each a color and a shape: ★ yellow, ● white, ▲ blue, ◆ green, ■ red, ✚ purple). They take one number die and one expedition die. Then every other player picks one number die and one expedition die from the two of each that are left (several players may pick the same ones), or scratches. Everyone writes their number in that expedition on their own sheet.</p>
  <p>Numbers in an expedition must keep rising: a number must be higher than the last one there, so the first number leaves the most room. If a pick does not fit, scratch instead.</p>
  <p>Each started expedition scores its numbers added up, minus ${10}, plus 20 for eight or more numbers; an unstarted one scores 0. The game lasts ${ROUNDS} rounds, so everyone rolls four times. Works offline.</p></details>`;

function render() {
  const open = document.querySelector("details.settings")?.hasAttribute("open") ? " open" : "";
  root.innerHTML = `${banner()}
    <div id="status" role="status" aria-live="polite">${esc(status())}</div>
    ${opponents()}${diceRow()}${actions()}${lastRound()}${sheet()}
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
      if (s.over) break;
      if (s.phase === "roll") {
        if (s.active === 0) break;
        await sleep(AI_DELAY);
        rollDice(s);
      } else if (s.phase === "active") {
        if (s.active === 0) break;
        await sleep(AI_DELAY);
        const c = chooseActive(s, s.active);
        submitActive(s, c.pick, c.scratch);
      } else {
        if (s.active !== 0 && s.picks[0] === null) break;
        await sleep(AI_DELAY);
        for (let p = 1; p < PLAYERS; p++) if (p !== s.active && s.picks[p] === null) submitOther(s, p, chooseOther(s, p));
        if (allPicked(s)) {
          resolveRound(s);
          selN = selE = null;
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

/** The human's choice, once made. @param {boolean} scratch */
function humanPick(scratch) {
  const c = myChoice();
  if (!c) return;
  if (c.active) {
    if (selN === null || selE === null || (!scratch && !selLegal())) return;
    submitActive(s, { n: selN, e: selE }, scratch);
  } else if (scratch) {
    submitOther(s, 0, "scratch");
  } else {
    if (!selLegal()) return;
    submitOther(s, 0, { n: /** @type {number} */ (selN), e: /** @type {number} */ (selE) });
  }
  selN = selE = null;
  drive();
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
  const can = myChoice() && !busy;
  if (act === "roll" && s.phase === "roll" && s.active === 0 && !s.over && !busy) {
    rollDice(s);
    drive();
  } else if (act === "dn" && can) {
    selN = selN === i ? null : i;
    render();
  } else if (act === "de" && can) {
    selE = selE === i ? null : i;
    render();
  } else if (act === "place" && can) humanPick(false);
  else if (act === "scratch" && can) humanPick(true);
  else if (act === "new") {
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
