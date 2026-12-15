import {
  NOISES, TIMERS, DEFAULT_SETTINGS, buildNoise, encodeWav, normalizeSettings, normalizeSession, parseBackup,
  mergeSessions, buildBackup, backupName, summarize, formatDuration, formatClock, backupDue, ago,
} from "/white-noise/logic.js";

const $ = (id) => document.getElementById(id);
const audio = /** @type {HTMLAudioElement} */ ($("audio"));
const SETTINGS_KEY = "white-noise:settings";
const BACKUP_KEY = "white-noise:lastBackupAt";
const REMIND_KEY = "white-noise:remindAfter";
const HEARTBEAT_MS = 15000;
const MIN_SESSION_MS = 5000;

// ---- storage (every call survives blocked storage) ----

const ls = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } },
};

let settings = DEFAULT_SETTINGS;
try { settings = normalizeSettings(JSON.parse(ls.get(SETTINGS_KEY) || "null")); } catch { /* keep defaults */ }
const saveSettings = () => ls.set(SETTINGS_KEY, JSON.stringify(settings));

let storageBlocked = false;
const memory = new Map();
let dbPromise = null;

function openDb() {
  dbPromise ||= new Promise((resolve, reject) => {
    try {
      const req = indexedDB.open("white-noise:db", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("sessions", { keyPath: "id" });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    } catch (e) { reject(e); }
  });
  return dbPromise;
}

/** Run one request against the sessions store; falls back to memory if IndexedDB is blocked. */
async function store(mode, run, fallback) {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("sessions", mode);
      const req = run(tx.objectStore("sessions"));
      tx.oncomplete = () => resolve(req ? req.result : undefined);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } catch {
    storageBlocked = true;
    return fallback();
  }
}

const allSessions = async () => (await store("readonly", (s) => s.getAll(), () => [...memory.values()]) || []).map(normalizeSession).filter(Boolean);
const putSessions = (list) => store("readwrite", (s) => { list.forEach((r) => s.put(r)); }, () => list.forEach((r) => memory.set(r.id, r)));
const clearSessions = () => store("readwrite", (s) => s.clear(), () => memory.clear());

// ---- sound ----

const urls = {};
function urlFor(type) {
  urls[type] ||= URL.createObjectURL(new Blob([encodeWav(buildNoise(type))], { type: "audio/wav" }));
  return urls[type];
}

const noiseName = (id) => NOISES.find((n) => n.id === id)?.name ?? id;
const say = (text, ok = false) => { $("msg").textContent = text; $("msg").className = ok ? "ok" : ""; };

async function start() {
  say("");
  if (audio.dataset.type !== settings.type) {
    audio.src = urlFor(settings.type);
    audio.dataset.type = settings.type;
  }
  try {
    await audio.play();
  } catch {
    say("The sound could not start. Press Play again.");
  }
}

function stop() { audio.pause(); }

$("play").addEventListener("click", () => (audio.paused ? start() : stop()));

function switchSound() {
  if (audio.paused) return;
  endSession();
  audio.src = urlFor(settings.type);
  audio.dataset.type = settings.type;
  audio.play().catch(() => say("The sound could not start. Press Play again."));
  updateMediaSession();
}

// A short loop can end or stall if the system interrupts it; start it again while the user wants sound.
audio.addEventListener("ended", () => { audio.currentTime = 0; audio.play().catch(() => {}); });
audio.addEventListener("error", () => { if (audio.src) say("The sound stopped. Press Play to restart it."); });

// ---- sleep timer ----

let timerEnd = null;

function armTimer() {
  timerEnd = settings.timer ? Date.now() + settings.timer * 60000 : null;
  renderTimer();
}

function renderTimer() {
  const el = $("remaining");
  if (timerEnd && !audio.paused) {
    el.hidden = false;
    el.textContent = `Stops in ${formatClock(timerEnd - Date.now())}`;
  } else {
    el.hidden = true;
  }
}

function tick() {
  if (timerEnd && Date.now() >= timerEnd) {
    timerEnd = null;
    stop();
  }
  renderTimer();
}
// timeupdate keeps firing while the page is in the background and audio plays, so it backs up the interval.
audio.addEventListener("timeupdate", tick);
setInterval(tick, 1000);

// ---- listening sessions ----

let cur = null;
let beat = null;

function newId() {
  return crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function startSession() {
  if (cur) return;
  const now = Date.now();
  cur = { id: newId(), type: settings.type, time: now, offset: -new Date(now).getTimezoneOffset() };
  beat = setInterval(heartbeat, HEARTBEAT_MS);
}

async function writeSession(final) {
  if (!cur) return;
  const now = Date.now();
  const ms = now - cur.time;
  if (ms < MIN_SESSION_MS) return;
  await putSessions([{ ...cur, ms, updatedAt: now }]);
  if (final) persistOnce();
  refreshStats();
}

function heartbeat() {
  if (audio.paused) { endSession(); return; }
  writeSession(false);
}

function endSession() {
  if (!cur) return;
  clearInterval(beat);
  const done = writeSession(true);
  cur = null;
  return done;
}

let persisted = false;
function persistOnce() {
  if (persisted) return;
  persisted = true;
  try { navigator.storage?.persist?.(); } catch { /* ignore a refusal */ }
}

document.addEventListener("visibilitychange", () => { if (document.hidden) writeSession(false); });
addEventListener("pagehide", () => writeSession(false));

// ---- play state, page and lock screen ----

audio.addEventListener("playing", () => {
  startSession();
  if (timerEnd === null) armTimer();
  render();
});
audio.addEventListener("pause", () => {
  endSession();
  timerEnd = null;
  render();
});

function render() {
  const playing = !audio.paused;
  $("play").textContent = playing ? "Pause" : "Play";
  renderTimer();
  if ("mediaSession" in navigator) navigator.mediaSession.playbackState = playing ? "playing" : "paused";
}

function updateMediaSession() {
  if (!("mediaSession" in navigator)) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: `${noiseName(settings.type)} noise`,
      artist: "White noise",
      artwork: [
        { src: "/white-noise/icon-192.png", sizes: "192x192", type: "image/png" },
        { src: "/white-noise/icon-512.png", sizes: "512x512", type: "image/png" },
      ],
    });
  } catch { /* metadata unsupported */ }
}

if ("mediaSession" in navigator) {
  const handlers = {
    play: () => start(),
    pause: () => stop(),
    stop: () => stop(),
  };
  for (const [action, fn] of Object.entries(handlers)) {
    try { navigator.mediaSession.setActionHandler(action, fn); } catch { /* action unsupported */ }
  }
  // The loop has no real length; keep seek buttons off the lock screen.
  for (const action of ["seekbackward", "seekforward", "seekto", "previoustrack", "nexttrack"]) {
    try { navigator.mediaSession.setActionHandler(action, null); } catch { /* action unsupported */ }
  }
  audio.addEventListener("playing", () => {
    try { navigator.mediaSession.setPositionState({ duration: Infinity, position: 0, playbackRate: 1 }); } catch { /* not supported */ }
  });
}

// ---- controls ----

const soundsEl = $("sounds");
for (const n of NOISES) {
  const label = document.createElement("label");
  label.className = "choice";
  label.innerHTML = '<input type="radio" name="sound"><span></span>';
  const input = label.querySelector("input");
  input.value = n.id;
  const text = label.querySelector("span");
  text.textContent = `${n.name} `;
  const small = document.createElement("small");
  small.textContent = n.note;
  text.append(small);
  input.addEventListener("change", () => {
    settings = { ...settings, type: n.id };
    saveSettings();
    switchSound();
    updateMediaSession();
  });
  soundsEl.append(label);
}
function syncControls() {
  for (const input of soundsEl.querySelectorAll("input")) input.checked = input.value === settings.type;
  $("volume").value = String(settings.volume);
  $("timer").value = String(settings.timer);
  audio.volume = settings.volume;
}

// iOS ignores audio.volume; only show the slider where it works.
audio.volume = 0.5;
if (audio.volume === 0.5) $("volumeRow").hidden = false;
$("volume").addEventListener("input", (e) => {
  settings = { ...settings, volume: Number(e.target.value) };
  audio.volume = settings.volume;
  saveSettings();
});

for (const m of TIMERS) {
  const o = document.createElement("option");
  o.value = String(m);
  o.textContent = m === 0 ? "Never" : m < 60 ? `${m} minutes` : m === 60 ? "1 hour" : `${m / 60} hours`;
  $("timer").append(o);
}
$("timer").addEventListener("change", (e) => {
  settings = { ...settings, timer: Number(e.target.value) };
  saveSettings();
  if (!audio.paused) armTimer();
});

// ---- stats ----

let sessionsCache = [];

function row(dl, name, value) {
  const dt = document.createElement("dt");
  dt.textContent = name;
  const dd = document.createElement("dd");
  dd.textContent = value;
  dl.append(dt, dd);
}

function renderStats(sessions) {
  const has = sessions.length > 0;
  $("empty").hidden = has;
  $("stats").hidden = !has;
  if (!has) return;
  const now = Date.now();
  const s = summarize(sessions, now, -new Date(now).getTimezoneOffset());

  const totals = $("totals");
  totals.replaceChildren();
  row(totals, "Today", formatDuration(s.today));
  row(totals, "Last 7 days", formatDuration(s.week));
  row(totals, "All time", formatDuration(s.total));
  row(totals, "Sessions", String(s.count));
  row(totals, "Average session", formatDuration(s.average));
  row(totals, "Longest session", formatDuration(s.longest));

  const types = $("types");
  types.replaceChildren();
  for (const n of NOISES) row(types, n.name, formatDuration(s.byType[n.id]));

  const days = $("days");
  days.replaceChildren();
  const max = Math.max(...s.days.map((d) => d.ms), 1);
  s.days.forEach((d, i) => {
    const li = document.createElement("li");
    if (i === s.days.length - 1) li.className = "today";
    const label = document.createElement("span");
    label.textContent = new Date(d.day * 86400000).toLocaleDateString(undefined, { weekday: "short", day: "numeric", timeZone: "UTC" });
    const track = document.createElement("span");
    track.className = "track";
    const bar = document.createElement("span");
    bar.className = "bar";
    bar.style.width = `${(d.ms / max) * 100}%`;
    track.append(bar);
    const val = document.createElement("span");
    val.className = "val";
    val.textContent = d.ms ? formatDuration(d.ms) : "";
    li.append(label, track, val);
    days.append(li);
  });
}

async function refreshStats() {
  sessionsCache = await allSessions();
  renderStats(sessionsCache);
  renderBackup();
  if (storageBlocked) say("Storage is blocked in this browser, so listening time is not saved after you close the page.");
}

// ---- backup ----

function renderBackup() {
  const now = Date.now();
  const last = ls.get(BACKUP_KEY);
  $("lastBackup").textContent = last
    ? `Last backup: ${new Date(last).toLocaleString()} (${ago(last, now)})`
    : "Last backup: never";
  const due = backupDue(sessionsCache.length, last, ls.get(REMIND_KEY), now);
  $("banner").hidden = !due;
  if (due) $("bannerText").textContent = `Last backup: ${ago(last, now)}. Export now.`;
}

const canShareFiles = (() => {
  try { return !!navigator.canShare && navigator.canShare({ files: [new File(["{}"], "x.json", { type: "application/json" })] }); } catch { return false; }
})();
$("share").hidden = !canShareFiles;

function markBackup() {
  ls.set(BACKUP_KEY, new Date().toISOString());
  renderBackup();
}

async function exportFile(share) {
  await writeSession(false);
  const sessions = await allSessions();
  const json = JSON.stringify(buildBackup(settings, sessions), null, 2);
  const name = backupName();
  if (share) {
    try {
      await navigator.share({ files: [new File([json], name, { type: "application/json" })] });
      markBackup();
    } catch { /* cancelled or refused: not a completed backup */ }
    return;
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([json], { type: "application/json" }));
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  markBackup();
}

$("export").addEventListener("click", () => exportFile(false));
$("share").addEventListener("click", () => exportFile(true));
$("bannerExport").addEventListener("click", () => exportFile(false));
$("exportFirst").addEventListener("click", () => exportFile(false));
$("bannerLater").addEventListener("click", () => {
  ls.set(REMIND_KEY, new Date(Date.now() + 86400000).toISOString());
  renderBackup();
});

// import: read locally, validate, then ask merge or replace
let pending = null;

async function readFile(file) {
  if (!file) return;
  const result = parseBackup(await file.text());
  if ("error" in result) { pending = null; $("importPanel").hidden = true; say(result.error); return; }
  say("");
  pending = result;
  sessionsCache = await allSessions();
  const known = new Set(sessionsCache.map((s) => s.id));
  const fresh = result.sessions.filter((s) => !known.has(s.id)).length;
  const dropped = result.dropped ? ` ${result.dropped} unreadable ${result.dropped === 1 ? "entry was" : "entries were"} skipped.` : "";
  $("importText").textContent = `${file.name}: ${result.sessions.length} sessions, ${fresh} not on this device yet.${dropped}`;
  $("replaceNote").textContent =
    `Merge adds the new sessions and keeps this device's sound, volume and timer. Replace deletes the ${sessionsCache.length} sessions here and uses the file's sound, volume and timer.`;
  $("importPanel").hidden = false;
}

$("import").addEventListener("click", () => $("file").click());
$("file").addEventListener("change", (e) => { readFile(e.target.files[0]); e.target.value = ""; });
$("cancel").addEventListener("click", () => { pending = null; $("importPanel").hidden = true; });

async function applyImport(replace) {
  if (!pending) return;
  const { sessions, settings: incoming } = pending;
  if (replace) {
    await clearSessions();
    await putSessions(sessions);
    settings = incoming;
    saveSettings();
    syncControls();
    ls.set(BACKUP_KEY, new Date().toISOString());
  } else {
    await putSessions(mergeSessions(await allSessions(), sessions));
  }
  pending = null;
  $("importPanel").hidden = true;
  say(replace ? "Replaced with the backup." : "Merged the backup.", true);
  await refreshStats();
}
$("merge").addEventListener("click", () => applyImport(false));
$("replace").addEventListener("click", () => applyImport(true));

const dropZone = $("backup");
for (const ev of ["dragenter", "dragover"]) dropZone.addEventListener(ev, (e) => { e.preventDefault(); dropZone.classList.add("drop"); });
for (const ev of ["dragleave", "drop"]) dropZone.addEventListener(ev, () => dropZone.classList.remove("drop"));
dropZone.addEventListener("drop", (e) => { e.preventDefault(); readFile(e.dataTransfer?.files?.[0]); });

// ---- start up ----

syncControls();
updateMediaSession();
render();
refreshStats();
