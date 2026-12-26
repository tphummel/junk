// Journal page: pick a level or star, log what happened, keep it per playthrough. Data stays in this browser (ADR 0005).
// Records: playthroughs and entries, each with id, at, offset, deviceId and updatedAt. Logs live in IndexedDB, small settings
// in localStorage. Backups use the shared browser-data.js copy.
import CONFIG from "./data.js";
import {
  backupAgo, backupDue, backupLastText, backupProblem, backupRemindAfter, cleanDeviceId, deviceBackupName, deviceInfo,
  loadDevice, mergeById, newDeviceId, saveBackupFile, saveDeviceLabel,
} from "./browser-data.js";

const APP = CONFIG.app;
const SCHEMA = 1;
const PREFIX = APP + ":";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmt = (n) => n.toLocaleString();
const finite = (v) => (v === "" || v == null || !Number.isFinite(Number(v)) ? undefined : Number(v));
/** "1:23:45" (minutes:seconds:hundredths) to milliseconds, or null when it is not in that form. */
function parseTime(text) {
  const m = /^(\d{1,3}):([0-5]\d):(\d{2})$/.exec(text.trim());
  return m ? (Number(m[1]) * 60 + Number(m[2])) * 1000 + Number(m[3]) * 10 : null;
}
/** Milliseconds as mm:ss:xx, with hundredths of a second. */
const formatTime = (ms) => {
  const pad = (n, w) => String(n).padStart(w, "0");
  return `${pad(Math.floor(ms / 60000), 2)}:${pad(Math.floor(ms / 1000) % 60, 2)}:${pad(Math.floor(ms / 10) % 100, 2)}`;
};
const CARDS = { mushroom: "Mushroom", flower: "Flower", star: "Star" }; // the card at the end of a level
const tzOffset = () => -new Date().getTimezoneOffset(); // minutes east of UTC

// ---------- small settings (localStorage, prefixed) ----------
let ls = null;
try { ls = localStorage; } catch { /* storage blocked: nothing is kept after the page closes */ }
const lsGet = (k) => { try { return ls ? ls.getItem(PREFIX + k) : null; } catch { return null; } };
const lsSet = (k, v) => { try { if (ls) ls.setItem(PREFIX + k, v); } catch { /* ignore */ } };
const device = loadDevice(ls, PREFIX);

// ---------- records (IndexedDB) ----------
let opened;
const openDb = () => (opened ??= new Promise((resolve) => {
  try {
    const req = indexedDB.open(`${APP}:db`, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("playthroughs", { keyPath: "id" });
      req.result.createObjectStore("entries", { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = req.onblocked = () => resolve(null);
  } catch { resolve(null); }
}));
async function readAll(store) {
  const db = await openDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const req = db.transaction(store, "readonly").objectStore(store).getAll();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve([]);
    } catch { resolve([]); }
  });
}
/** Apply [store, "put" | "delete" | "clear", arg] operations in one transaction. @returns {Promise<boolean>} */
async function write(ops) {
  if (!ops.length) return true;
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction([...new Set(ops.map((o) => o[0]))], "readwrite");
      for (const [store, op, arg] of ops) {
        const st = tx.objectStore(store);
        if (op === "put") st.put(arg); else if (op === "delete") st.delete(arg); else st.clear();
      }
      tx.oncomplete = () => resolve(true);
      tx.onerror = tx.onabort = () => resolve(false);
    } catch { resolve(false); }
  });
}

const state = {
  playthroughs: [], entries: [],
  current: lsGet("current"), // the playthrough being shown
  level: "",                 // the level or star in the picker
  editId: null,              // the entry being edited; null when the form is for a new entry
  storageOK: true, importing: null,
};
const cur = () => state.playthroughs.find((p) => p.id === state.current) || null;

let persistAsked = false;
async function persist(ops) {
  const ok = await write(ops);
  state.storageOK = ok;
  $("storage-warning").hidden = ok;
  if (ok && !persistAsked) { persistAsked = true; try { navigator.storage?.persist?.(); } catch { /* ignore */ } }
  return ok;
}

// ---------- levels ----------
function allItems(p) {
  const groups = CONFIG.groups.map((g) => ({ label: g.label, items: g.items }));
  if (p && p.custom.length) groups.push({ label: "Custom", items: p.custom });
  return groups;
}
const flatItems = (p) => allItems(p).flatMap((g) => g.items);
const nameOf = (p, id) => flatItems(p).find((it) => it.id === id)?.name ?? id;

/** The playthrough's entries by level, oldest first. A level can have several: each replay is its own entry. */
function entriesByLevel(pid) {
  const m = new Map();
  for (const e of state.entries.filter((x) => x.playthroughId === pid).sort((a, b) => a.at - b.at)) {
    if (!m.has(e.levelId)) m.set(e.levelId, []);
    m.get(e.levelId).push(e);
  }
  return m;
}
const lastEntry = (pid) => state.entries.filter((e) => e.playthroughId === pid).sort((a, b) => b.at - a.at)[0];
/** The next level after `id` in list order with no entry yet, wrapping around; null when all are logged. */
function suggestNext(p, id) {
  const flat = flatItems(p);
  const logged = entriesByLevel(p.id);
  const i = flat.findIndex((it) => it.id === id);
  for (let k = 1; k <= flat.length; k++) {
    const it = flat[(i + k) % flat.length];
    if (!logged.has(it.id)) return it;
  }
  return null;
}
/** Where the picker starts: the level after the most recent entry, else the first level. */
function startLevel(p) {
  const last = lastEntry(p.id);
  if (!last) return flatItems(p)[0]?.id ?? "";
  return (suggestNext(p, last.levelId) ?? { id: last.levelId }).id;
}

// ---------- rendering ----------
function flash(msg) {
  const el = $("flash");
  el.textContent = msg;
  el.hidden = !msg;
}
function renderBar() {
  $("pt-select").innerHTML = state.playthroughs.map((p) => `<option value="${esc(p.id)}"${p.id === state.current ? " selected" : ""}>${esc(p.name)}${p.system ? " (" + esc(p.system) + ")" : ""}</option>`).join("");
  const p = cur();
  $("pt-edit").hidden = !p;
  $("main").hidden = !p;
  $("empty").hidden = !!p;
  $("pt-pick").hidden = !state.playthroughs.length;
  if (p) { $("pt-name").value = p.name; $("pt-system").value = p.system; }
}
function renderLevelSelect() {
  const p = cur();
  if (!p) return;
  const logged = entriesByLevel(p.id);
  $("level").innerHTML = `<option value="">Choose a ${CONFIG.unit}</option>` + allItems(p).map((g) =>
    `<optgroup label="${esc(g.label)}">${g.items.map((it) => `<option value="${esc(it.id)}">${esc(it.name)}${logged.has(it.id) ? (logged.get(it.id).length > 1 ? ` (logged ${logged.get(it.id).length} times)` : " (logged)") : ""}</option>`).join("")}</optgroup>`).join("");
  $("level").value = state.level;
}
function fillForm() {
  const p = cur();
  if (!p) return;
  const e = state.editId ? state.entries.find((x) => x.id === state.editId) : null;
  if (e) state.level = e.levelId;
  $("level").value = state.level;
  $("coins").value = e?.coins ?? "";
  // A new entry starts from the last score logged (the score carries over between levels) and the default attempt count.
  if (CONFIG.points) $("points").value = e ? e.points ?? "" : lastPoints(p) ?? "";
  $("difficulty").value = e?.difficulty ?? "";
  $("attempts").value = e ? e.attempts ?? "" : CONFIG.defaultAttempts ?? "";
  if (CONFIG.time) $("time").value = e?.timeMs != null ? formatTime(e.timeMs) : "";
  if (CONFIG.timeLeft) $("time-left").value = e?.timeLeft ?? "";
  if (CONFIG.card) $("card").value = e?.card ?? "";
  $("notes").value = e?.notes ?? "";
  $("save").textContent = e ? "Update entry" : "Log entry";
  $("delete").hidden = !e;
  $("cancel-edit").hidden = !e;
  $("form-status").textContent = e ? "Editing the entry from " + new Date(e.at).toLocaleString() : "";
  // Saving a level that already has an entry adds another completion; an earlier one is edited from the list below.
  const n = state.level ? (entriesByLevel(p.id).get(state.level) ?? []).length : 0;
  $("level-info").textContent = e || !n ? "" : `Logged ${n === 1 ? "once" : n + " times"} already. Saving adds another completion.`;
}
/** The points on the most recently logged entry that has any, or undefined. */
function lastPoints(p) {
  return state.entries.filter((e) => e.playthroughId === p.id && e.points != null).sort((x, y) => y.at - x.at)[0]?.points;
}
function renderSummary() {
  const p = cur();
  if (!p) return;
  const logged = entriesByLevel(p.id);
  const ents = [...logged.values()].flat();
  const presetIds = new Set(CONFIG.groups.flatMap((g) => g.items.map((i) => i.id)));
  const cleared = [...logged.keys()].filter((id) => presetIds.has(id)).length;
  const sum = (k) => ents.reduce((a, e) => a + (e[k] || 0), 0);
  const difs = ents.map((e) => e.difficulty).filter((d) => d != null);
  const stats = [
    [CONFIG.clearedLabel, `${cleared} of ${presetIds.size}`],
    ["Coins", fmt(sum("coins"))],
    ...(CONFIG.points ? [["Latest score", lastPoints(p) == null ? "none" : fmt(lastPoints(p))]] : []),
    ["Attempts", fmt(sum("attempts"))],
    ["Average difficulty", difs.length ? (difs.reduce((a, b) => a + b, 0) / difs.length).toFixed(1) + " of 5" : "none rated"],
  ];
  $("stats").innerHTML = stats.map(([l, v]) => `<div><dt>${esc(l)}</dt><dd>${esc(v)}</dd></div>`).join("");

  const out = [];
  for (const g of allItems(p)) {
    const done = g.items.filter((it) => logged.has(it.id));
    if (!done.length) continue;
    const count = g.label === "Custom" ? "" : ` <span class="muted">${done.length} of ${g.items.length}</span>`;
    out.push(`<h3>${esc(g.label)}${count}</h3><ul class="entries">${done.flatMap((it) => logged.get(it.id).map((e, k, all) => [it, e, k, all.length])).map(([it, e, k, total]) => {
      const bits = [];
      if (total > 1) bits.push(`Completion ${k + 1} of ${total}`, new Date(e.at).toLocaleDateString());
      if (e.coins != null) bits.push(`Coins ${fmt(e.coins)}`);
      if (CONFIG.points && e.points != null) bits.push(`${fmt(e.points)} points`);
      if (e.difficulty != null) bits.push(`Difficulty ${e.difficulty} of 5`);
      if (CONFIG.time && e.timeMs != null) bits.push(`Time ${formatTime(e.timeMs)}`);
      if (CONFIG.timeLeft && e.timeLeft != null) bits.push(`Time left ${e.timeLeft}`);
      if (CONFIG.card && e.card) bits.push(`${CARDS[e.card]} card`);
      if (e.attempts != null) bits.push(`${e.attempts} attempt${e.attempts === 1 ? "" : "s"}`);
      if (e.lat != null) bits.push(`Location ${e.lat.toFixed(4)}, ${e.lon.toFixed(4)}`);
      return `<li><button type="button" class="entry" data-id="${esc(e.id)}"><span class="en">${esc(it.name)}</span><span class="eb muted">${bits.map(esc).join(" · ")}</span>${e.notes ? `<span class="enote">${esc(e.notes)}</span>` : ""}</button></li>`;
    }).join("")}</ul>`);
  }
  $("entries").innerHTML = out.join("") || `<p class="muted">Nothing logged yet. Choose a ${CONFIG.unit} above and log it.</p>`;
}
function renderBackup() {
  const now = Date.now();
  const last = lsGet("lastBackupAt");
  $("last-backup").textContent = "Last backup: " + backupLastText(last, now);
  const due = backupDue({ hasData: state.playthroughs.length > 0, lastBackupAt: last, remindAfter: lsGet("remindAfter"), now });
  $("reminder").hidden = !due;
  if (due) $("reminder-text").textContent = `Last backup: ${backupAgo(last, now)}.`;
  $("device-label").value = device.label;
  $("device-code").textContent = "Device code " + device.id.slice(0, 6);
}
function renderImport() {
  const imp = state.importing;
  $("import-panel").hidden = !imp;
  if (!imp) return;
  const counts = `${imp.playthroughs.length} playthrough${imp.playthroughs.length === 1 ? "" : "s"} and ${imp.entries.length} entr${imp.entries.length === 1 ? "y" : "ies"}`;
  if (imp.step === "choose") {
    $("import-text").textContent = `${imp.name} has ${counts}.`;
    $("import-buttons").innerHTML = `<button id="merge" type="button" class="act">Merge</button><button id="replace" type="button" class="quiet">Replace</button><button id="import-cancel" type="button" class="quiet">Cancel</button>`;
  } else {
    $("import-text").textContent = `Replace deletes the ${state.playthroughs.length} playthrough${state.playthroughs.length === 1 ? "" : "s"} and ${state.entries.length} entr${state.entries.length === 1 ? "y" : "ies"} on this device and loads ${counts}.`;
    $("import-buttons").innerHTML = `<button id="export-first" type="button" class="quiet">Export current data first</button><button id="replace-go" type="button" class="act">Replace</button><button id="import-cancel" type="button" class="quiet">Cancel</button>`;
  }
}
function renderAll() {
  renderBar();
  if (cur()) { renderLevelSelect(); fillForm(); renderSummary(); }
  renderBackup();
  renderImport();
}

// ---------- logging ----------
async function onSave(ev) {
  ev.preventDefault();
  const p = cur();
  const levelId = $("level").value;
  if (!p || !levelId) { $("form-status").textContent = `Choose a ${CONFIG.unit} first.`; return; }
  const existing = state.editId ? state.entries.find((x) => x.id === state.editId) : null;
  const t = Date.now();
  const dif = finite($("difficulty").value);
  const att = finite($("attempts").value);
  const timeText = CONFIG.time ? $("time").value.trim() : "";
  const timeMs = timeText ? parseTime(timeText) : undefined;
  if (timeText && timeMs === null) { $("form-status").textContent = "Enter the time as minutes:seconds:hundredths, like 1:23:45."; $("time").focus(); return; }
  const timeLeft = CONFIG.timeLeft ? finite($("time-left").value) : undefined;
  if (timeLeft != null && (!Number.isInteger(timeLeft) || timeLeft < 0 || timeLeft > 999)) { $("form-status").textContent = "Time left is a whole number from 0 to 999."; $("time-left").focus(); return; }
  const rec = {
    ...(existing ?? { id: newDeviceId(), playthroughId: p.id, levelId, at: t, offset: tzOffset(), deviceId: device.id }),
    coins: finite($("coins").value),
    points: CONFIG.points ? finite($("points").value) : undefined,
    difficulty: dif,
    attempts: att == null ? undefined : Math.max(1, Math.round(att)),
    timeMs,
    timeLeft,
    card: CONFIG.card && CARDS[$("card").value] ? $("card").value : undefined,
    notes: $("notes").value.trim(),
    updatedAt: t,
  };
  const i = state.entries.findIndex((e) => e.id === rec.id);
  if (i >= 0) state.entries[i] = rec; else state.entries.push(rec);
  await persist([["entries", "put", rec]]);
  const next = suggestNext(p, levelId);
  state.editId = null;
  state.level = next ? next.id : levelId; // prefilled; the picker still lets you go anywhere
  renderLevelSelect(); fillForm(); renderSummary(); renderBackup();
  $("form-status").textContent = next ? `Saved ${nameOf(p, levelId)}. Next: ${next.name}` : `Saved ${nameOf(p, levelId)}. Everything is logged.`;
  if (!existing) captureLocation(rec.id);
}
/** Where you were when the entry was made. The browser's own prompt is the opt-in; a refusal ends it quietly. Never blocks logging. */
async function captureLocation(id) {
  try {
    if (!navigator.geolocation) return;
    if (navigator.permissions && (await navigator.permissions.query({ name: "geolocation" })).state === "denied") return;
    navigator.geolocation.getCurrentPosition((pos) => {
      const { latitude, longitude, accuracy } = pos.coords;
      if (!(Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180)) return;
      const e = state.entries.find((x) => x.id === id);
      if (!e) return;
      e.lat = +latitude.toFixed(6);
      e.lon = +longitude.toFixed(6);
      if (Number.isFinite(accuracy) && accuracy >= 0) e.acc = Math.round(accuracy);
      persist([["entries", "put", e]]);
      renderSummary();
    }, () => {}, { timeout: 8000, maximumAge: 0 });
  } catch { /* no location */ }
}
async function onDelete() {
  const p = cur();
  const e = state.editId ? state.entries.find((x) => x.id === state.editId) : null;
  if (!e || !confirm(`Delete this entry for ${nameOf(p, e.levelId)}?`)) return;
  state.entries = state.entries.filter((x) => x.id !== e.id);
  state.editId = null;
  await persist([["entries", "delete", e.id]]);
  renderLevelSelect(); fillForm(); renderSummary(); renderBackup();
}
async function onAddCustom() {
  const p = cur();
  if (!p) return;
  const name = (prompt(`Name of the custom ${CONFIG.unit}:`) || "").trim();
  if (!name) return;
  const id = "custom-" + newDeviceId();
  p.custom.push({ id, name });
  p.updatedAt = Date.now();
  state.level = id;
  state.editId = null;
  await persist([["playthroughs", "put", p]]);
  renderLevelSelect(); fillForm(); renderSummary();
}

// ---------- playthroughs ----------
function selectPlaythrough(id) {
  state.current = id;
  lsSet("current", id || "");
  const p = cur();
  state.level = p ? startLevel(p) : "";
  state.editId = null;
  renderAll();
}
async function onNewPlaythrough() {
  const name = (prompt("Name this playthrough:", "Playthrough " + (state.playthroughs.length + 1)) || "").trim();
  if (!name) return;
  const t = Date.now();
  const p = { id: newDeviceId(), name: name.slice(0, 80), system: CONFIG.systems[0], at: t, offset: tzOffset(), deviceId: device.id, updatedAt: t, custom: [] };
  state.playthroughs.push(p);
  await persist([["playthroughs", "put", p]]);
  selectPlaythrough(p.id);
}
async function onDeletePlaythrough() {
  const p = cur();
  if (!p || !confirm(`Delete "${p.name}" and all its entries? Export a backup first if you want a copy.`)) return;
  const gone = state.entries.filter((e) => e.playthroughId === p.id);
  state.playthroughs = state.playthroughs.filter((x) => x.id !== p.id);
  state.entries = state.entries.filter((e) => e.playthroughId !== p.id);
  await persist([["playthroughs", "delete", p.id], ...gone.map((e) => ["entries", "delete", e.id])]);
  selectPlaythrough(state.playthroughs[0]?.id ?? null);
}
async function onPlaythroughField(field, value) {
  const p = cur();
  if (!p) return;
  const v = value.trim();
  if (field === "name" && !v) { $("pt-name").value = p.name; return; }
  p[field] = field === "name" ? v.slice(0, 80) : v.slice(0, 120);
  p.updatedAt = Date.now();
  await persist([["playthroughs", "put", p]]);
  renderBar();
}

// ---------- backup: export and import ----------
function buildBackup() {
  return { app: APP, schema: SCHEMA, exportedAt: new Date().toISOString(), device: deviceInfo(device), settings: {}, playthroughs: state.playthroughs, entries: state.entries };
}
async function exportBackup() {
  const now = new Date();
  const result = await saveBackupFile(deviceBackupName(APP, now.toISOString().slice(0, 10), device), JSON.stringify(buildBackup(), null, 2));
  if (result !== "cancelled") { lsSet("lastBackupAt", now.toISOString()); flash(""); }
  renderBackup();
}
const validCoord = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
/** Common record fields from a file, or null when the record has no usable id. */
function cleanBase(r) {
  if (!r || typeof r !== "object" || typeof r.id !== "string" || !r.id) return null;
  const at = finite(r.at) ?? Date.now();
  const out = { id: r.id, at, updatedAt: finite(r.updatedAt) ?? at };
  if (Number.isInteger(r.offset)) out.offset = r.offset;
  const dev = cleanDeviceId(r.deviceId);
  if (dev) out.deviceId = dev;
  return out;
}
function cleanPlaythrough(r) {
  const base = cleanBase(r);
  const name = typeof r?.name === "string" ? r.name.trim().slice(0, 80) : "";
  if (!base || !name) return null;
  const custom = (Array.isArray(r.custom) ? r.custom : []).filter((c) => c && typeof c.id === "string" && typeof c.name === "string" && c.name.trim()).map((c) => ({ id: c.id, name: c.name.trim() }));
  return { ...base, name, system: typeof r.system === "string" ? r.system.trim().slice(0, 120) : "", custom };
}
function cleanEntry(r) {
  const base = cleanBase(r);
  if (!base || typeof r.playthroughId !== "string" || typeof r.levelId !== "string" || !r.playthroughId || !r.levelId) return null;
  const dif = finite(r.difficulty);
  const att = finite(r.attempts);
  const out = { ...base, playthroughId: r.playthroughId, levelId: r.levelId, notes: typeof r.notes === "string" ? r.notes.slice(0, 5000) : "" };
  const coins = finite(r.coins), points = CONFIG.points ? finite(r.points) : undefined;
  if (coins != null && coins >= 0) out.coins = coins;
  if (points != null && points >= 0) out.points = points;
  if (dif != null && dif >= 1 && dif <= 5) out.difficulty = Math.round(dif);
  if (att != null && att >= 1) out.attempts = Math.round(att);
  if (CONFIG.time && Number.isInteger(r.timeMs) && r.timeMs >= 0 && r.timeMs < 360000000) out.timeMs = r.timeMs;
  if (CONFIG.timeLeft && Number.isInteger(r.timeLeft) && r.timeLeft >= 0 && r.timeLeft <= 999) out.timeLeft = r.timeLeft;
  if (CONFIG.card && Object.hasOwn(CARDS, r.card)) out.card = r.card;
  if (validCoord(r.lat, r.lon)) {
    out.lat = r.lat; out.lon = r.lon;
    if (Number.isFinite(r.acc) && r.acc >= 0) out.acc = Math.round(r.acc);
  }
  return out;
}
async function readImport(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { flash("That file is not a backup. Choose a file exported from this page."); return; }
  const problem = backupProblem(data, APP, SCHEMA, { label: CONFIG.title });
  if (problem) { flash(problem); return; }
  if (!Array.isArray(data.playthroughs) || !Array.isArray(data.entries)) { flash("That backup has no playthroughs or entries."); return; }
  flash("");
  state.importing = { name: file.name, step: "choose", playthroughs: data.playthroughs.map(cleanPlaythrough).filter(Boolean), entries: data.entries.map(cleanEntry).filter(Boolean) };
  renderImport();
}
const later = (a, b) => a.updatedAt > b.updatedAt;
async function doMerge() {
  const imp = state.importing;
  const mp = mergeById(state.playthroughs, imp.playthroughs, later);
  const me = mergeById(state.entries, imp.entries, later);
  state.playthroughs = mp.items;
  state.entries = me.items;
  const kept = new Set([...mp.items, ...me.items]);
  await persist([...imp.playthroughs.filter((r) => kept.has(r)).map((r) => ["playthroughs", "put", r]), ...imp.entries.filter((r) => kept.has(r)).map((r) => ["entries", "put", r])]);
  state.importing = null;
  flash(`Merged: ${mp.added + me.added} new, ${mp.replaced + me.replaced} updated.`);
  selectPlaythrough(cur() ? state.current : state.playthroughs[0]?.id ?? null);
}
async function doReplace() {
  const imp = state.importing;
  state.playthroughs = imp.playthroughs;
  state.entries = imp.entries;
  await persist([["playthroughs", "clear"], ["entries", "clear"], ...imp.playthroughs.map((r) => ["playthroughs", "put", r]), ...imp.entries.map((r) => ["entries", "put", r])]);
  lsSet("lastBackupAt", new Date().toISOString());
  state.importing = null;
  flash(`Replaced with ${imp.playthroughs.length} playthrough${imp.playthroughs.length === 1 ? "" : "s"} and ${imp.entries.length} entr${imp.entries.length === 1 ? "y" : "ies"}.`);
  selectPlaythrough(cur() ? state.current : state.playthroughs[0]?.id ?? null);
}

// ---------- wiring ----------
$("pt-select").addEventListener("change", (e) => selectPlaythrough(e.target.value));
$("pt-new").addEventListener("click", onNewPlaythrough);
$("pt-new2").addEventListener("click", onNewPlaythrough);
$("pt-delete").addEventListener("click", onDeletePlaythrough);
$("pt-name").addEventListener("change", (e) => onPlaythroughField("name", e.target.value));
$("pt-system").addEventListener("change", (e) => onPlaythroughField("system", e.target.value));
$("level").addEventListener("change", (e) => { state.level = e.target.value; state.editId = null; fillForm(); });
$("cancel-edit").addEventListener("click", () => { state.editId = null; fillForm(); });
$("log-form").addEventListener("submit", onSave);
$("delete").addEventListener("click", onDelete);
$("add-custom").addEventListener("click", onAddCustom);
$("entries").addEventListener("click", (e) => {
  const b = e.target.closest(".entry");
  if (!b) return;
  state.editId = b.dataset.id;
  fillForm();
  $("log-form").scrollIntoView();
});
$("export").addEventListener("click", exportBackup);
$("reminder-export").addEventListener("click", exportBackup);
$("reminder-later").addEventListener("click", () => { lsSet("remindAfter", backupRemindAfter(Date.now())); renderBackup(); });
$("import").addEventListener("click", () => $("import-file").click());
$("import-file").addEventListener("change", (e) => { const f = e.target.files[0]; if (f) readImport(f); e.target.value = ""; });
$("import-panel").addEventListener("click", async (e) => {
  const id = e.target.id;
  if (id === "merge") await doMerge();
  else if (id === "replace") { state.importing.step = "confirm"; renderImport(); }
  else if (id === "replace-go") await doReplace();
  else if (id === "export-first") await exportBackup();
  else if (id === "import-cancel") { state.importing = null; renderImport(); }
});
addEventListener("dragover", (e) => e.preventDefault());
addEventListener("drop", (e) => { e.preventDefault(); const f = e.dataTransfer?.files?.[0]; if (f) readImport(f); });
$("device-label").addEventListener("change", (e) => { saveDeviceLabel(ls, PREFIX, device, e.target.value); renderBackup(); });
$("system-list").innerHTML = CONFIG.systems.map((s) => `<option value="${esc(s)}">`).join("");

(async () => {
  state.playthroughs = (await readAll("playthroughs")).map(cleanPlaythrough).filter(Boolean).sort((a, b) => a.at - b.at);
  state.entries = (await readAll("entries")).map(cleanEntry).filter(Boolean);
  selectPlaythrough(cur() ? state.current : state.playthroughs[0]?.id ?? null);
})();
