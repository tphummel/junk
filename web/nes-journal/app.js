// NES journal page: one game at a time from the catalog, "do you know it?" and what you remember. Data stays in
// this browser (ADR 0011); logic and storage live in store.js.
import GAMES from "./games.js";
import {
  ago, backupDue, backupFileName, buildBackup, clearEntries, indexOfGame, loadEntries, lsGet, lsSet, makeEntry, mergeEntries,
  nextIndex, parseBackup, persist, saveEntries, stats,
} from "./store.js";

const $ = (id) => document.getElementById(id);
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const now = () => Date.now();
const pct = (n) => `${(Math.round(n * 10) / 10).toLocaleString()}%`;

/** @type {import("./store.js").Entry[]} */
let entries = [];
/** @type {{ entries: import("./store.js").Entry[], settings: { start?: number }, name: string } | null} */
let pendingImport = null;
let notice = "";

// Where to start in the catalog before anything is logged; chosen once, at random, and kept in the backup settings.
const saved = lsGet("start");
let start = saved === null || saved === "" ? NaN : Number(saved);
if (!Number.isInteger(start) || start < 0 || start >= GAMES.length) {
  start = Math.floor(Math.random() * GAMES.length);
  lsSet("start", String(start));
}

function renderGame() {
  const ix = nextIndex(GAMES, entries, start);
  const box = $("game");
  if (ix === null) {
    box.innerHTML = `<p><strong>You have logged all ${GAMES.length} games.</strong></p>`;
    $("log-form").hidden = true;
    return;
  }
  $("log-form").hidden = false;
  const g = GAMES[ix];
  box.dataset.ix = String(ix);
  box.innerHTML = `
    <div class="title">${esc(g[0])}</div>
    <dl>
      <dt>Developer</dt><dd>${esc(g[1])}</dd>
      <dt>Publisher</dt><dd>${esc(g[2])}</dd>
      <dt>Release date</dt><dd>${esc(g[4])}</dd>
    </dl>`;
}

function renderSummary() {
  const s = stats(entries, GAMES.length);
  $("summary").innerHTML = `
    <div class="stat"><b>${pct(s.progress)}</b><span>progress (${s.logged} / ${s.total})</span></div>
    <div class="stat"><b>${s.known}</b><span>known${s.logged ? ` (${pct(s.knownPct)})` : ""}</span></div>
    <div class="stat"><b>${s.unknown}</b><span>unknown${s.logged ? ` (${pct(s.unknownPct)})` : ""}</span></div>
    <div class="stat"><b>${s.notes}</b><span>notes written</span></div>
    <div class="stat"><b>${s.noteChars.toLocaleString()}</b><span>note characters</span></div>`;
}

function renderHistory() {
  const rows = [...entries].reverse();
  $("history").innerHTML = rows.length
    ? `<table><thead><tr><th>#</th><th>Title</th><th>Released</th><th>Known</th></tr></thead><tbody>${rows
        .map((e, i) => `<tr><td>${entries.length - i}</td><td>${esc(e.title)}${e.notes ? `<div class="note">${esc(e.notes)}</div>` : ""}</td><td>${esc(e.released)}</td><td>${e.known ? "yes" : "no"}</td></tr>`)
        .join("")}</tbody></table>`
    : `<p class="muted">Nothing logged yet.</p>`;
}

function renderBackup() {
  const last = lsGet("lastBackupAt");
  $("backup-status").textContent = `Last backup: ${last ? `${new Date(last).toLocaleString()} (${ago(last, now())})` : "never"}.`;
  const due = backupDue({ hasData: entries.length > 0, lastBackupAt: last, remindAfter: lsGet("remindAfter"), now: now() });
  $("reminder").hidden = !due;
  if (due) $("reminder-text").textContent = `Last backup: ${ago(last, now())}. Export now.`;
  $("export").disabled = !entries.length;
  $("delete-all").disabled = !entries.length;

  const imp = $("import-panel");
  imp.hidden = !pendingImport;
  if (pendingImport) {
    const n = pendingImport.entries.length;
    $("import-text").textContent = `${n} game${n === 1 ? "" : "s"} in ${pendingImport.name}. You have ${entries.length} here. Merge adds games you have not logged and is safe to repeat. Replace deletes your ${entries.length} current game${entries.length === 1 ? "" : "s"} first.`;
  }
  const note = $("notice");
  note.textContent = notice;
  note.hidden = !notice;
}

function render() {
  renderGame();
  renderSummary();
  renderHistory();
  renderBackup();
}

async function onSave(ev) {
  ev.preventDefault();
  const ix = Number($("game").dataset.ix);
  const choice = /** @type {HTMLInputElement | null} */ (document.querySelector('input[name="known"]:checked'));
  if (!GAMES[ix] || !choice) {
    $("form-status").textContent = "Choose true or false first.";
    return;
  }
  const entry = makeEntry(GAMES[ix], choice.value === "true", $("story").value, now(), -new Date().getTimezoneOffset());
  entries = mergeEntries(entries, [entry]);
  await saveEntries([entry]);
  persist();
  $("story").value = "";
  choice.checked = false;
  $("form-status").textContent = `Saved ${entry.title}.`;
  render();
}

// ---- backup ----

function download(text, name) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function exportBackup() {
  const text = JSON.stringify(buildBackup(entries, { start }, now()), null, 2);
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
    pendingImport = null;
    return render();
  }
  pendingImport = { entries: parsed.entries, settings: parsed.settings, name: file.name };
  notice = parsed.dropped ? `${parsed.dropped} malformed entr${parsed.dropped === 1 ? "y" : "ies"} in the file will be skipped.` : "";
  render();
}

async function applyImport(replace) {
  if (!pendingImport) return;
  if (replace) {
    if (!confirm(`Delete your ${entries.length} current game${entries.length === 1 ? "" : "s"} and use this file instead? Export first if you want a copy.`)) return;
    await clearEntries();
    entries = [];
    // The imported starting point wins on replace; a merge keeps this device's.
    if (pendingImport.settings.start !== undefined && pendingImport.settings.start < GAMES.length) {
      start = pendingImport.settings.start;
      lsSet("start", String(start));
    }
  }
  // Entries for titles not in this catalog cannot be shown, so they are skipped.
  const incoming = pendingImport.entries.filter((e) => indexOfGame(GAMES, e.id) >= 0);
  await saveEntries(incoming);
  entries = mergeEntries(entries, incoming);
  if (replace) lsSet("lastBackupAt", new Date().toISOString());
  notice = `Imported ${incoming.length} game${incoming.length === 1 ? "" : "s"}.`;
  pendingImport = null;
  persist();
  render();
}

async function deleteAll() {
  if (!confirm(`Delete all ${entries.length} logged games from this browser? This cannot be undone. Export first if you want a copy.`)) return;
  await clearEntries();
  entries = [];
  notice = "All data deleted.";
  render();
}

// ---- wire up ----

$("log-form").addEventListener("submit", onSave);
$("export").addEventListener("click", exportBackup);
$("reminder-export").addEventListener("click", exportBackup);
$("reminder-later").addEventListener("click", () => {
  lsSet("remindAfter", new Date(now() + 24 * 3600 * 1000).toISOString());
  render();
});
$("import").addEventListener("click", () => $("import-file").click());
$("import-file").addEventListener("change", (e) => {
  const input = /** @type {HTMLInputElement} */ (e.target);
  const f = input.files?.[0];
  if (f) readImport(f);
  input.value = "";
});
$("merge").addEventListener("click", () => applyImport(false));
$("replace").addEventListener("click", () => applyImport(true));
$("import-cancel").addEventListener("click", () => {
  pendingImport = null;
  render();
});
$("delete-all").addEventListener("click", deleteAll);
for (const t of ["dragover", "drop"]) {
  document.body.addEventListener(t, (e) => {
    e.preventDefault();
    const f = t === "drop" ? /** @type {DragEvent} */ (e).dataTransfer?.files?.[0] : null;
    if (f) readImport(f);
  });
}

// Render once the saved entries are loaded, so the first game shown is the right one.
loadEntries().then((all) => {
  entries = all;
  if (entries.length) persist();
  render();
});
