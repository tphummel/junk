// day cards UI: one blank card per day built from your template at local midnight. Data stays in this browser (ADR 0011):
// days in IndexedDB, template and reminder state in localStorage, all keys prefixed "day-cards:".
import {
  DEFAULT_TEMPLATE, TYPES, addDays, addEntry, ago, allItems, backupDue, buildExport, cloneTemplate, exportName, getValue, isDateKey, localOffset,
  makeDay, mergeDays, move, msUntilMidnight, normalizeDay, normalizeTemplate, parseChoices, parseImport, progress, removeEntry, retemplate, setValue,
  todayKey, uid,
} from "/day-cards/logic.js";

const DAY = 86400000;
const KEY = { template: "day-cards:template", last: "day-cards:lastBackupAt", remind: "day-cards:remindAfter" };

/** @param {() => any} fn @param {any} [dflt] */
const safe = (fn, dflt = null) => { try { return fn(); } catch { return dflt; } };
const lsGet = (/** @type {string} */ k) => safe(() => localStorage.getItem(k));
const lsSet = (/** @type {string} */ k, /** @type {string} */ v) => safe(() => localStorage.setItem(k, v));
const lsNum = (/** @type {string} */ k) => { const n = Number(lsGet(k)); return n > 0 ? n : null; };

const state = {
  template: normalizeTemplate(safe(() => JSON.parse(lsGet(KEY.template) || "null"))) || cloneTemplate(DEFAULT_TEMPLATE),
  /** @type {Map<string, import("./logic.js").Day>} */ days: new Map(),
  /** @type {import("./logic.js").Day | null} */ draft: null,
  view: "day",
  today: todayKey(),
  key: todayKey(),
  dbOk: false,
  /** @type {any} */ pending: null,
  message: "",
  lastBackupAt: lsNum(KEY.last),
  remindAfter: lsNum(KEY.remind),
};

/* ---------- storage ---------- */

/** @type {IDBDatabase | null} */
let db = null;
const openDb = () => new Promise((resolve) => {
  try {
    const r = indexedDB.open("day-cards", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("days", { keyPath: "id" });
    r.onsuccess = () => resolve(r.result);
    r.onerror = r.onblocked = () => resolve(null);
  } catch { resolve(null); }
});
/** @param {IDBTransactionMode} mode @param {(s: IDBObjectStore) => IDBRequest | void} fn */
const tx = (mode, fn) => new Promise((resolve) => {
  if (!db) return resolve(null);
  try {
    const t = db.transaction("days", mode);
    const req = fn(t.objectStore("days"));
    t.oncomplete = () => resolve(req ? req.result : true);
    t.onerror = t.onabort = () => resolve(null);
  } catch { resolve(null); }
});

/** @type {Map<string, ReturnType<typeof setTimeout>>} */
const timers = new Map();
/** Save a day soon (text typing is debounced). @param {import("./logic.js").Day} day @param {boolean} [now] */
function queueSave(day, now = false) {
  clearTimeout(timers.get(day.id));
  timers.delete(day.id);
  if (now) { tx("readwrite", (s) => s.put(day)); return; }
  timers.set(day.id, setTimeout(() => { timers.delete(day.id); tx("readwrite", (s) => s.put(state.days.get(day.id) || day)); }, 300));
}
function flush() {
  for (const id of [...timers.keys()]) {
    clearTimeout(timers.get(id));
    timers.delete(id);
    const d = state.days.get(id);
    if (d) tx("readwrite", (s) => s.put(d));
  }
}

const hasData = () => [...state.days.values()].some((d) => progress(d).filled > 0);
let persistAsked = false;
function askPersist() {
  if (persistAsked || !hasData()) return;
  persistAsked = true;
  safe(() => navigator.storage.persist().catch(() => {}));
}

/* ---------- days ---------- */

const offsetNow = () => localOffset(Date.now());
/** The day on screen: stored, or a blank draft that is stored on first change. */
function currentDay() {
  const have = state.days.get(state.key);
  if (have) return have;
  if (!state.draft || state.draft.id !== state.key) state.draft = makeDay(state.key, state.template, Date.now(), offsetNow());
  return state.draft;
}
/** @param {import("./logic.js").Day} day @param {boolean} [now] */
function commit(day, now = false) {
  state.days.set(day.id, day);
  if (state.draft?.id === day.id) state.draft = null;
  queueSave(day, now);
  askPersist();
  updateProgress();
}
function ensureToday() {
  if (!state.days.has(state.today)) commit(makeDay(state.today, state.template, Date.now(), offsetNow()), true);
}

/** Midnight rollover: make today's card and follow it if that is what was on screen. */
let midnight = 0;
function tick() {
  const t = todayKey();
  if (t !== state.today) {
    const following = state.key === state.today;
    state.today = t;
    ensureToday();
    if (following) { state.key = t; state.draft = null; }
    render();
  } else ensureToday();
  clearTimeout(midnight);
  const now = Date.now();
  midnight = setTimeout(tick, msUntilMidnight(now, localOffset(now)) + 500);
}

function saveTemplate() {
  lsSet(KEY.template, JSON.stringify(state.template));
  const t = state.days.get(state.today);
  if (t) commit(retemplate(t, state.template, Date.now()));
}

/* ---------- dom helpers ---------- */

/** @param {string} tag @param {Record<string, any>} [props] @param {...any} kids */
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "class") e.className = v;
    else if (k === "value" || k === "checked") /** @type {any} */ (e)[k] = v;
    else if (v === true) e.setAttribute(k, "");
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c);
  return e;
}
const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
const fmtDay = (/** @type {string} */ key, /** @type {Intl.DateTimeFormatOptions} */ o) => new Date(key + "T00:00:00Z").toLocaleDateString([], { timeZone: "UTC", ...o });
const fmtTime = (/** @type {import("./logic.js").Entry} */ e) => new Date(e.at + e.offset * 60000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
const label = (/** @type {import("./logic.js").Item} */ i) => i.label || "(untitled)";

/* ---------- day view ---------- */

function updateProgress() {
  const bar = document.getElementById("bar");
  const txt = document.getElementById("pcount");
  if (!bar || !txt) return;
  const { filled, total } = progress(currentDay());
  /** @type {HTMLElement} */ (bar.firstElementChild).style.width = total ? `${(filled / total) * 100}%` : "0";
  txt.textContent = `${filled} of ${total} done`;
}

/** @param {import("./logic.js").Item} item */
function renderItem(item) {
  const get = () => getValue(currentDay(), item);
  const set = (/** @type {any} */ v, /** @type {boolean} */ immediate = true) => commit(setValue(currentDay(), item.id, v, Date.now()), immediate);
  const name = h("div", { class: "label" }, label(item));
  switch (item.type) {
    case "text": {
      const id = "t-" + item.id;
      return h("div", { class: "item" }, h("label", { for: id }, label(item)),
        h("textarea", { id, value: get(), oninput: (/** @type {any} */ e) => set(e.target.value, false) }));
    }
    case "checkbox":
      return h("div", { class: "item" }, h("label", { class: "check" },
        h("input", { type: "checkbox", checked: get(), onchange: (/** @type {any} */ e) => set(e.target.checked) }), label(item)));
    case "single":
      return h("div", { class: "item", role: "radiogroup", "aria-label": label(item) }, name, (item.choices || []).map((c) =>
        h("label", { class: "choice" }, h("input", {
          type: "radio", name: item.id, checked: get() === c,
          onclick: (/** @type {any} */ e) => {
            if (get() === c) { e.target.checked = false; set(""); } else set(c); // clicking the chosen one again clears it
          },
        }), c)));
    case "multi":
      return h("div", { class: "item", role: "group", "aria-label": label(item) }, name, (item.choices || []).map((c) =>
        h("label", { class: "choice" }, h("input", {
          type: "checkbox", checked: get().includes(c),
          onchange: (/** @type {any} */ e) => set(e.target.checked ? [...get().filter((/** @type {string} */ x) => x !== c), c] : get().filter((/** @type {string} */ x) => x !== c)),
        }), c)));
    case "entries": {
      const box = h("div", { class: "item" });
      const draw = () => {
        const input = h("input", { type: "text", placeholder: "Add an entry", "aria-label": "New entry for " + label(item) });
        const add = () => {
          if (!input.value.trim()) return;
          commit(addEntry(currentDay(), item, input.value, Date.now(), offsetNow()), true);
          draw();
          /** @type {HTMLElement} */ (box.querySelector("input[type=text]")).focus();
        };
        input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); add(); } });
        box.replaceChildren(name.cloneNode(true),
          ...get().map((/** @type {import("./logic.js").Entry} */ e) => h("div", { class: "entry" }, h("time", {}, fmtTime(e)), h("span", {}, e.text),
            h("button", { class: "ghost small", "aria-label": "Remove entry " + e.text, onclick: () => { commit(removeEntry(currentDay(), item, e.id, Date.now()), true); draw(); } }, "✕"))),
          h("div", { class: "row" }, input, h("button", { onclick: add }, "Add")));
      };
      draw();
      return box;
    }
    default:
      return h("div", { class: "item" }, h("details", {}, h("summary", {}, label(item)), h("pre", {}, item.text || "")));
  }
}

function backupBanner() {
  const now = Date.now();
  if (!backupDue({ hasData: hasData(), lastBackupAt: state.lastBackupAt, remindAfter: state.remindAfter, now })) return null;
  return h("div", { class: "banner" }, `Last backup: ${ago(state.lastBackupAt, now)}. Export now.`,
    h("div", { class: "row" },
      h("button", { onclick: () => exportBackup() }, "Export"),
      h("button", { class: "ghost", onclick: () => { state.remindAfter = Date.now() + DAY; lsSet(KEY.remind, String(state.remindAfter)); render(); } }, "Remind me tomorrow")));
}

function renderDay() {
  const day = currentDay();
  return [
    !state.dbOk && h("div", { class: "banner" }, "Browser storage is blocked, so cards will not be saved after you close this page."),
    backupBanner(),
    day.template.sections.map((s) => h("section", { class: "section" }, s.title && h("h2", {}, s.title), s.items.map(renderItem))),
    !allItems(day.template).length && h("p", { class: "muted" }, "This template is empty. Add sections and items under Template."),
  ];
}

/* ---------- history ---------- */

function renderHistory() {
  const days = [...state.days.values()].sort((a, b) => (a.id < b.id ? 1 : -1));
  const pick = h("input", { type: "date", id: "goto", max: state.today, value: state.key });
  return [
    h("h2", {}, "History"),
    h("div", { class: "row" }, h("label", { for: "goto", class: "muted" }, "Go to date"), pick,
      h("button", { onclick: () => { if (isDateKey(pick.value) && pick.value <= state.today) openDay(pick.value); } }, "Open")),
    h("div", { class: "list" }, days.map((d) => {
      const p = progress(d);
      return h("button", { class: "day", onclick: () => openDay(d.id) }, h("span", {}, fmtDay(d.id, { weekday: "short", year: "numeric", month: "short", day: "numeric" })), h("span", { class: "muted" }, `${p.filled}/${p.total}`));
    })),
    !days.length && h("p", { class: "muted" }, "No cards yet."),
  ];
}

/** @param {string} key */
function openDay(key) { state.key = key; state.draft = null; state.view = "day"; render(); window.scrollTo(0, 0); }

/* ---------- template editor ---------- */

function renderTemplate() {
  const t = state.template;
  const change = (/** @type {boolean} */ redraw = true) => { saveTemplate(); if (redraw) render(); };
  return [
    h("h2", {}, "Template"),
    h("p", { class: "muted" }, "Changes apply to today and every new day. Earlier days keep the layout they had, and nothing you already wrote is deleted."),
    t.sections.map((s, si) => h("section", { class: "section" },
      h("div", { class: "row" },
        h("input", { type: "text", value: s.title, "aria-label": "Section title", placeholder: "Section title", oninput: (/** @type {any} */ e) => { s.title = e.target.value; change(false); } }),
        h("button", { class: "ghost small", "aria-label": "Move section up", disabled: si === 0, onclick: () => { t.sections = move(t.sections, si, -1); change(); } }, "↑"),
        h("button", { class: "ghost small", "aria-label": "Move section down", disabled: si === t.sections.length - 1, onclick: () => { t.sections = move(t.sections, si, 1); change(); } }, "↓"),
        h("button", { class: "ghost small", "aria-label": "Delete section", onclick: () => { if (!s.items.length || confirm(`Delete "${s.title}" and its ${s.items.length} items from the template?`)) { t.sections.splice(si, 1); change(); } } }, "✕")),
      s.items.map((it, ii) => h("div", { class: "edit-item" },
        h("div", { class: "row" },
          h("input", { type: "text", value: it.label, "aria-label": "Item label", placeholder: "Item label", oninput: (/** @type {any} */ e) => { it.label = e.target.value; change(false); } }),
          h("select", { "aria-label": "Item type", onchange: (/** @type {any} */ e) => {
            it.type = e.target.value;
            if ((it.type === "single" || it.type === "multi") && !it.choices) it.choices = [];
            if (it.type === "note" && it.text == null) it.text = "";
            change();
          } }, Object.entries(TYPES).map(([v, n]) => h("option", { value: v, selected: v === it.type }, n)))),
        (it.type === "single" || it.type === "multi") && h("textarea", { "aria-label": "Choices, one per line", placeholder: "Choices, one per line", value: (it.choices || []).join("\n"),
          oninput: (/** @type {any} */ e) => { it.choices = parseChoices(e.target.value); change(false); } }),
        it.type === "note" && h("textarea", { "aria-label": "Reference text", placeholder: "Reference text shown on every day", value: it.text || "",
          oninput: (/** @type {any} */ e) => { it.text = e.target.value; change(false); } }),
        h("div", { class: "row" },
          h("button", { class: "ghost small", "aria-label": "Move item up", disabled: ii === 0, onclick: () => { s.items = move(s.items, ii, -1); change(); } }, "↑"),
          h("button", { class: "ghost small", "aria-label": "Move item down", disabled: ii === s.items.length - 1, onclick: () => { s.items = move(s.items, ii, 1); change(); } }, "↓"),
          h("button", { class: "ghost small", onclick: () => { s.items.splice(ii, 1); change(); } }, "Remove item")))),
      h("button", { class: "ghost small", style: "margin-top:.75rem", onclick: () => { s.items.push({ id: uid(), type: "text", label: "" }); change(); } }, "+ Add item"))),
    h("div", { class: "row" },
      h("button", { onclick: () => { t.sections.push({ id: uid(), title: "", items: [] }); change(); } }, "+ Add section"),
      h("button", { class: "ghost", onclick: () => { if (confirm("Replace your template with the starting one?")) { state.template = cloneTemplate(DEFAULT_TEMPLATE); change(); } } }, "Reset to starting template")),
  ];
}

/* ---------- backup ---------- */

function setLastBackup() { state.lastBackupAt = Date.now(); lsSet(KEY.last, String(state.lastBackupAt)); }
function backupFile() {
  const now = Date.now();
  const json = JSON.stringify(buildExport(state.template, mergeDays([...state.days.values()], []), now), null, 2);
  return new File([json], exportName(now), { type: "application/json" });
}
function exportBackup() {
  const file = backupFile();
  const a = h("a", { href: URL.createObjectURL(file), download: file.name });
  document.body.append(a);
  a.click();
  a.remove();
  setLastBackup();
  state.message = `Exported ${file.name}.`;
  render();
}
async function shareBackup() {
  try { await navigator.share({ files: [backupFile()], title: "day cards backup" }); setLastBackup(); state.message = "Shared the backup."; } catch { return; }
  render();
}
/** @param {File} file */
async function readImport(file) {
  state.message = "";
  state.pending = null;
  const r = parseImport(await file.text());
  if (!r.ok) state.message = r.error;
  else state.pending = { ...r, name: file.name };
  render();
}
/** @param {"merge" | "replace"} mode */
async function applyImport(mode) {
  const p = state.pending;
  if (mode === "replace") {
    flush();
    await tx("readwrite", (s) => s.clear());
    state.days = new Map();
    state.draft = null;
    state.template = p.template || cloneTemplate(DEFAULT_TEMPLATE);
    lsSet(KEY.template, JSON.stringify(state.template));
  }
  const merged = mergeDays([...state.days.values()], p.days);
  state.days = new Map(merged.map((d) => [d.id, d]));
  await Promise.all(merged.map((d) => tx("readwrite", (s) => s.put(d))));
  if (mode === "replace") setLastBackup(); // the data now matches a file the user holds
  state.message = mode === "replace" ? `Replaced everything with ${p.days.length} days from ${p.name}.` : `Merged ${p.days.length} days from ${p.name}; your template was kept.`;
  state.pending = null;
  ensureToday();
  askPersist();
  render();
}

function renderBackup() {
  const p = state.pending;
  const drop = h("div", { class: "section", tabindex: "0" },
    h("label", { for: "file", class: "label" }, "Import a backup (or drop a file here)"),
    h("input", { type: "file", id: "file", accept: "application/json,.json", onchange: (/** @type {any} */ e) => { if (e.target.files[0]) readImport(e.target.files[0]); } }));
  drop.addEventListener("dragover", (e) => e.preventDefault());
  drop.addEventListener("drop", (e) => { e.preventDefault(); const f = e.dataTransfer?.files[0]; if (f) readImport(f); });
  const canShare = safe(() => navigator.canShare?.({ files: [backupFile()] }), false);
  const last = state.lastBackupAt ? `${new Date(state.lastBackupAt).toLocaleString()} (${ago(state.lastBackupAt, Date.now())})` : "never";
  return [
    h("h2", {}, "Backup"),
    h("p", { class: "muted" }, "Your cards live only in this browser. Nothing is uploaded; export and import happen on this device."),
    state.message && h("p", { role: "status", class: "banner" }, state.message),
    h("div", { class: "section" },
      h("p", {}, `Last backup: ${last}`),
      h("div", { class: "row" }, h("button", { onclick: exportBackup }, "Export backup"), canShare && h("button", { class: "ghost", onclick: shareBackup }, "Share…"))),
    drop,
    p && h("div", { class: "banner" },
      h("p", {}, `${p.name}: ${p.days.length} days${p.dropped ? ` (${p.dropped} unreadable ones skipped)` : ""}.`),
      h("p", { class: "muted" }, `Merge adds new days and keeps the later edit of any day on both sides; it keeps your current template. Replace deletes the ${state.days.size} days and the template on this device first.`),
      h("div", { class: "row" },
        h("button", { onclick: () => applyImport("merge") }, "Merge"),
        h("button", { class: "ghost", onclick: () => { if (confirm(`Replace ${state.days.size} days on this device with the file's ${p.days.length}?`)) applyImport("replace"); } }, "Replace"),
        h("button", { class: "ghost", onclick: exportBackup }, "Export current first"),
        h("button", { class: "ghost", onclick: () => { state.pending = null; render(); } }, "Cancel"))),
  ];
}

/* ---------- shell ---------- */

const VIEWS = [["day", "Day"], ["history", "History"], ["template", "Template"], ["backup", "Backup"]];
function render() {
  const { filled, total } = progress(currentDay());
  const day = state.key;
  $("head").replaceChildren(...(state.view === "day" ? [
    h("div", { class: "daynav" },
      h("button", { class: "ghost", "aria-label": "Previous day", onclick: () => openDay(addDays(day, -1)) }, "←"),
      h("h1", {}, fmtDay(day, { weekday: "long", month: "long", day: "numeric", year: "numeric" })),
      h("button", { class: "ghost", "aria-label": "Next day", disabled: day >= state.today, onclick: () => openDay(addDays(day, 1)) }, "→")),
    h("div", { class: "bar", id: "bar", role: "presentation" }, h("i")),
    h("div", { class: "meta" }, h("span", { id: "pcount" }, `${filled} of ${total} done`), day !== state.today && [" · ", h("button", { class: "ghost small", onclick: () => openDay(state.today) }, "Back to today")]),
  ] : [h("h1", {}, "day cards")]));
  $("main").replaceChildren(...[renderDay, renderHistory, renderTemplate, renderBackup][VIEWS.findIndex(([v]) => v === state.view)]().flat().filter(Boolean));
  $("nav").replaceChildren(...VIEWS.map(([v, n]) => h("button", { "aria-current": v === state.view ? "page" : null, onclick: () => { state.view = v; state.message = ""; render(); window.scrollTo(0, 0); } }, n)));
  if (state.view === "day") updateProgress();
}

async function init() {
  db = await openDb();
  state.dbOk = !!db;
  const rows = (await tx("readonly", (s) => s.getAll())) || [];
  const days = /** @type {any[]} */ (rows).map(normalizeDay).filter(Boolean);
  state.days = new Map(days.map((d) => [d.id, d]));
  state.today = state.key = todayKey();
  tick();
  render();
  askPersist();
}

for (const ev of ["focus", "pageshow", "online"]) addEventListener(ev, () => db && tick());
document.addEventListener("visibilitychange", () => { if (document.hidden) flush(); else if (db) tick(); });
addEventListener("pagehide", flush);
init();
