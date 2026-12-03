// NES journal page: one game at a time from the catalog, "do you know it?" and what you remember. Data stays in this
// browser (ADR 0011). Logic is in logic.js, browser storage in storage.js, markup in index.html.
import GAMES from "./games.js";
import { TITLES, ago, backupDue, backupFileName, buildBackup, makeEntry, mergeEntries, nextIndex, parseBackup, stats } from "./logic.js";
import { clearEntries, loadEntries, lsGet, lsSet, persist, saveEntries } from "./storage.js";

const $ = (id) => document.getElementById(id);
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const pct = (n) => `${(Math.round(n * 10) / 10).toLocaleString()}%`;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
/** Show or hide an element, and set its text if given. */
const show = (id, on, text) => {
  $(id).hidden = !on;
  if (text !== undefined) $(id).textContent = text;
};

// Where to start in the catalog before anything is logged: chosen once at random, and kept in the backup settings.
const saved = Number(lsGet("start") || NaN);
const start = Number.isInteger(saved) && saved >= 0 && saved < GAMES.length ? saved : Math.floor(Math.random() * GAMES.length);
lsSet("start", String(start));

/** The page's whole state. Handlers change it through `act`, which then redraws. */
const state = {
  /** @type {import("./logic.js").Entry[]} */ entries: [],
  /** @type {{ entries: import("./logic.js").Entry[], start: number | null, name: string } | null} */ pending: null,
  notice: "",
  start,
};
/** Run a handler, then redraw. The notice lasts until the next action. @param {() => unknown} fn */
async function act(fn) {
  state.notice = "";
  await fn();
  render();
}

function render() {
  const { entries } = state;

  const ix = nextIndex(entries, state.start);
  show("game", ix !== null);
  show("log-form", ix !== null);
  show("all-done", ix === null, `You have logged all ${GAMES.length} games.`);
  if (ix !== null) {
    const g = GAMES[ix];
    $("game").dataset.ix = String(ix);
    $("g-title").textContent = g[0];
    $("g-developer").textContent = g[1];
    $("g-publisher").textContent = g[2];
    $("g-released").textContent = g[4];
  }

  const s = stats(entries);
  const of = (n, p) => (s.logged ? `${n} (${pct(p)})` : String(n));
  $("s-progress").textContent = pct(s.progress);
  $("s-progress-label").textContent = `progress (${s.logged} / ${GAMES.length})`;
  $("s-known").textContent = of(s.known, s.knownPct);
  $("s-unknown").textContent = of(s.unknown, s.unknownPct);
  $("s-notes").textContent = String(s.notes);
  $("s-chars").textContent = s.noteChars.toLocaleString();

  const rows = [...entries].reverse().map((e, i) => {
    const g = GAMES[/** @type {number} */ (TITLES.get(e.id))];
    return `<tr><td>${entries.length - i}</td><td>${esc(e.id)}${e.notes ? `<div class="note">${esc(e.notes)}</div>` : ""}</td><td>${esc(g[4])}</td><td>${e.known ? "yes" : "no"}</td></tr>`;
  });
  show("history-table", rows.length);
  show("history-empty", !rows.length);
  $("history-rows").innerHTML = rows.join("");

  const last = lsGet("lastBackupAt");
  const due = backupDue({ hasData: entries.length > 0, lastBackupAt: last, remindAfter: lsGet("remindAfter"), now: Date.now() });
  show("reminder", due);
  $("reminder-text").textContent = `Last backup: ${ago(last, Date.now())}. Export now.`;
  show("backup-status", true, `Last backup: ${last ? `${new Date(last).toLocaleString()} (${ago(last, Date.now())})` : "never"}.`);
  $("export").disabled = $("delete-all").disabled = !entries.length;

  show("import-panel", !!state.pending);
  if (state.pending) {
    const n = plural(state.pending.entries.length, "game");
    const have = plural(entries.length, "game");
    $("import-text").textContent = `${n} in ${state.pending.name}. You have ${have} here. Merge adds games you have not logged and is safe to repeat. Replace deletes your ${have} first.`;
  }
  show("notice", !!state.notice, state.notice);
}

// ---- logging a game ----

async function onSave(ev) {
  ev.preventDefault();
  const choice = /** @type {HTMLInputElement | null} */ (document.querySelector('input[name="known"]:checked'));
  if (!choice) return;
  const title = GAMES[Number($("game").dataset.ix)][0];
  const entry = makeEntry(title, choice.value === "true", $("story").value, Date.now(), -new Date().getTimezoneOffset());
  state.entries = mergeEntries(state.entries, [entry]);
  await saveEntries([entry]);
  persist();
  $("story").value = "";
  choice.checked = false;
  $("form-status").textContent = `Saved ${title}.`;
}

// ---- backup ----

function download(text, name) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function exportBackup() {
  const text = JSON.stringify(buildBackup(state.entries, { start: state.start }, Date.now()), null, 2);
  const name = backupFileName(Date.now());
  try {
    const file = new File([text], name, { type: "application/json" });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: name });
      lsSet("lastBackupAt", new Date().toISOString());
      state.notice = "Shared.";
      return;
    }
  } catch (e) {
    if (e?.name === "AbortError") return;
    /* otherwise fall back to a download */
  }
  download(text, name);
  lsSet("lastBackupAt", new Date().toISOString());
  state.notice = `Saved ${name}.`;
}

async function readImport(file) {
  const parsed = parseBackup(await file.text());
  state.pending = parsed.ok ? { entries: parsed.entries, start: parsed.start, name: file.name } : null;
  if (!parsed.ok) state.notice = parsed.error;
  else if (parsed.dropped) state.notice = `${plural(parsed.dropped, "entry")} in the file will be skipped.`;
}

async function applyImport(replace) {
  const imp = state.pending;
  if (!imp) return;
  if (replace) {
    if (!confirm(`Delete your ${plural(state.entries.length, "game")} and use this file instead? Export first if you want a copy.`)) return;
    await clearEntries();
    state.entries = [];
    // The file's starting point wins on replace; a merge keeps this device's.
    if (imp.start !== null) lsSet("start", String((state.start = imp.start)));
    lsSet("lastBackupAt", new Date().toISOString());
  }
  await saveEntries(imp.entries);
  state.entries = mergeEntries(state.entries, imp.entries);
  state.notice = `Imported ${plural(imp.entries.length, "game")}.`;
  state.pending = null;
  persist();
}

async function deleteAll() {
  if (!confirm(`Delete all ${plural(state.entries.length, "logged game")} from this browser? This cannot be undone. Export first if you want a copy.`)) return;
  await clearEntries();
  state.entries = [];
  state.notice = "All data deleted.";
}

// ---- wire up ----

const on = (id, type, fn) => $(id).addEventListener(type, (e) => act(() => fn(e)));
on("log-form", "submit", onSave);
on("export", "click", exportBackup);
on("reminder-export", "click", exportBackup);
on("reminder-later", "click", () => lsSet("remindAfter", new Date(Date.now() + 24 * 3600 * 1000).toISOString()));
on("merge", "click", () => applyImport(false));
on("replace", "click", () => applyImport(true));
on("import-cancel", "click", () => (state.pending = null));
on("delete-all", "click", deleteAll);
$("import").addEventListener("click", () => $("import-file").click());
on("import-file", "change", (e) => {
  const input = /** @type {HTMLInputElement} */ (e.target);
  const file = input.files?.[0];
  input.value = "";
  if (file) return readImport(file);
});
document.body.addEventListener("dragover", (e) => e.preventDefault());
document.body.addEventListener("drop", (e) => {
  e.preventDefault();
  const file = e.dataTransfer?.files?.[0];
  if (file) act(() => readImport(file));
});

// Render once the saved entries are loaded, so the first game shown is the right one.
loadEntries().then((all) => {
  state.entries = all;
  if (all.length) persist();
  render();
});
