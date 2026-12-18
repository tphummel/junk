import {
  NOISES, TIMERS, DEFAULT_SETTINGS, buildNoise, normalizeSettings, normalizeSession, parseBackup,
  MAX_VOLUME_EVENTS, mergeSessions, buildBackup, backupName, summarize, formatDuration, formatClock, backupDue, ago,
} from "/white-noise/logic.js";

const $ = (id) => document.getElementById(id);
const audio = /** @type {HTMLAudioElement} */ ($("audio"));
const SETTINGS_KEY = "white-noise:settings";
const BACKUP_KEY = "white-noise:lastBackupAt";
const REMIND_KEY = "white-noise:remindAfter";
const SAVE_EVERY_MS = 60000;
const MIN_SESSION_MS = 5000;
const VOLUME_SETTLE_MS = 500; // a volume change is recorded once the slider has been still this long

const say = (text, ok = false) => { $("msg").textContent = text; $("msg").className = ok ? "ok" : ""; };
const offsetNow = () => -new Date().getTimezoneOffset();

// ---- storage: settings in localStorage; sessions live in memory and are written through to IndexedDB ----

const ls = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } },
};

let settings = DEFAULT_SETTINGS;
try { settings = normalizeSettings(JSON.parse(ls.get(SETTINGS_KEY) || "null")); } catch { /* keep defaults */ }
const saveSettings = () => ls.set(SETTINGS_KEY, JSON.stringify(settings));

/** The open database, or null when IndexedDB is blocked. */
const db = new Promise((resolve) => {
  try {
    const req = indexedDB.open("white-noise:db", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("sessions", { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  } catch { resolve(null); }
});

/** @type {Map<string, import("/white-noise/logic.js").Session>} */
const sessions = new Map();

async function loadSessions() {
  const d = await db;
  if (!d) return;
  await new Promise((resolve) => {
    const req = d.transaction("sessions").objectStore("sessions").getAll();
    req.onsuccess = () => { for (const r of req.result) { const s = normalizeSession(r); if (s) sessions.set(s.id, s); } resolve(); };
    req.onerror = () => resolve();
  });
}

/** Write to IndexedDB in one transaction. Memory stays correct if this fails; the user is told once. */
async function dbWrite(run) {
  try {
    const d = await db;
    if (!d) throw new Error("blocked");
    await new Promise((resolve, reject) => {
      const tx = d.transaction("sessions", "readwrite");
      run(tx.objectStore("sessions"));
      tx.oncomplete = resolve;
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } catch {
    say("Storage is blocked in this browser, so listening time is lost when you close the page.");
  }
}

const putSessions = (list) => { list.forEach((s) => sessions.set(s.id, s)); return dbWrite((st) => list.forEach((s) => st.put(s))); };

// ---- sound ----
// The noise loops inside Web Audio, which repeats a buffer with no gap. A MediaStream carries it into the
// audio element, because the element is what keeps playing in the background and owns the lock screen controls.

const noiseName = (id) => NOISES.find((n) => n.id === id)?.name ?? id;
const FADE = 0.4; // seconds to cross-fade when the sound changes

let ctx = null;
let master = null;
let current = null; // { src, gain } for the sound that is playing
const buffers = {};

function engine() {
  if (ctx) return;
  try { navigator.audioSession.type = "playback"; } catch { /* not supported */ }
  ctx = new AudioContext({ latencyHint: "playback" });
  master = ctx.createGain();
  const dest = ctx.createMediaStreamDestination();
  master.connect(dest);
  audio.srcObject = dest.stream;
  applyVolume();
}

const applyVolume = () => { if (master) master.gain.value = settings.volume; };

function bufferFor(type) {
  if (!buffers[type]) {
    const data = buildNoise(type, { rate: ctx.sampleRate });
    buffers[type] = ctx.createBuffer(1, data.length, ctx.sampleRate);
    buffers[type].copyToChannel(data, 0);
  }
  return buffers[type];
}

/** Start the chosen sound, fading out whatever was playing. */
function startSound() {
  const src = ctx.createBufferSource();
  src.buffer = bufferFor(settings.type);
  src.loop = true;
  const gain = ctx.createGain();
  src.connect(gain).connect(master);
  const t = ctx.currentTime;
  if (current) {
    const old = current;
    old.gain.gain.setValueAtTime(1, t);
    old.gain.gain.linearRampToValueAtTime(0, t + FADE);
    old.src.stop(t + FADE + 0.05);
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(1, t + FADE);
  }
  src.start();
  current = { src, gain };
}

function stopSound() {
  if (!current) return;
  current.src.stop();
  current = null;
}

async function play() {
  say("");
  try {
    engine();
    await ctx.resume();
    if (!current) startSound();
    await audio.play();
  } catch {
    stopSound();
    say("The sound could not start. Press Play again.");
  }
}

function switchSound() {
  if (audio.paused || !ctx) return;
  closeSession();
  startSound();
  openSession();
}

$("play").addEventListener("click", () => (audio.paused ? play() : audio.pause()));
audio.addEventListener("error", () => {
  if (!audio.error) return;
  say("The sound stopped. Press Play to restart it.");
  closeSession();
  stopSound();
  timerEnd = null;
  render();
});

// ---- sleep timer ----

let timerEnd = null;
let ticker = null;

function armTimer() {
  timerEnd = settings.timer ? Date.now() + settings.timer * 60000 : null;
  renderTimer();
}

function renderTimer() {
  const el = $("remaining");
  el.hidden = !(timerEnd && !audio.paused);
  if (!el.hidden) el.textContent = `Stops in ${formatClock(timerEnd - Date.now())}`;
}

function tick() {
  if (timerEnd && Date.now() >= timerEnd) { timerEnd = null; audio.pause(); }
  // A phone call or another app can suspend the audio engine; bring it back while sound is wanted.
  if (!audio.paused && ctx && ctx.state !== "running") ctx.resume().catch(() => {});
  renderTimer();
}
// timeupdate keeps firing in the background while audio plays, so it backs up the interval.
audio.addEventListener("timeupdate", tick);

// ---- listening sessions ----

let cur = null;
let saver = null;

function openSession() {
  if (cur) return;
  const now = Date.now();
  cur = { id: crypto.randomUUID?.() ?? `${now.toString(36)}-${Math.random().toString(36).slice(2, 10)}`, type: settings.type, time: now, offset: offsetNow(), vol: [[0, volumeStep(settings.volume)]] };
  saver = setInterval(() => (audio.paused ? closeSession() : saveSession()), SAVE_EVERY_MS);
}

function saveSession(final = false) {
  if (!cur) return;
  const now = Date.now();
  if (now - cur.time < MIN_SESSION_MS) return;
  putSessions([{ ...cur, ms: now - cur.time, updatedAt: now }]);
  if (final) persistOnce();
  renderStats();
}

function closeSession() {
  flushVolume();
  saveSession(true);
  clearInterval(saver);
  cur = null;
}

const volumeStep = (v) => Math.round(v * 100) / 100;
let volumeTimer = null;

/** Record the current volume in the open session, unless it matches the last entry. */
function recordVolume() {
  clearTimeout(volumeTimer);
  volumeTimer = null;
  if (!cur || cur.vol.length >= MAX_VOLUME_EVENTS) return;
  const v = volumeStep(settings.volume);
  if (cur.vol[cur.vol.length - 1][1] === v) return;
  cur.vol.push([Date.now() - cur.time, v]);
  saveSession();
}
const flushVolume = () => { if (volumeTimer) recordVolume(); };

let persisted = false;
function persistOnce() {
  if (persisted) return;
  persisted = true;
  try { navigator.storage?.persist?.(); } catch { /* a refusal is fine */ }
}

document.addEventListener("visibilitychange", () => { if (document.hidden) { flushVolume(); saveSession(); } });
addEventListener("pagehide", () => { flushVolume(); saveSession(); });

// ---- play state, page and lock screen ----

audio.addEventListener("playing", () => {
  openSession();
  if (timerEnd === null) armTimer();
  ticker ||= setInterval(tick, 1000);
  render();
});
audio.addEventListener("pause", () => {
  stopSound();
  closeSession();
  timerEnd = null;
  clearInterval(ticker);
  ticker = null;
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
  for (const [action, fn] of [["play", play], ["pause", () => audio.pause()], ["stop", () => audio.pause()]]) {
    try { navigator.mediaSession.setActionHandler(action, fn); } catch { /* action unsupported */ }
  }
}

// ---- controls ----

$("sounds").insertAdjacentHTML("beforeend", NOISES.map((n) =>
  `<label class="choice"><input type="radio" name="sound" value="${n.id}"><span>${n.name} <small>${n.note}</small></span></label>`).join(""));
$("sounds").addEventListener("change", (e) => {
  settings = { ...settings, type: e.target.value };
  saveSettings();
  switchSound();
  updateMediaSession();
});

const timerLabel = (m) => (m === 0 ? "Never" : m < 60 ? `${m} minutes` : m === 60 ? "1 hour" : `${m / 60} hours`);
$("timer").innerHTML = TIMERS.map((m) => `<option value="${m}">${timerLabel(m)}</option>`).join("");
$("timer").addEventListener("change", (e) => {
  settings = { ...settings, timer: Number(e.target.value) };
  saveSettings();
  if (!audio.paused) armTimer();
});

$("volume").addEventListener("input", (e) => {
  settings = { ...settings, volume: Number(e.target.value) };
  applyVolume();
  saveSettings();
  if (cur) { clearTimeout(volumeTimer); volumeTimer = setTimeout(recordVolume, VOLUME_SETTLE_MS); }
});

function syncControls() {
  for (const input of $("sounds").querySelectorAll("input")) input.checked = input.value === settings.type;
  $("volume").value = String(settings.volume);
  $("timer").value = String(settings.timer);
  applyVolume();
}

// ---- stats ----

const dl = (rows) => rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("");

function renderStats() {
  const list = [...sessions.values()];
  $("empty").hidden = list.length > 0;
  $("stats").hidden = list.length === 0;
  renderBackup();
  if (!list.length) return;
  const s = summarize(list, Date.now(), offsetNow());
  $("totals").innerHTML = dl([
    ["Today", formatDuration(s.today)], ["Last 7 days", formatDuration(s.week)], ["All time", formatDuration(s.total)],
    ["Sessions", s.count], ...(s.averageVolume === null ? [] : [["Average volume", `${Math.round(s.averageVolume * 100)}%`]]), ["Average session", formatDuration(s.average)], ["Longest session", formatDuration(s.longest)],
  ]);
  $("types").innerHTML = dl(NOISES.map((n) => [n.name, formatDuration(s.byType[n.id])]));
  const max = Math.max(...s.days.map((d) => d.ms), 1);
  $("days").innerHTML = s.days.map((d, i) => {
    const label = new Date(d.day * 86400000).toLocaleDateString(undefined, { weekday: "short", day: "numeric", timeZone: "UTC" });
    return `<li${i === s.days.length - 1 ? ' class="today"' : ""}><span>${label}</span>` +
      `<span class="track"><span class="bar" style="width:${(d.ms / max) * 100}%"></span></span>` +
      `<span class="val">${d.ms ? formatDuration(d.ms) : ""}</span></li>`;
  }).join("");
}

// ---- backup ----

function renderBackup() {
  const now = Date.now();
  const last = ls.get(BACKUP_KEY);
  $("lastBackup").textContent = last ? `Last backup: ${new Date(last).toLocaleString()} (${ago(last, now)})` : "Last backup: never";
  const due = backupDue(sessions.size, last, ls.get(REMIND_KEY), now);
  $("banner").hidden = !due;
  if (due) $("bannerText").textContent = `Last backup: ${ago(last, now)}. Export now.`;
}

function markBackup() {
  ls.set(BACKUP_KEY, new Date().toISOString());
  renderBackup();
}

async function exportFile(share) {
  saveSession();
  const json = JSON.stringify(buildBackup(settings, [...sessions.values()]), null, 2);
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
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  markBackup();
}

try { $("share").hidden = !navigator.canShare?.({ files: [new File(["{}"], "x.json", { type: "application/json" })] }); } catch { /* stays hidden */ }
for (const [id, share] of [["export", false], ["share", true], ["bannerExport", false], ["exportFirst", false]]) {
  $(id).addEventListener("click", () => exportFile(share));
}
$("bannerLater").addEventListener("click", () => {
  ls.set(REMIND_KEY, new Date(Date.now() + 86400000).toISOString());
  renderBackup();
});

// import: read locally, validate, then ask merge or replace
let pending = null;
const closeImport = () => { pending = null; $("importPanel").hidden = true; };

async function readFile(file) {
  if (!file) return;
  const result = parseBackup(await file.text());
  if ("error" in result) { closeImport(); say(result.error); return; }
  say("");
  pending = result;
  const fresh = result.sessions.filter((s) => !sessions.has(s.id)).length;
  const skipped = result.dropped ? ` ${result.dropped} unreadable ${result.dropped === 1 ? "entry was" : "entries were"} skipped.` : "";
  $("importText").textContent = `${file.name}: ${result.sessions.length} sessions, ${fresh} not on this device yet.${skipped}`;
  $("replaceNote").textContent =
    `Merge adds the new sessions and keeps this device's sound, volume and timer. Replace deletes the ${sessions.size} sessions here and uses the file's sound, volume and timer.`;
  $("importPanel").hidden = false;
}

async function applyImport(replace) {
  if (!pending) return;
  const { sessions: incoming, settings: fileSettings } = pending;
  if (replace) {
    sessions.clear();
    incoming.forEach((s) => sessions.set(s.id, s));
    await dbWrite((st) => { st.clear(); incoming.forEach((s) => st.put(s)); });
    settings = fileSettings;
    saveSettings();
    syncControls();
    ls.set(BACKUP_KEY, new Date().toISOString());
  } else {
    await putSessions(mergeSessions([...sessions.values()], incoming));
  }
  closeImport();
  renderStats();
  say(replace ? "Replaced with the backup." : "Merged the backup.", true);
}

$("import").addEventListener("click", () => $("file").click());
$("file").addEventListener("change", (e) => { readFile(e.target.files[0]); e.target.value = ""; });
$("cancel").addEventListener("click", closeImport);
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
loadSessions().then(renderStats);
