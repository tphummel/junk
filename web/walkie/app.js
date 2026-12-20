// Walkie: record a walk with a timer and a GPS track, look back at past walks, export them. Walks live in IndexedDB.
import {
  FORMATS, MAX_ACCURACY, cleanPoint, defaultName, exportable, fitTrack, formatClock, formatDistance, formatElevation, formatPace, render as renderExport,
  gapTime, scaleBar, segmentStarts, trackDistance, walkStats,
} from './track.js';
import {
  DEVICE_LABEL_MAX, backupAgo, backupDue, backupLastText, backupProblem, backupRemindAfter, cleanDeviceId, deviceBackupName, deviceInfo, deviceSlug, loadDevice,
  mergeById, saveBackupFile, saveDeviceLabel,
} from './browser-data.js';

const APP = 'walkie';
const PREFIX = 'walkie:';
const SCHEMA = 1;
const panel = /** @type {HTMLElement} */ (document.getElementById('panel'));

/** @typedef {import('./track.js').Walk} Walk */
/** @typedef {{ id: string, startedAt: number, offset: number, locate: boolean, track: import('./track.js').Point[] }} Active */

// ---------- small storage helpers ----------

const store = (() => { try { return localStorage; } catch { return null; } })();
const getLS = (/** @type {string} */ k) => { try { return localStorage.getItem(k); } catch { return null; } };
const setLS = (/** @type {string} */ k, /** @type {string} */ v) => { try { localStorage.setItem(k, v); } catch {} };
const device = loadDevice(store, PREFIX);
const LAST_BACKUP = PREFIX + 'lastBackupAt';
const REMIND_AFTER = PREFIX + 'remindAfter';

/** @returns {'km' | 'mi'} */
const units = () => (getLS(PREFIX + 'units') === 'mi' ? 'mi' : 'km');
/** Whether a walk asks for location. The browser's own permission prompt is the opt-in. */
const locateOn = () => getLS(PREFIX + 'locate') !== '0';

/** @type {Promise<IDBDatabase> | null} */
let dbPromise = null;
function openDb() {
  dbPromise ??= new Promise((resolve, reject) => {
    try {
      const req = indexedDB.open(PREFIX + 'db', 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('walks', { keyPath: 'id' });
        req.result.createObjectStore('meta');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    } catch (e) { reject(e); }
  });
  return dbPromise;
}
/** @template T @param {string} name @param {IDBTransactionMode} mode @param {(s: IDBObjectStore) => IDBRequest<T> | void} fn @returns {Promise<T | undefined>} */
async function run(name, mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(name, mode);
    const req = fn(t.objectStore(name));
    t.oncomplete = () => resolve(req ? req.result : undefined);
    t.onerror = t.onabort = () => reject(t.error);
  });
}
/** Run a write; if it fails the data is not being kept, so say so. @param {Promise<unknown>} p */
function kept(p) {
  p.then(() => showSaveError(false), () => showSaveError(true));
  return p;
}
function showSaveError(on) {
  let el = document.getElementById('save-error');
  if (!on) { el?.remove(); return; }
  if (el) return;
  el = document.createElement('div');
  el.id = 'save-error';
  el.setAttribute('role', 'alert');
  el.innerHTML = 'Could not save: this browser\'s storage is full or blocked, so recent walks are not kept. <button type="button" data-act="backup">Export a backup now</button>';
  document.body.prepend(el);
}
let persistAsked = false;
function requestPersistence() {
  if (persistAsked || walks.length === 0) return;
  persistAsked = true;
  try { navigator.storage?.persisted?.().then((yes) => yes || navigator.storage.persist()).catch(() => {}); } catch {}
}

// ---------- state ----------

/** @type {Walk[]} newest first */
let walks = [];
/** @type {Active | null} */
let active = null;
let tab = 'record';
/** @type {string | null} */
let viewId = null;
let notice = '';
/** 'waiting' | 'ok' | 'blocked' | 'unavailable' | 'off' | 'unsupported' */
let geoState = 'waiting';
let accuracy = /** @type {number | null} */ (null);
/** @type {{ ts: number, lat: number, lon: number, alt: number | null, acc: number | null } | null} */
let latest = null;
let lastFixTs = 0;
let lastSecond = -1;
let timerId = 0;
let watchId = -1;
/** @type {any} */
let wake = null;

const uid = () => (globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36));
const esc = (/** @type {string} */ s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
const sortWalks = () => walks.sort((a, b) => b.startedAt - a.startedAt);

// ---------- recording ----------

function start() {
  active = { id: uid(), startedAt: Date.now(), offset: -new Date().getTimezoneOffset(), locate: locateOn(), track: [] };
  kept(run('meta', 'readwrite', (s) => s.put(active, 'active')));
  begin(true);
}

/** Start the clock and, when allowed, the position watch. @param {boolean} ask false when resuming after a reload: never prompt then */
async function begin(ask) {
  if (!active) return;
  latest = null;
  lastFixTs = 0;
  lastSecond = -1;
  accuracy = null;
  clearInterval(timerId);
  timerId = window.setInterval(tick, 250);
  lockScreen();
  if (!active.locate) geoState = 'off';
  else if (!('geolocation' in navigator)) geoState = 'unsupported';
  else {
    geoState = 'waiting';
    let allowed = ask;
    if (!ask) {
      try { allowed = (await navigator.permissions.query({ name: 'geolocation' })).state === 'granted'; } catch { allowed = false; }
    }
    if (allowed) {
      watchId = navigator.geolocation.watchPosition(onFix, onGeoError, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
    } else geoState = 'unavailable';
  }
  show();
}

/** @param {GeolocationPosition} pos */
function onFix(pos) {
  const c = pos.coords;
  accuracy = Number.isFinite(c.accuracy) ? Math.round(c.accuracy) : null;
  latest = { ts: pos.timestamp, lat: c.latitude, lon: c.longitude, alt: c.altitude, acc: accuracy };
  geoState = 'ok';
}
/** @param {GeolocationPositionError} err */
function onGeoError(err) {
  geoState = err.code === err.PERMISSION_DENIED ? 'blocked' : 'unavailable';
}

/** One second has passed: keep the newest fix as a track point. */
function sample() {
  if (!active || !latest || latest.ts === lastFixTs) return;
  lastFixTs = latest.ts;
  if (latest.acc !== null && latest.acc > MAX_ACCURACY) return;
  const t = Math.max(0, latest.ts - active.startedAt);
  const last = active.track[active.track.length - 1];
  if (last && t <= last[0]) return;
  const p = cleanPoint([t, latest.lat, latest.lon, latest.alt, latest.acc]);
  if (p) active.track.push(p);
}

function tick() {
  if (!active) return;
  const elapsed = Date.now() - active.startedAt;
  const second = Math.floor(elapsed / 1000);
  const timer = document.getElementById('timer');
  if (timer) timer.textContent = formatClock(elapsed);
  if (second === lastSecond) return;
  lastSecond = second;
  sample();
  if (second % 5 === 0) kept(run('meta', 'readwrite', (s) => s.put(active, 'active')));
  if (tab === 'record') updateLive();
}

async function lockScreen() {
  try { wake = await /** @type {any} */ (navigator).wakeLock?.request('screen'); } catch { wake = null; }
}
document.addEventListener('visibilitychange', () => {
  if (active && document.visibilityState === 'visible') lockScreen();
});

async function stop() {
  if (!active) return;
  clearInterval(timerId);
  if (watchId >= 0) navigator.geolocation.clearWatch(watchId);
  watchId = -1;
  try { wake?.release(); } catch {}
  wake = null;
  sample();
  const a = active;
  const endedAt = Date.now();
  active = null;
  kept(run('meta', 'readwrite', (s) => s.delete('active')));
  if (endedAt - a.startedAt < 1000) return show();
  /** @type {Walk} */
  const w = { id: a.id, name: defaultName(a.startedAt, a.offset), startedAt: a.startedAt, endedAt, offset: a.offset, deviceId: device.id, updatedAt: endedAt, track: a.track };
  walks.push(w);
  sortWalks();
  kept(run('walks', 'readwrite', (s) => s.put(w)));
  requestPersistence();
  tab = 'history';
  viewId = w.id;
  show();
}

// ---------- map ----------

/** A track drawn north up on a plain grid. @param {import('./track.js').Point[]} track @param {{ message?: string, live?: boolean }} [o] */
function mapSvg(track, { message = '', live = false } = {}) {
  const W = 600, H = 400;
  const { points, metersPerUnit } = fitTrack(track, W, H);
  // One line per unbroken stretch; a dashed line joins the end of one to the start of the next so the gap shows.
  const starts = segmentStarts(track);
  const lines = starts.map((from, i) => {
    const seg = points.slice(from, starts[i + 1] ?? points.length);
    const gap = i > 0 ? `<line class="gap" x1="${points[from - 1][0]}" y1="${points[from - 1][1]}" x2="${points[from][0]}" y2="${points[from][1]}"/>` : '';
    return gap + (seg.length > 1 ? `<polyline class="line" points="${seg.map((p) => p.join(',')).join(' ')}"/>` : '');
  }).join('');
  const line = lines;
  const first = points[0];
  const lastPt = points[points.length - 1];
  const markers = first ? `<circle class="begin" cx="${first[0]}" cy="${first[1]}" r="7"/>${live || points.length > 1 ? `<circle class="here" cx="${lastPt[0]}" cy="${lastPt[1]}" r="7"/>` : ''}` : '';
  let scale = '';
  if (first) {
    const bar = scaleBar(150 * metersPerUnit, units());
    const px = bar.meters / metersPerUnit;
    scale = `<path class="ink" d="M16 ${H - 22}v8h${px}v-8"/><text x="16" y="${H - 28}">${bar.label}</text>`;
  }
  const north = `<path class="ink" d="M${W - 24} 52V16m-6 8 6-8 6 8"/><text x="${W - 31}" y="72">N</text>`;
  const note = message ? `<text class="empty" x="${W / 2}" y="${H / 2}">${esc(message)}</text>` : '';
  return `<svg class="map" viewBox="0 0 ${W} ${H}" role="img" aria-label="Map of the walk"><defs><pattern id="grid" width="50" height="50" patternUnits="userSpaceOnUse"><path class="grid" d="M50 0H0V50"/></pattern></defs><rect width="${W}" height="${H}" fill="url(#grid)"/>${line}${markers}${scale}${north}${note}</svg>`;
}

// ---------- screens ----------

function geoText() {
  switch (geoState) {
    case 'ok': return accuracy === null ? 'GPS connected.' : `GPS connected, accurate to ${accuracy} m.`;
    case 'blocked': return 'Location is blocked for this site. Allow it in your browser settings to record a track.';
    case 'unavailable': return 'No location yet. Recording time only until a fix arrives.';
    case 'off': return 'Location is off in settings. Recording time only.';
    case 'unsupported': return 'This browser cannot provide location. Recording time only.';
    default: return 'Looking for GPS…';
  }
}

function recordView() {
  if (!active) {
    return `<div class="timer" id="timer">00:00</div>
      <button class="primary big" data-act="start">Start walk</button>
      ${mapSvg([], { message: 'Your track appears here' })}
      <p class="muted">${locateOn() ? 'Your browser asks to use your location when you start.' : 'Location is off in settings. Walks record time only.'}</p>`;
  }
  const elapsed = Date.now() - active.startedAt;
  const d = trackDistance(active.track);
  return `<div class="timer" id="timer">${formatClock(elapsed)}</div>
    <div class="stats"><div><b id="dist">${formatDistance(d, units())}</b><span>Distance</span></div><div><b id="pace">${formatPace(d > 0 ? Math.max(0, elapsed - gapTime(active.track)) / 1000 / d : null, units())}</b><span>Pace</span></div></div>
    <button class="primary big" data-act="stop">Stop walk</button>
    <div id="live-map">${mapSvg(active.track, { live: true, message: active.track.length ? '' : active.locate ? 'Waiting for location' : 'Time only' })}</div>
    <p class="muted" id="geo">${esc(geoText())}</p>
    <p class="muted">Keep this screen open while recording. Tracking pauses when the app is in the background.</p>`;
}

function updateLive() {
  if (!active) return;
  const d = trackDistance(active.track);
  const elapsed = Date.now() - active.startedAt;
  const set = (/** @type {string} */ id, /** @type {string} */ html) => { const el = document.getElementById(id); if (el) el.innerHTML = html; };
  set('dist', formatDistance(d, units()));
  set('pace', formatPace(d > 0 ? Math.max(0, elapsed - gapTime(active.track)) / 1000 / d : null, units()));
  set('geo', esc(geoText()));
  set('live-map', mapSvg(active.track, { live: true, message: active.track.length ? '' : active.locate ? 'Waiting for location' : 'Time only' }));
}

/** The walk's own local time, as it was on the wall where it was recorded. @param {Walk} w @param {Intl.DateTimeFormatOptions} opts */
function when(w, opts) {
  return new Date(w.startedAt + w.offset * 60000).toLocaleString(undefined, { ...opts, timeZone: 'UTC' });
}
const whenShort = (/** @type {Walk} */ w) => when(w, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const localDate = (/** @type {Walk} */ w) => new Date(w.startedAt + w.offset * 60000).toISOString().slice(0, 10);
const localTime = (/** @type {Walk} */ w) => new Date(w.startedAt + w.offset * 60000).toISOString().slice(11, 16).replace(':', '');

function historyView() {
  const w = viewId ? walks.find((x) => x.id === viewId) : null;
  if (w) return detailView(w);
  if (walks.length === 0) return '<p>No walks yet. Record one and it shows up here.</p><div class="row"><button data-tab="record">Go to Record</button></div>';
  const total = walks.reduce((s, x) => s + trackDistance(x.track), 0);
  const time = walks.reduce((s, x) => s + (x.endedAt - x.startedAt), 0);
  const items = walks.map((x) => {
    const s = walkStats(x);
    return `<li><button class="walk" data-act="open" data-id="${esc(x.id)}"><b>${esc(x.name)}</b><span>${esc(whenShort(x))}</span><span class="num">${formatClock(s.duration)}<br>${s.points ? formatDistance(s.distance, units()) : 'no track'}</span></button></li>`;
  }).join('');
  return `<p class="muted">${walks.length} ${walks.length === 1 ? 'walk' : 'walks'}, ${formatDistance(total, units())}, ${formatClock(time)}</p><ul class="walks">${items}</ul>`;
}

/** @param {Walk} w */
function detailView(w) {
  const s = walkStats(w);
  const u = units();
  const first = w.track[0];
  const hasAlt = w.track.some((p) => p[3] !== null);
  const lat = first?.[1], lon = first?.[2];
  const place = first
    ? `<p>Started at ${lat.toFixed(5)}, ${lon.toFixed(5)}${first[4] !== null ? ` (within ${first[4]} m)` : ''}. <a href="https://www.openstreetmap.org/?mlat=${lat}&amp;mlon=${lon}#map=16/${lat}/${lon}" target="_blank" rel="noopener">Open in OpenStreetMap</a></p>`
    : '<p class="muted">No location was recorded for this walk.</p>';
  const exports = first
    ? `<h2>Save this walk</h2><div class="row">${FORMATS.map((f) => `<button data-act="export-one" data-id="${esc(w.id)}" data-format="${f.key}">${f.label}</button>`).join('')}</div>`
    : '';
  return `<div class="row"><button class="link" data-act="back">Back to history</button></div>
    <h2>${esc(w.name)}</h2>
    <p class="muted">${esc(when(w, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }))}</p>
    ${mapSvg(w.track, { message: first ? '' : 'No track' })}
    <dl class="facts">
      <div><dt>Time</dt><dd>${formatClock(s.duration)}</dd></div>
      <div><dt>Distance</dt><dd>${first ? formatDistance(s.distance, u) : '–'}</dd></div>
      <div><dt>Pace</dt><dd>${formatPace(s.secondsPerMeter, u)}</dd></div>
      ${hasAlt ? `<div><dt>Climb</dt><dd>${formatElevation(s.gain, u)}</dd></div>` : ''}
    </dl>
    ${s.gaps ? `<p>Tracking was interrupted ${s.gaps === 1 ? 'once' : `${s.gaps} times`}, ${formatClock(s.gapMs)} in all. Dashed lines on the map mark the gaps; they are left out of distance and pace.</p>` : ''}
    ${place}
    ${exports}
    <div class="row"><button data-act="rename" data-id="${esc(w.id)}">Rename</button><button data-act="delete" data-id="${esc(w.id)}">Delete walk</button></div>`;
}

async function permissionText() {
  try {
    const s = (await navigator.permissions.query({ name: 'geolocation' })).state;
    return s === 'granted' ? 'Your browser allows location for this site.' : s === 'denied' ? 'Your browser blocks location for this site. Change it in the browser\'s site settings.' : 'Your browser asks the first time you start a walk.';
  } catch { return ''; }
}

function settingsView() {
  const n = exportable(walks).length;
  const fmt = (/** @type {string} */ act) => FORMATS.map((f) => `<button data-act="${act}" data-format="${f.key}" ${n ? '' : 'disabled'}>${f.label}</button>`).join('');
  return `${notice ? `<p class="notice" role="status">${esc(notice)}</p>` : ''}
    <h2>Walks</h2>
    <label class="inline">Distance in <select data-field="units"><option value="km" ${units() === 'km' ? 'selected' : ''}>kilometers</option><option value="mi" ${units() === 'mi' ? 'selected' : ''}>miles</option></select></label>
    <label class="inline"><input type="checkbox" data-field="locate" ${locateOn() ? 'checked' : ''}> Record location while walking</label>
    <p class="muted" id="perm"></p>
    <h2>Save all walks</h2>
    <div class="row">${fmt('export-all')}</div>
    <p class="muted">${n} ${n === 1 ? 'walk' : 'walks'} with a track. Walks without location are left out.</p>
    <h2>Backup</h2>
    <div class="row"><button class="primary" data-act="backup">Export backup</button><label class="btn">Import backup<input type="file" accept="application/json,.json" data-act="import" hidden></label></div>
    <p class="muted">Last backup: ${esc(backupLastText(getLS(LAST_BACKUP), Date.now()))}. Data stays on this device.</p>
    <label class="inline">This device <input data-field="device-label" value="${esc(device.label)}" maxlength="${DEVICE_LABEL_MAX}" placeholder="Pixel 8" autocomplete="off"></label>
    <p class="muted">Optional. It goes in backup files and their names so you can tell your devices apart. Device code ${esc(device.id.slice(0, 6))}.</p>
    <p class="muted">Importing keeps this device's settings when you merge, and takes the file's when you replace.</p>
    <h2>Delete</h2>
    <div class="row"><button data-act="delete-all" ${walks.length ? '' : 'disabled'}>Delete all walks</button></div>`;
}

function bannerView() {
  const due = backupDue({ hasData: walks.length > 0, lastBackupAt: getLS(LAST_BACKUP), remindAfter: getLS(REMIND_AFTER), now: Date.now() });
  if (!due || active) return '';
  return `<div role="status"><p>Last backup: ${backupAgo(getLS(LAST_BACKUP), Date.now())}. Export now.</p><div class="row"><button class="primary" data-act="backup">Export</button><button data-act="snooze">Remind me tomorrow</button></div></div>`;
}

function show() {
  for (const t of document.querySelectorAll('[role=tab]')) t.setAttribute('aria-selected', String(/** @type {HTMLElement} */ (t).dataset.tab === tab));
  document.getElementById('banner').innerHTML = bannerView();
  panel.setAttribute('aria-labelledby', 'tab-' + tab);
  panel.innerHTML = tab === 'record' ? recordView() : tab === 'history' ? historyView() : settingsView();
  if (tab === 'settings') permissionText().then((t) => { const el = document.getElementById('perm'); if (el) el.textContent = t; });
}

// ---------- exporting ----------

/** Hand a file to the person: the share sheet where files can be shared, else a download. @param {string} name @param {string} text @param {string} mime */
async function saveFile(name, text, mime) {
  try {
    const file = new File([text], name, { type: mime });
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: name }); return; }
  } catch (e) {
    if (/** @type {any} */ (e)?.name === 'AbortError') return;
  }
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** @param {string} key @param {Walk[]} list @param {string} base */
function exportAs(key, list, base) {
  const f = FORMATS.find((x) => x.key === key);
  if (!f) return;
  const slug = key === 'geojson' ? '-' + deviceSlug(device) : '';
  saveFile(`${base}${slug}.${f.ext}`, renderExport(key, list, deviceInfo(device)), f.mime);
}

function backupJson() {
  return JSON.stringify({ app: APP, schema: SCHEMA, exportedAt: new Date().toISOString(), device: deviceInfo(device), settings: { units: units(), locate: locateOn() }, walks }, null, 2);
}
async function exportBackup() {
  const name = deviceBackupName(APP, new Date().toISOString().slice(0, 10), device);
  if (await saveBackupFile(name, backupJson()) === 'cancelled') return;
  setLS(LAST_BACKUP, new Date().toISOString());
  show();
}

/** @param {any} raw @returns {Walk | null} */
function cleanWalk(raw) {
  if (!raw || typeof raw.id !== 'string' || !raw.id || !Number.isFinite(raw.startedAt) || !Number.isFinite(raw.endedAt) || !Array.isArray(raw.track)) return null;
  const track = raw.track.map(cleanPoint).filter((p) => p !== null).sort((a, b) => a[0] - b[0]);
  const offset = Number.isFinite(raw.offset) ? Math.round(raw.offset) : 0;
  const id = cleanDeviceId(raw.deviceId);
  return {
    id: raw.id, name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 80) : defaultName(raw.startedAt, offset),
    startedAt: raw.startedAt, endedAt: Math.max(raw.endedAt, raw.startedAt), offset, ...(id ? { deviceId: id } : {}),
    updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : raw.endedAt, track,
  };
}

/** @param {File} file */
async function importBackup(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { data = null; }
  const problem = backupProblem(data, APP, SCHEMA, { label: 'Walkie' });
  if (problem || !Array.isArray(data.walks)) { alert(problem || 'That is not a Walkie backup.'); return; }
  /** @type {Walk[]} */
  const incoming = data.walks.map(cleanWalk).filter((w) => w !== null);
  const fromFile = data.settings && typeof data.settings === 'object' ? data.settings : {};
  let message;
  if (walks.length === 0 || confirm(`Merge ${incoming.length} walks into this device? Walks you already have are kept. (OK = merge, Cancel = more options)`)) {
    const m = mergeById(walks, incoming, (i, s) => (i.updatedAt ?? 0) > (s.updatedAt ?? 0));
    walks = m.items;
    message = `Added ${m.added} ${m.added === 1 ? 'walk' : 'walks'}, updated ${m.replaced}, left ${m.kept} as they were.`;
  } else if (confirm(`Replace all ${walks.length} walks on this device with the ${incoming.length} in the file? Export a backup first if you need the current ones.`)) {
    walks = incoming;
    if (fromFile.units === 'km' || fromFile.units === 'mi') setLS(PREFIX + 'units', fromFile.units);
    if (typeof fromFile.locate === 'boolean') setLS(PREFIX + 'locate', fromFile.locate ? '1' : '0');
    setLS(LAST_BACKUP, new Date().toISOString());
    message = `Replaced with ${incoming.length} ${incoming.length === 1 ? 'walk' : 'walks'}.`;
  } else return;
  sortWalks();
  await kept(run('walks', 'readwrite', (s) => { s.clear(); })).catch(() => {});
  for (const w of walks) kept(run('walks', 'readwrite', (s) => s.put(w)));
  requestPersistence();
  notice = message;
  show();
}

// ---------- events ----------

document.addEventListener('click', (ev) => {
  const el = /** @type {HTMLElement | null} */ ((/** @type {HTMLElement} */ (ev.target)).closest('[data-tab], [data-act]'));
  if (!el) return;
  if (el.dataset.tab) {
    tab = el.dataset.tab;
    viewId = null;
    notice = '';
    return show();
  }
  const id = el.dataset.id ?? '';
  const w = walks.find((x) => x.id === id);
  switch (el.dataset.act) {
    case 'start': start(); break;
    case 'stop': stop(); break;
    case 'open': viewId = id; show(); break;
    case 'back': viewId = null; show(); break;
    case 'rename': {
      if (!w) break;
      const name = prompt('Name this walk', w.name)?.trim().slice(0, 80);
      if (name) { w.name = name; w.updatedAt = Date.now(); kept(run('walks', 'readwrite', (s) => s.put(w))); show(); }
      break;
    }
    case 'delete':
      if (w && confirm(`Delete "${w.name}"? Export it first if you want to keep it.`)) {
        walks = walks.filter((x) => x !== w);
        viewId = null;
        kept(run('walks', 'readwrite', (s) => s.delete(w.id)));
        show();
      }
      break;
    case 'delete-all':
      if (walks.length && confirm(`Delete all ${walks.length} walks from this device? This cannot be undone. Export a backup first if you want to keep them.`)) {
        walks = [];
        viewId = null;
        kept(run('walks', 'readwrite', (s) => { s.clear(); }));
        notice = 'All walks deleted.';
        show();
      }
      break;
    case 'export-one': if (w) exportAs(el.dataset.format ?? '', [w], `walkie-${localDate(w)}-${localTime(w)}`); break;
    case 'export-all': exportAs(el.dataset.format ?? '', walks, `walkie-all-${new Date().toISOString().slice(0, 10)}`); break;
    case 'backup': exportBackup(); break;
    case 'snooze': setLS(REMIND_AFTER, backupRemindAfter(Date.now())); show(); break;
  }
});

document.addEventListener('change', (ev) => {
  const el = /** @type {HTMLInputElement} */ (ev.target);
  if (el.dataset.act === 'import' && el.files?.[0]) { importBackup(el.files[0]); el.value = ''; }
  if (el.dataset.field === 'units') { setLS(PREFIX + 'units', el.value); show(); }
  if (el.dataset.field === 'locate') { setLS(PREFIX + 'locate', el.checked ? '1' : '0'); show(); }
  if (el.dataset.field === 'device-label') { saveDeviceLabel(store, PREFIX, device, el.value); show(); }
});

// ---------- start up ----------

async function load() {
  try {
    walks = ((await run('walks', 'readonly', (s) => s.getAll())) ?? []).map(cleanWalk).filter((w) => w !== null);
    sortWalks();
    const saved = /** @type {any} */ (await run('meta', 'readonly', (s) => s.get('active')));
    if (saved && typeof saved.id === 'string' && Number.isFinite(saved.startedAt)) {
      active = { id: saved.id, startedAt: saved.startedAt, offset: Number.isFinite(saved.offset) ? saved.offset : 0, locate: saved.locate !== false, track: (saved.track ?? []).map(cleanPoint).filter((p) => p !== null) };
    }
  } catch { showSaveError(true); }
  if (active) begin(false); else show();
  requestPersistence();
}
show();
load();
