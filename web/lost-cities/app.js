// Lost Cities vs three computer players. Rendering and input only; rules and AI are in engine.js, saving in store.js.
import {
  COLORS, PLAYERS, canPlay, cardColor, cardLabel, cardName, cardValue, computerTurn, discardCard, drawDeck, drawDiscard,
  drawableDiscards, expeditionScores, isValidState, newGame, playCard, playerScore, winners,
} from "./engine.js";
import {
  ago, backupDue, backupFileName, buildBackup, clearGames, loadGames, lsGet, lsSet, makeRecord, mergeGames, parseBackup,
  persist, saveGames, stats,
} from "./store.js";

const SHAPES = ["★", "●", "▲", "◆", "■"];
const CLS = ["y", "w", "b", "g", "r"];
const OPPONENTS = ["Ava", "Ben", "Cy"];
const AI_DELAY = 700;
const root = /** @type {HTMLElement} */ (document.getElementById("app"));

/** @type {import("./engine.js").State} */
let s;
/** @type {import("./store.js").GameRecord[]} */
let games = [];
/** @type {number | null} */
let selected = null;
let log = /** @type {string[]} */ ([]);
let busy = false;
let recorded = false;
let notice = "";
/** @type {{ games: import("./store.js").GameRecord[], settings: any, name: string } | null} */
let pendingImport = null;
const settings = { name: lsGet("name") || "You" };

const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const now = () => Date.now();

function save() {
  lsSet("current", JSON.stringify({ s, log, recorded }));
}

function start() {
  const seed = Math.floor(Math.random() * 2 ** 31);
  s = newGame(seed, [settings.name, ...OPPONENTS]);
  log = [];
  selected = null;
  recorded = false;
  save();
}

function restore() {
  try {
    const saved = JSON.parse(lsGet("current") || "null");
    if (saved && isValidState(saved.s)) {
      s = saved.s;
      log = Array.isArray(saved.log) ? saved.log.slice(-30) : [];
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

const card = (c, extra = "") => `<span class="card ${CLS[cardColor(c)]} ${extra}" aria-label="${cardName(c)}">${SHAPES[cardColor(c)]}${cardLabel(c)}</span>`;

function status() {
  if (s.over) {
    const w = winners(s).map((p) => s.names[p]);
    return `Game over. ${w.length === 1 ? `${w[0]} wins` : `Tie: ${w.join(", ")}`}.`;
  }
  if (s.turn !== 0) return `${s.names[s.turn]} is thinking…`;
  if (s.phase === "draw") return "Draw a card: the deck, or a discard pile (not the one you just discarded to).";
  return selected === null ? "Your turn: pick a card from your hand." : `Selected ${cardName(selected)}: play it to your expedition or discard it.`;
}

function opponents() {
  return `<div class="opps">${OPPONENTS.map((_, i) => {
    const p = i + 1;
    const mini = COLORS.map((_, c) => {
      const pile = s.exp[p][c];
      return pile.length ? `<span class="${CLS[c]}" title="${COLORS[c]}: ${pile.length} cards">${SHAPES[c]}${cardValue(pile[pile.length - 1]) || "🤝"}</span>` : `<span class="empty">–</span>`;
    }).join("");
    return `<div class="opp ${s.turn === p && !s.over ? "turn" : ""}"><b>${esc(s.names[p])}: ${playerScore(s, p)}</b>${mini}</div>`;
  }).join("")}</div>`;
}

function piles() {
  const myDraw = !s.over && s.turn === 0 && s.phase === "draw";
  const canDraw = drawableDiscards(s, 0);
  const deckBtn = `<button class="pile deck" data-act="deck" ${myDraw && s.deck.length ? "" : "disabled"} aria-label="Draw from the deck, ${s.deck.length} cards left">🂠<small>${s.deck.length}</small></button>`;
  const pileBtns = COLORS.map((_, c) => {
    const top = s.disc[c].at(-1);
    const act = myDraw ? canDraw.includes(c) : !s.over && s.turn === 0 && s.phase === "play" && selected !== null && cardColor(selected) === c;
    return `<button class="pile ${top === undefined ? "" : CLS[c]}" data-act="pile" data-c="${c}" ${act ? "" : "disabled"} aria-label="${COLORS[c]} discard pile, ${s.disc[c].length} cards${top === undefined ? "" : `, top ${cardName(top)}`}">${top === undefined ? SHAPES[c] : cardLabel(top) + SHAPES[c]}<small>${s.disc[c].length}</small></button>`;
  });
  return `<div class="table"><div class="head muted">Deck and discard piles</div>${deckBtn}${pileBtns.join("")}</div>`;
}

function expeditions() {
  const scores = expeditionScores(s, 0);
  const cols = COLORS.map((_, c) => {
    const pile = s.exp[0][c];
    const target = !s.over && s.turn === 0 && s.phase === "play" && selected !== null && cardColor(selected) === c && canPlay(s, 0, selected);
    return `<button class="col ${target ? "target" : ""}" data-act="expedition" data-c="${c}" ${target ? "" : "disabled"} aria-label="Your ${COLORS[c]} expedition, ${pile.length} cards, ${scores[c]} points">${pile.map((x) => card(x, "")).join("")}<small>${pile.length ? scores[c] : SHAPES[c]}</small></button>`;
  });
  return `<div class="table"><div class="head muted">Your expeditions · ${playerScore(s, 0)} points</div><span></span>${cols.join("")}</div>`;
}

function hand() {
  const mine = s.turn === 0 && s.phase === "play" && !s.over;
  const cards = s.hands[0].map((c) => `<button class="cardbtn ${CLS[cardColor(c)]} ${selected === c ? "sel" : ""} ${canPlay(s, 0, c) ? "legal" : ""}" data-act="sel" data-card="${c}" aria-pressed="${selected === c}" aria-label="${cardName(c)}${canPlay(s, 0, c) ? ", can be played" : ""}">${SHAPES[cardColor(c)]}${cardLabel(c)}</button>`).join("");
  const sel = selected !== null && mine;
  return `<h2>Your hand</h2><div class="hand">${cards}</div>
    <div class="row"><button class="primary" data-act="play" ${sel && canPlay(s, 0, selected) ? "" : "disabled"}>Play to expedition</button>
    <button data-act="discard" ${sel ? "" : "disabled"}>Discard</button></div>`;
}

function results() {
  if (!s.over) return "";
  const w = winners(s);
  const rows = s.names.map((name, p) => {
    const e = expeditionScores(s, p);
    return `<tr class="${w.includes(p) ? "winner" : ""}"><td>${esc(name)}${w.includes(p) ? " 🏆" : ""}</td>${e.map((v, c) => `<td class="n ${s.exp[p][c].length ? "" : "muted"}">${s.exp[p][c].length ? v : "–"}</td>`).join("")}<td class="n">${playerScore(s, p)}</td></tr>`;
  }).join("");
  return `<section><h2>Final scores</h2><table><tr><th></th>${SHAPES.map((x, c) => `<th class="n" aria-label="${COLORS[c]}">${x}</th>`).join("")}<th class="n">Total</th></tr>${rows}</table>
    <p class="muted">Each started expedition scores (sum of numbers − 20) × (1 + handshakes), plus 20 for 8 or more cards.</p>
    <div class="row"><button class="primary" data-act="new">New game</button></div></section>`;
}

function history() {
  const st = stats(games);
  const rows = [...games].reverse().slice(0, 10).map((g) => {
    const d = new Date(g.at);
    return `<tr class="${g.winners.includes(0) ? "winner" : ""}"><td>${d.toLocaleDateString()}</td><td class="n">${g.players[0].score}</td><td class="n">${g.players.slice(1).map((p) => p.score).join(" / ")}</td><td>${g.winners.includes(0) ? "won" : esc(g.winners.map((i) => g.players[i].name).join(", "))}</td></tr>`;
  }).join("");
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
  <p>Four players, 60 cards: five colors, each with three handshakes 🤝 and the numbers 2 to 10. Everyone has their own expeditions; the deck and the five discard piles are shared.</p>
  <p>On your turn, play or discard one card, then draw one. Cards in an expedition must go up in order (handshakes first, then numbers, equal not allowed). A discard goes face up on its color's pile. Draw from the deck or take the top of a pile, but not the pile you just discarded to. The game ends the moment the last card is drawn.</p>
  <p>Each started expedition costs 20: score (sum of numbers − 20) × (1 + handshakes), plus 20 if it has 8 or more cards. Unstarted expeditions score 0. Colors also have shapes: ★ yellow, ● white, ▲ blue, ◆ green, ■ red.</p>
  <p>Works offline. This is a four-player variant of the two-player game by Reiner Knizia.</p></details>`;

function render() {
  const open = document.querySelector("details.settings")?.hasAttribute("open") ? " open" : "";
  root.innerHTML = `${banner()}
    <div id="status" role="status" aria-live="polite">${esc(status())}</div>
    ${opponents()}${piles()}${expeditions()}${hand()}
    <ul class="log" aria-label="Recent moves">${log.slice(-6).reverse().map((l) => `<li>${esc(l)}</li>`).join("")}</ul>
    ${results()}${history()}
    <details class="settings"${open}><summary>Settings</summary>
      <div class="row"><label>Your name <input id="name" value="${esc(settings.name)}" maxlength="20"></label>
      <button data-act="new">Abandon and start a new game</button></div></details>
    ${RULES}${importDialog()}`;
}

// ---- actions ----

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function finishIfOver() {
  if (!s.over || recorded) return;
  recorded = true;
  const rec = makeRecord(s, now(), -new Date().getTimezoneOffset());
  await saveGames([rec]);
  games = mergeGames(games, [rec]);
  persist();
}

async function runComputers() {
  if (busy) return;
  busy = true;
  try {
    while (!s.over && s.turn !== 0) {
      render();
      await sleep(AI_DELAY);
      log.push(computerTurn(s, s.turn));
      save();
    }
  } finally {
    busy = false;
  }
  await finishIfOver();
  save();
  render();
}

function afterHuman() {
  selected = null;
  save();
  render();
  if (s.phase === "play") runComputers();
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
  const c = Number(el.dataset.c);
  const humanTurn = !s.over && s.turn === 0 && !busy;
  if (act === "sel" && humanTurn && s.phase === "play") {
    selected = selected === Number(el.dataset.card) ? null : Number(el.dataset.card);
    render();
  } else if (act === "play" && humanTurn && selected !== null && canPlay(s, 0, selected)) {
    playCard(s, 0, selected);
    afterHuman();
  } else if (act === "expedition" && humanTurn && selected !== null && canPlay(s, 0, selected)) {
    playCard(s, 0, selected);
    afterHuman();
  } else if (act === "discard" && humanTurn && selected !== null && s.phase === "play") {
    discardCard(s, 0, selected);
    afterHuman();
  } else if (act === "pile" && humanTurn) {
    if (s.phase === "draw" && drawableDiscards(s, 0).includes(c)) {
      drawDiscard(s, 0, c);
      afterHuman();
    } else if (s.phase === "play" && selected !== null && cardColor(selected) === c) {
      discardCard(s, 0, selected);
      afterHuman();
    }
  } else if (act === "deck" && humanTurn && s.phase === "draw" && s.deck.length) {
    drawDeck(s, 0);
    afterHuman();
  } else if (act === "new") {
    start();
    render();
  } else if (act === "export") {
    exportBackup();
  } else if (act === "remind") {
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
  render();
  if (!s.over && s.turn !== 0) runComputers();
}
init();
