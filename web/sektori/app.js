// Sektori page: add, edit and delete games, see them as a table like the paper sheet, and back them up. Data stays in this
// browser (ADR 0005). Parsing and the record shape are in logic.js, storage in storage.js, backups use browser-data.js.
import {
  backupAgo, backupDue, backupLastText, backupProblem, backupRemindAfter, deviceBackupName, deviceInfo, loadDevice, mergeById,
  newDeviceId, saveBackupFile, saveDeviceLabel,
} from "./browser-data.js";
import {
  APP, COUNTS, DEFAULTS, MAX_DECKS, SCHEMA, formatDuration, formatNumber, formatRun, isLater, localStart, makeRun,
  newestFirst, normalizeRun, parseClock, parseDate, summary,
} from "./logic.js";
import { PREFIX, ls, lsGet, lsSet, persist, readAll, write } from "./storage.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const pad = (n) => String(n).padStart(2, "0");
const device = loadDevice(ls, PREFIX);

/** The sheet's columns after the setup, in the order of the paper tracker. `hint` is a typing example. */
const SHEET = [
  { key: "score", label: "Score", group: "result" },
  { key: "gameTime", label: "Game time", hint: "10m 12s", group: "result" },
  { key: "worldSeq", label: "World sequence", hint: "2/5", group: "result" },
  ...COUNTS.slice(0, 7).map((c) => ({ ...c, group: "counts" })),
  { key: "travel", label: "Travel distance", decimal: true, group: "counts" },
  ...COUNTS.slice(7).map((c) => ({ ...c, group: "counts" })),
];

const state = {
  /** @type {import("./logic.js").Run[]} */ runs: [],
  /** @type {string | null} the id of the game being edited */ editId: null,
  shareClosed: false,
  /** @type {{ name: string, step: "choose" | "confirm", runs: import("./logic.js").Run[] } | null} */ importing: null,
};

// ---- the form ----

function buildForm() {
  $("decks").innerHTML = Array.from({ length: MAX_DECKS }, (_, i) => `<div><label for="f-deck${i}">Deck ${i + 1}</label><input id="f-deck${i}" list="deck-names" maxlength="40"></div>`).join("");
  const field = (f) => `<div><label for="f-${f.key}">${esc(f.label)}</label><input id="f-${f.key}" inputmode="${f.key === "gameTime" || f.key === "worldSeq" ? "text" : f.decimal ? "decimal" : "numeric"}"${f.hint ? ` placeholder="${esc(f.hint)}"` : ""}></div>`;
  $("result").innerHTML = SHEET.filter((f) => f.group === "result").map(field).join("");
  $("counts").innerHTML = SHEET.filter((f) => f.group === "counts").map(field).join("");
}

/** Fill the form with a game to edit, or empty it for a new one (keeping the last setup when `keepSetup`). @param {import("./logic.js").Run | null} run @param {boolean} [keepSetup] */
function fillForm(run, keepSetup = false) {
  const now = new Date();
  const when = run ? { date: localStart(run).date, time: `${pad(Math.floor(localStart(run).minutes / 60))}:${pad(localStart(run).minutes % 60)}` } : { date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`, time: `${pad(now.getHours())}:${pad(now.getMinutes())}` };
  $("f-date").value = when.date;
  $("f-time").value = when.time;
  if (run || !keepSetup) {
    const t = run ? formatRun(run) : { mode: DEFAULTS.mode, difficulty: DEFAULTS.difficulty, ship: DEFAULTS.ship, decks: [] };
    $("f-mode").value = t.mode;
    $("f-difficulty").value = t.difficulty;
    $("f-ship").value = t.ship;
    for (let i = 0; i < MAX_DECKS; i++) $(`f-deck${i}`).value = t.decks[i] ?? "";
  }
  const t = run ? formatRun(run) : {};
  for (const f of SHEET) $(`f-${f.key}`).value = t[f.key] ?? "";
  $("form-title").textContent = run ? "Edit game" : "Add a game";
  $("save").textContent = run ? "Save changes" : "Save game";
  $("cancel").hidden = $("delete").hidden = !run;
  $("form-error").hidden = true;
}

function readForm() {
  /** @type {Record<string, any>} */
  const t = {
    date: $("f-date").value, time: $("f-time").value, mode: $("f-mode").value, difficulty: $("f-difficulty").value, ship: $("f-ship").value,
    decks: Array.from({ length: MAX_DECKS }, (_, i) => $(`f-deck${i}`).value),
  };
  for (const f of SHEET) t[f.key] = $(`f-${f.key}`).value;
  return t;
}

async function onSave(ev) {
  ev.preventDefault();
  const typed = readForm();
  const date = parseDate(typed.date), minutes = parseClock(typed.time);
  // The offset is the one in force where the game was played, so a game logged later or in another place keeps its own.
  const offset = date && minutes !== null ? -new Date(date.y, date.mo - 1, date.d, Math.floor(minutes / 60), minutes % 60).getTimezoneOffset() : -new Date().getTimezoneOffset();
  const existing = state.runs.find((r) => r.id === state.editId);
  const out = makeRun(typed, { id: existing ? existing.id : newDeviceId(), now: Date.now(), offset, deviceId: existing ? existing.deviceId : device.id });
  if (!out.ok) {
    $("form-error").textContent = out.error;
    $("form-error").hidden = false;
    return;
  }
  await write([["put", out.run]]);
  persist();
  state.runs = existing ? state.runs.map((r) => (r === existing ? out.run : r)) : [...state.runs, out.run];
  state.editId = null;
  fillForm(null, true);
  $("saved").textContent = existing ? "Changes saved." : "Game saved.";
  render();
}

async function onDelete() {
  const run = state.runs.find((r) => r.id === state.editId);
  if (!run) return;
  const t = formatRun(run);
  if (!confirm(`Delete the game from ${t.date} at ${t.time} with a score of ${t.score}? This cannot be undone.`)) return;
  await write([["delete", run.id]]);
  state.runs = state.runs.filter((r) => r !== run);
  state.editId = null;
  fillForm(null, true);
  $("saved").textContent = "Game deleted.";
  render();
}

// ---- the table ----

function renderTable() {
  const runs = newestFirst(state.runs);
  $("table-wrap").hidden = $("summary").hidden = !runs.length;
  $("empty").hidden = !!runs.length;
  if (!runs.length) return;
  const s = summary(state.runs);
  $("s-games").textContent = formatNumber(s.games);
  $("s-best").textContent = formatNumber(s.best);
  $("s-average").textContent = formatNumber(s.average);
  $("s-time").textContent = s.playSeconds ? (s.playSeconds >= 3600 ? `${Math.floor(s.playSeconds / 3600)}h ${Math.floor((s.playSeconds % 3600) / 60)}m` : formatDuration(s.playSeconds)) : "none";
  $("head").innerHTML = `<tr><th class="l">Date</th><th class="l">Time</th><th class="l">Mode</th><th class="l">Difficulty</th><th class="l">Ship</th>${SHEET.map((f) => `<th>${esc(f.label)}</th>`).join("")}<th class="l">Decks</th></tr>`;
  $("rows").innerHTML = runs.map((r) => {
    const t = formatRun(r);
    return `<tr${r.id === state.editId ? ' class="editing"' : ""}><td class="l"><button type="button" data-id="${esc(r.id)}" aria-label="Edit the game from ${esc(t.date)} at ${esc(t.time)}">${esc(t.date)}</button></td><td class="l">${esc(t.time)}</td><td class="l">${esc(t.mode)}</td><td class="l">${esc(t.difficulty)}</td><td class="l">${esc(t.ship)}</td>${SHEET.map((f) => `<td>${esc(t[f.key])}</td>`).join("")}<td class="l">${esc(t.decks.join(", "))}</td></tr>`;
  }).join("");
}

/** Suggestions for the setup fields: the defaults and whatever was typed before. */
function renderChoices() {
  const list = (id, first, values) => ($(id).innerHTML = [...new Set([first, ...values].filter(Boolean))].map((v) => `<option value="${esc(v)}">`).join(""));
  list("modes", DEFAULTS.mode, state.runs.map((r) => r.mode));
  list("difficulties", DEFAULTS.difficulty, state.runs.map((r) => r.difficulty));
  list("ships", DEFAULTS.ship, state.runs.map((r) => r.ship));
  list("deck-names", "", state.runs.flatMap((r) => r.decks));
}

// ---- backup ----

function renderBackup() {
  const now = Date.now();
  const last = lsGet("lastBackupAt");
  $("last-backup").textContent = "Last backup: " + backupLastText(last, now);
  const due = backupDue({ hasData: state.runs.length > 0, lastBackupAt: last, remindAfter: lsGet("remindAfter"), now });
  $("reminder").hidden = !due;
  if (due) $("reminder-text").textContent = `Last backup: ${backupAgo(last, now)}.${state.shareClosed ? " The share sheet closed. If you saved the file, tap I saved it." : ""}`;
  $("reminder-saved").hidden = $("saved-it").hidden = !state.shareClosed;
  $("device-label").value = device.label;
  $("device-code").textContent = "Device code " + device.id.slice(0, 6);
}

function renderImport() {
  const imp = state.importing;
  $("import-panel").hidden = !imp;
  if (!imp) return;
  const counts = plural(imp.runs.length, "game");
  if (imp.step === "choose") {
    $("import-text").textContent = `${imp.name} has ${counts}. Merge adds the ones you do not have and is safe to repeat.`;
    $("import-buttons").innerHTML = `<button id="merge" type="button" class="main">Merge</button><button id="replace" type="button">Replace</button><button id="import-cancel" type="button">Cancel</button>`;
  } else {
    $("import-text").textContent = `Replace deletes the ${plural(state.runs.length, "game")} on this device and loads ${counts}.`;
    $("import-buttons").innerHTML = `<button id="export-first" type="button">Export current data first</button><button id="replace-go" type="button" class="main">Replace</button><button id="import-cancel" type="button">Cancel</button>`;
  }
}

const notice = (text) => ($("backup-notice").textContent = text);

/** Share sheet where the browser has one, else a download. `share: false` always downloads. @param {boolean} [share] */
async function exportBackup(share = true) {
  const now = new Date();
  const file = { app: APP, schema: SCHEMA, exportedAt: now.toISOString(), device: deviceInfo(device), settings: {}, runs: state.runs };
  const result = await saveBackupFile(deviceBackupName(APP, now.toISOString().slice(0, 10), device), JSON.stringify(file, null, 2), { share });
  state.shareClosed = result === "cancelled";
  if (result === "cancelled") notice("The share sheet closed. Some phones report that even after the file was saved. If you saved it, tap I saved it; otherwise use Download backup.");
  else {
    lsSet("lastBackupAt", now.toISOString());
    notice(result === "shared" ? "Backup shared." : "Backup saved.");
  }
  renderBackup();
}

async function readImport(file) {
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch {
    return notice("That file is not a backup. Choose a file exported from this page.");
  }
  const problem = backupProblem(data, APP, SCHEMA, { label: "Sektori" });
  if (problem) return notice(problem);
  if (!Array.isArray(data.runs)) return notice("That backup has no games.");
  const runs = data.runs.map(normalizeRun).filter(Boolean);
  const skipped = data.runs.length - runs.length;
  notice(skipped ? `${plural(skipped, "game")} in the file could not be read and will be skipped.` : "");
  state.importing = { name: file.name, step: "choose", runs };
  renderImport();
}

async function doMerge() {
  const merged = mergeById(state.runs, state.importing.runs, isLater);
  await write(merged.items.filter((r) => state.importing.runs.includes(r)).map((r) => ["put", r]));
  state.runs = merged.items;
  notice(`Merged: ${merged.added} new, ${merged.replaced} updated.`);
  state.importing = null;
  persist();
}

async function doReplace() {
  const { runs } = state.importing;
  await write([["clear"], ...runs.map((r) => ["put", r])]);
  state.runs = runs;
  lsSet("lastBackupAt", new Date().toISOString());
  notice(`Replaced with ${plural(runs.length, "game")}.`);
  state.importing = null;
  state.editId = null;
  fillForm(null, true);
  persist();
}

// ---- wiring ----

function render() {
  renderTable();
  renderChoices();
  renderBackup();
  renderImport();
}

buildForm();
fillForm(null);
$("game-form").addEventListener("submit", onSave);
$("game-form").addEventListener("input", () => { $("saved").textContent = ""; });
$("cancel").addEventListener("click", () => { state.editId = null; fillForm(null, true); renderTable(); });
$("delete").addEventListener("click", onDelete);
$("rows").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-id]");
  const run = b && state.runs.find((r) => r.id === b.dataset.id);
  if (!run) return;
  state.editId = run.id;
  fillForm(run);
  renderTable();
  $("log").scrollIntoView();
});
$("export").addEventListener("click", () => exportBackup());
const savedIt = () => { state.shareClosed = false; lsSet("lastBackupAt", new Date().toISOString()); notice("Backup recorded."); renderBackup(); };
$("saved-it").addEventListener("click", savedIt);
$("reminder-saved").addEventListener("click", savedIt);
$("download").addEventListener("click", () => exportBackup(false));
$("reminder-export").addEventListener("click", () => exportBackup());
$("reminder-later").addEventListener("click", () => { lsSet("remindAfter", backupRemindAfter(Date.now())); renderBackup(); });
$("import").addEventListener("click", () => $("import-file").click());
$("import-file").addEventListener("change", (e) => { const f = e.target.files[0]; if (f) readImport(f); e.target.value = ""; });
$("import-panel").addEventListener("click", async (e) => {
  const id = e.target.id;
  if (id === "merge") await doMerge();
  else if (id === "replace") { state.importing.step = "confirm"; renderImport(); return; }
  else if (id === "replace-go") await doReplace();
  else if (id === "export-first") { await exportBackup(false); return; }
  else if (id === "import-cancel") state.importing = null;
  else return;
  render();
});
addEventListener("dragover", (e) => e.preventDefault());
addEventListener("drop", (e) => { e.preventDefault(); const f = e.dataTransfer?.files?.[0]; if (f) readImport(f); });
$("device-label").addEventListener("change", (e) => { saveDeviceLabel(ls, PREFIX, device, e.target.value); renderBackup(); });

readAll().then((all) => {
  state.runs = all.map(normalizeRun).filter(Boolean);
  if (state.runs.length) persist();
  render();
});
