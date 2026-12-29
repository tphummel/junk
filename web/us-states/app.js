import {
  backupDue, backupLastText, backupProblem, backupRemindAfter, deviceBackupName, deviceInfo, loadDevice, saveBackupFile, saveDeviceLabel,
} from "./browser-data.js";
import { APP, SCHEMA, cleanRecord, counts, decadeChoices, hasData, mergeRecords, newId, recordsFromBackup, statusOf, yearChoices } from "./model.js";
import { LABEL, esc, legend, longDate, mapSvg, reportHtml, svgFile } from "./report.js";
import { STATES } from "./states.js";

const P = `${APP}:`;
const KEY = `${P}data`;
const CODES = STATES.map((s) => s.code);
const CODE_SET = new Set(CODES);
const NAME = Object.fromEntries(STATES.map((s) => [s.code, s.name]));
const $ = (id) => document.getElementById(id);

/** localStorage, or null when the browser blocks it. */
const store = (() => {
  try {
    const s = window.localStorage;
    s.getItem(P);
    return s;
  } catch {
    return null;
  }
})();
const read = (k) => { try { return store ? store.getItem(k) : null; } catch { return null; } };
const write = (k, v) => { try { if (store) store.setItem(k, v); } catch { /* storage full or blocked: keep going */ } };

const device = loadDevice(store, P);
/** @type {Record<string, any>} */
let byState = {};
/** @type {string | null} */
let current = null;
/** @type {{ records: any[], exportedAt: string, notes: number } | null} */
let incoming = null;
const skipped = new Set();

// ---- storage ----
function load() {
  try {
    const data = JSON.parse(read(KEY) || "{}");
    for (const raw of data.states || []) {
      const r = cleanRecord(raw, CODE_SET);
      if (r) byState[r.state] = r;
    }
  } catch { /* unreadable data: start empty */ }
}
function save() {
  write(KEY, JSON.stringify({ states: Object.values(byState) }));
  if (store && navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
}
const offsetNow = () => -new Date().getTimezoneOffset();

/** Change one state's record and keep it. @param {string} code @param {(r: any) => void} change */
function edit(code, change) {
  const now = Date.now();
  const r = byState[code] || { id: code, state: code, answer: "been", notes: [], at: now, offset: offsetNow(), deviceId: device.id };
  change(r);
  r.updatedAt = now;
  byState[code] = r;
  save();
  paintMap();
  paintTotals();
  paintBanner();
}

// ---- map ----
const MAP_COLORS = {
  visited: "var(--visited)", airport: "var(--airport)", never: "var(--never)", unasked: "var(--unasked)", line: "var(--line)", outline: "var(--outline)",
};
function buildMap() {
  $("map").innerHTML = mapSvg({}, MAP_COLORS, { id: "live", interactive: true }) + `<div class="legend">${legend({ ...MAP_COLORS, visited: "var(--visited)" })}</div>`;
  const svg = $("map").querySelector("svg");
  svg.insertAdjacentHTML("beforeend", `<path id="pick" d=""/>`);
  svg.addEventListener("click", (e) => {
    const p = e.target.closest("[data-code]");
    if (p) select(p.dataset.code);
  });
  svg.addEventListener("keydown", (e) => {
    const p = e.target.closest("[data-code]");
    if (p && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); select(p.dataset.code); }
  });
  paintMap();
}
function paintMap() {
  for (const p of $("map").querySelectorAll("path[data-code]")) {
    const code = p.dataset.code;
    const st = statusOf(byState[code]);
    p.style.fill = st === "airport" ? "url(#live-hatch)" : MAP_COLORS[st];
    p.style.stroke = st === "unasked" ? MAP_COLORS.outline : MAP_COLORS.line;
    p.style.strokeWidth = st === "unasked" ? 0.8 : 1.2;
    p.setAttribute("aria-label", `${NAME[code]}, ${LABEL[st]}`);
  }
  const pick = $("pick");
  const sel = current && $("map").querySelector(`path[data-code="${current}"]`);
  pick.setAttribute("d", sel ? sel.getAttribute("d") : "");
}
function paintTotals() {
  const n = counts(CODES, byState);
  const seen = n.visited + n.airport;
  $("totals").textContent =
    `${seen} of 50 states visited${n.airport ? `, ${n.airport} airport only` : ""}. ${n.never} not visited. ${n.unasked} not asked yet.`;
}

// ---- state panel ----
function unasked() {
  return CODES.filter((c) => !byState[c]);
}
/** A random state not asked about yet, avoiding ones set aside this visit; any state once all are answered. */
function randomState() {
  const left = unasked();
  if (!left.length) return null;
  const fresh = left.filter((c) => !skipped.has(c) && c !== current);
  const pool = fresh.length ? fresh : left.filter((c) => c !== current);
  const from = pool.length ? pool : left;
  return from[Math.floor(Math.random() * from.length)];
}
function select(code, focus) {
  current = code;
  paintMap();
  paintPanel();
  if (focus) $("panel").querySelector(focus)?.focus();
}
function nextState() {
  if (current && !byState[current]) skipped.add(current);
  const next = randomState();
  if (next) select(next);
  else paintPanel();
}

function paintPanel() {
  const panel = $("panel");
  const left = unasked().length;
  if (!current) {
    panel.innerHTML = `<h2>${left ? "Ask me about a state" : "All 50 states answered"}</h2>
      <p class="empty">${left ? "" : "Select a state on the map to change it."}</p>
      ${left ? `<button type="button" class="main" id="start">Start</button>` : ""}`;
    $("start")?.addEventListener("click", nextState);
    return;
  }
  const r = byState[current];
  const name = NAME[current];
  const been = r && r.answer === "been";
  const now = Date.now();
  const yearOpts = yearChoices(now).map((y) => `<option value="${y}"${r && r.year === y ? " selected" : ""}>${y}</option>`).join("");
  const decadeOpts = decadeChoices(now).map((d) => `<option value="${d}"${r && r.decade === d ? " selected" : ""}>${d}s</option>`).join("");
  const notes = r && r.notes.length
    ? `<ul class="notes">${r.notes.map((n) => `<li><time>${esc(longDate(n.at, n.offset))}</time><p>${esc(n.text)}</p><button type="button" class="link" data-del="${n.id}">Delete</button></li>`).join("")}</ul>`
    : `<p class="empty">No notes yet.</p>`;
  panel.innerHTML = `
    <h2>Have you been to ${esc(name)}?</h2>
    <div class="row answers">
      <button type="button" id="yes" aria-pressed="${been}">Yes</button>
      <button type="button" id="no" aria-pressed="${!!r && !been}">No</button>
    </div>
    ${been ? `
    <div class="fields">
      <div><label for="year">Year</label>
        <select id="year"><option value="">Not sure</option>${yearOpts}</select></div>
      <div><label for="decade">Decade, if not sure of the year</label>
        <select id="decade"${r.year ? " disabled" : ""}><option value="">Not sure</option>${decadeOpts}</select></div>
    </div>
    <label class="inline"><input type="checkbox" id="airport"${r.airportOnly ? " checked" : ""}> Airport only</label>` : ""}
    ${r ? `
    <h3>Notes</h3>
    ${notes}
    <label for="noteText">Add a note</label>
    <textarea id="noteText" rows="3"></textarea>
    <div class="row" style="margin-top:.5rem"><button type="button" id="addNote">Add note</button></div>` : ""}
    <div class="row" style="margin-top:1.25rem">
      <button type="button" class="main" id="next">${left ? "Ask about another state" : "Done"}</button>
      ${left ? `<span class="muted">${left} left to ask</span>` : ""}
    </div>`;
  $("yes").onclick = () => { edit(current, (x) => { x.answer = "been"; }); paintPanel(); $("yes").focus(); };
  $("no").onclick = () => {
    edit(current, (x) => { x.answer = "never"; delete x.year; delete x.decade; delete x.airportOnly; });
    paintPanel();
    $("no").focus();
  };
  if (been) {
    $("year").onchange = (e) => {
      const v = Number(e.target.value);
      edit(current, (x) => { if (v) { x.year = v; delete x.decade; } else delete x.year; });
      $("decade").disabled = !!v;
      if (v) $("decade").value = "";
    };
    $("decade").onchange = (e) => {
      const v = Number(e.target.value);
      edit(current, (x) => { if (v) x.decade = v; else delete x.decade; });
    };
    $("airport").onchange = (e) => edit(current, (x) => { if (e.target.checked) x.airportOnly = true; else delete x.airportOnly; });
  }
  if (r) {
    $("addNote").onclick = () => {
      const text = $("noteText").value.trim();
      if (!text) { $("noteText").focus(); return; }
      edit(current, (x) => { x.notes.push({ id: newId(), at: Date.now(), offset: offsetNow(), text }); });
      paintPanel();
      $("noteText").focus();
    };
    for (const b of panel.querySelectorAll("[data-del]")) {
      b.onclick = () => {
        if (!confirm("Delete this note?")) return;
        edit(current, (x) => { x.notes = x.notes.filter((n) => n.id !== b.dataset.del); });
        paintPanel();
      };
    }
  }
  $("next").onclick = () => (left ? nextState() : ((current = null), paintMap(), paintPanel()));
}

// ---- backup ----
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
function say(text, error = false) {
  const m = $("message");
  m.textContent = text;
  m.className = error ? "error" : "";
}
function backupFile() {
  return JSON.stringify({
    app: APP, schema: SCHEMA, exportedAt: new Date().toISOString(), device: deviceInfo(device), settings: {},
    states: CODES.filter((c) => byState[c]).map((c) => byState[c]),
  }, null, 2);
}
async function exportBackup() {
  const result = await saveBackupFile(deviceBackupName(APP, today(), device), backupFile());
  if (result === "cancelled") return say("Backup not saved.");
  write(`${P}lastBackupAt`, new Date().toISOString());
  write(`${P}remindAfter`, "");
  paintBackup();
  say(result === "shared" ? "Backup shared." : "Backup saved to your downloads.");
}
function paintBackup() {
  $("lastBackup").textContent = `Last backup: ${backupLastText(read(`${P}lastBackupAt`), Date.now())}`;
  paintBanner();
}
function paintBanner() {
  const last = read(`${P}lastBackupAt`);
  const due = backupDue({ hasData: hasData(byState), lastBackupAt: last, remindAfter: read(`${P}remindAfter`) || null, now: Date.now() });
  $("banner").hidden = !due;
  if (due) $("bannerText").textContent = `Last backup: ${last ? backupLastText(last, Date.now()) : "never"}. Export now.`;
}

function chooseImport(file) {
  if (!file) return;
  file.text().then((text) => {
    let data;
    try { data = JSON.parse(text); } catch { return say("That file could not be read. Choose a backup exported from this page.", true); }
    const problem = backupProblem(data, APP, SCHEMA, { label: "US states" });
    if (problem) return say(problem, true);
    const records = recordsFromBackup(data, CODE_SET);
    if (!records) return say("That backup has no states in it.", true);
    incoming = { records, exportedAt: String(data.exportedAt || ""), notes: records.reduce((n, r) => n + r.notes.length, 0) };
    paintIncoming();
  }, () => say("That file could not be read.", true));
}
function paintIncoming() {
  const box = $("incoming");
  if (!incoming) { box.hidden = true; return; }
  const have = Object.keys(byState).length;
  const when = Date.parse(incoming.exportedAt);
  box.hidden = false;
  box.innerHTML = `
    <p>Backup${Number.isFinite(when) ? ` from ${esc(new Date(when).toLocaleDateString())}` : ""}: ${incoming.records.length} states, ${incoming.notes} notes.</p>
    <div class="row">
      <button type="button" class="main" id="merge">Merge</button>
      <button type="button" id="replace">Replace</button>
      <button type="button" id="cancelImport">Cancel</button>
    </div>
    <p class="muted" style="margin-top:.5rem">Merge adds what is new and keeps the newer copy of each state, along with every note.
      Replace deletes the ${have} states saved here and uses the backup.${have ? ` <button type="button" class="link" id="exportFirst">Export current data first</button>` : ""}</p>`;
  $("merge").onclick = () => {
    const m = mergeRecords(Object.values(byState), incoming.records);
    byState = Object.fromEntries(m.items.map((r) => [r.state, r]));
    finishImport(`Merged: ${m.added} states added, ${m.replaced} updated, ${m.notes} notes added.`);
  };
  $("replace").onclick = () => {
    byState = Object.fromEntries(incoming.records.map((r) => [r.state, r]));
    write(`${P}lastBackupAt`, new Date().toISOString());
    finishImport(`Replaced with ${incoming.records.length} states from the backup.`);
  };
  $("cancelImport").onclick = () => { incoming = null; paintIncoming(); say(""); };
  $("exportFirst")?.addEventListener("click", exportBackup);
}
function finishImport(message) {
  incoming = null;
  save();
  skipped.clear();
  current = null;
  paintAll();
  say(message);
}

// ---- reports ----
function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function printReport() {
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  frame.srcdoc = reportHtml(byState, Date.now());
  frame.onload = () => {
    frame.contentWindow.focus();
    frame.contentWindow.print();
    setTimeout(() => frame.remove(), 60000);
  };
  document.body.appendChild(frame);
  say("Choose Save as PDF in the print window.");
}

// ---- start ----
function paintAll() {
  paintMap();
  paintTotals();
  paintBackup();
  paintPanel();
}
function init() {
  load();
  buildMap();
  const input = $("deviceLabel");
  input.value = device.label;
  $("deviceCode").textContent = `Device ${device.id.slice(0, 6)}`;
  input.addEventListener("change", () => { input.value = saveDeviceLabel(store, P, device, input.value); });
  $("export").onclick = exportBackup;
  $("bannerExport").onclick = exportBackup;
  $("bannerLater").onclick = () => { write(`${P}remindAfter`, backupRemindAfter(Date.now())); paintBanner(); };
  $("importBtn").onclick = () => $("importFile").click();
  $("importFile").onchange = (e) => { chooseImport(e.target.files[0]); e.target.value = ""; };
  $("reportHtml").onclick = () => download(`us-states-report-${today()}.html`, reportHtml(byState, Date.now()), "text/html");
  $("reportSvg").onclick = () => download(`us-states-summary-${today()}.svg`, svgFile(byState), "image/svg+xml");
  $("reportPdf").onclick = printReport;
  const drop = $("drop");
  drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); chooseImport(e.dataTransfer.files[0]); });
  current = randomState();
  paintAll();
}
init();
