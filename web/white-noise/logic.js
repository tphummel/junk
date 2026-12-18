// Pure helpers for the white noise page: sound generation, session records, backup files and totals.
// No DOM or storage access, so the same file is imported by the page and by api/white-noise.test.mjs.

export const APP = "white-noise";
export const SCHEMA = 2;
export const MAX_VOLUME_EVENTS = 500;
export const DAY = 86400000;

/** `vol` is the volume history: [msSinceStart, volume 0..1] pairs, the first being the volume at the start. Empty for sessions recorded before schema 2.
 * @typedef {{ id: string, type: string, time: number, offset: number, ms: number, updatedAt: number, vol: [number, number][] }} Session */
/** @typedef {{ type: string, volume: number, timer: number }} Settings */

export const NOISES = [
  { id: "white", name: "White", note: "bright hiss, like a fan" },
  { id: "pink", name: "Pink", note: "even and soft, like steady rain" },
  { id: "brown", name: "Brown", note: "deep rumble, like distant surf" },
];

/** Sleep timer choices in minutes; 0 is off. */
export const TIMERS = [0, 15, 30, 60, 120, 240, 480];

/** @type {Settings} */
export const DEFAULT_SETTINGS = { type: "brown", volume: 0.6, timer: 0 };

/**
 * Seamless looping noise. Generates `fade` extra seconds and cross-fades them onto the start, so the
 * last sample flows into the first with no click. Loudness is matched across types.
 * @param {string} type white | pink | brown
 * @param {{ rate?: number, seconds?: number, fade?: number, random?: () => number }} [opts]
 * @returns {Float32Array}
 */
export function buildNoise(type, opts = {}) {
  const { rate = 44100, seconds = 30, fade = 2, random = Math.random } = opts;
  const n = Math.round(rate * seconds);
  const f = Math.round(rate * fade);
  const raw = new Float32Array(n + f);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
  for (let i = 0; i < raw.length; i++) {
    const w = random() * 2 - 1;
    if (type === "pink") {
      // Paul Kellet's economy filter
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856;
      b4 = 0.55 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.016898;
      raw[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362;
      b6 = w * 0.115926;
    } else if (type === "brown") {
      last = (last + 0.02 * w) / 1.02;
      raw[i] = last;
    } else {
      raw[i] = w;
    }
  }
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (i < f) {
      const a = (i / f) * (Math.PI / 2);
      out[i] = raw[i] * Math.sin(a) + raw[n + i] * Math.cos(a);
    } else {
      out[i] = raw[i];
    }
  }
  let sum = 0;
  for (let i = 0; i < n; i++) sum += out[i] * out[i];
  const rms = Math.sqrt(sum / n) || 1;
  const gain = 0.15 / rms;
  for (let i = 0; i < n; i++) out[i] = Math.max(-1, Math.min(1, out[i] * gain));
  return out;
}

/** @param {unknown} raw @returns {Settings} */
export function normalizeSettings(raw) {
  const r = raw && typeof raw === "object" ? /** @type {any} */ (raw) : {};
  return {
    type: NOISES.some((n) => n.id === r.type) ? r.type : DEFAULT_SETTINGS.type,
    volume: Number.isFinite(r.volume) ? Math.max(0, Math.min(1, r.volume)) : DEFAULT_SETTINGS.volume,
    timer: TIMERS.includes(r.timer) ? r.timer : 0,
  };
}

/** Clean one record from storage or a file; null if unusable. @param {unknown} raw @returns {Session | null} */
export function normalizeSession(raw) {
  if (!raw || typeof raw !== "object") return null;
  const r = /** @type {any} */ (raw);
  if (typeof r.id !== "string" || !r.id || r.id.length > 80) return null;
  if (!NOISES.some((n) => n.id === r.type)) return null;
  if (!Number.isFinite(r.time) || r.time <= 0) return null;
  if (!Number.isFinite(r.ms) || r.ms < 0) return null;
  const offset = Number.isFinite(r.offset) ? Math.round(r.offset) : 0;
  const updatedAt = Number.isFinite(r.updatedAt) ? r.updatedAt : r.time + r.ms;
  return { id: r.id, type: r.type, time: Math.round(r.time), offset, ms: Math.round(r.ms), updatedAt: Math.round(updatedAt), vol: normalizeVolumeEvents(r.vol) };
}

/** Clean a volume history: finite pairs, volume clamped to 0..1 and rounded to 2 places, times ascending, capped. @param {unknown} raw @returns {[number, number][]} */
export function normalizeVolumeEvents(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  let last = 0;
  for (const e of raw) {
    if (!Array.isArray(e) || !Number.isFinite(e[0]) || !Number.isFinite(e[1]) || e[0] < last) continue;
    last = Math.round(e[0]);
    out.push([last, Math.round(Math.max(0, Math.min(1, e[1])) * 100) / 100]);
    if (out.length >= MAX_VOLUME_EVENTS) break;
  }
  return out;
}

/** Time-weighted average volume of one session over its first `ms`, or null with no history. @param {Session} s */
export function averageVolume(s) {
  if (!s.vol.length || s.ms <= 0) return null;
  let sum = 0, span = 0;
  for (let i = 0; i < s.vol.length; i++) {
    const from = Math.min(s.vol[i][0], s.ms);
    const to = i + 1 < s.vol.length ? Math.min(s.vol[i + 1][0], s.ms) : s.ms;
    sum += s.vol[i][1] * (to - from);
    span += to - from;
  }
  return span ? sum / span : s.vol[s.vol.length - 1][1];
}

/** Bring an older backup up to the current schema. Add one step per schema bump, so old files always import. @param {any} data */
export function upgrade(data) {
  if (data.schema === 1) data = { ...data, schema: 2 }; // sessions gain `vol`; normalizeSession fills it in as empty
  return data;
}

/**
 * Validate a backup file's text. Nothing is written by this; a bad file returns an error.
 * @param {string} text
 * @returns {{ error: string } | { settings: Settings, sessions: Session[], dropped: number }}
 */
export function parseBackup(text) {
  let data;
  try { data = JSON.parse(text); } catch { return { error: "This file is not a backup. Choose a .json file exported from this page." }; }
  if (!data || typeof data !== "object" || data.app !== APP) return { error: "This file is not a white noise backup." };
  if (!Number.isInteger(data.schema) || data.schema < 1) return { error: "This backup has no version number, so it cannot be read." };
  if (data.schema > SCHEMA) return { error: "This backup was made by a newer version. Reload the page to update, then try again." };
  data = upgrade(data);
  const list = Array.isArray(data.sessions) ? data.sessions : [];
  const sessions = list.map(normalizeSession).filter((s) => s !== null);
  return { settings: normalizeSettings(data.settings), sessions: mergeSessions([], sessions), dropped: list.length - sessions.length };
}

/** Merge by id; the later `updatedAt` wins. Safe to repeat. @param {Session[]} a @param {Session[]} b */
export function mergeSessions(a, b) {
  const map = new Map();
  for (const s of [...a, ...b]) {
    const cur = map.get(s.id);
    if (!cur || s.updatedAt > cur.updatedAt) map.set(s.id, s);
  }
  return [...map.values()].sort((x, y) => x.time - y.time);
}

/** @param {Settings} settings @param {Session[]} sessions @param {number} now */
export function buildBackup(settings, sessions, now = Date.now()) {
  return { app: APP, schema: SCHEMA, exportedAt: new Date(now).toISOString(), settings, sessions };
}

/** @param {number} now */
export function backupName(now = Date.now()) {
  return `${APP}-backup-${new Date(now).toISOString().slice(0, 10)}.json`;
}

/** Local day number for a moment, given its UTC offset in minutes (east positive). */
export function dayOf(ms, offset) {
  return Math.floor((ms + offset * 60000) / DAY);
}

/** "2h 05m", "14m", "40s". @param {number} ms */
export function formatDuration(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return `${h}h ${String(m % 60).padStart(2, "0")}m`;
}

/** "1:02:03" or "4:05". @param {number} ms */
export function formatClock(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const two = (n) => String(n).padStart(2, "0");
  return h ? `${h}:${two(m)}:${two(r)}` : `${m}:${two(r)}`;
}

/**
 * Totals for the stats section. Days use each session's own offset; "today" uses `nowOffset`.
 * @param {Session[]} sessions @param {number} now @param {number} nowOffset @param {number} [days]
 */
export function summarize(sessions, now, nowOffset, days = 14) {
  const today = dayOf(now, nowOffset);
  const byDay = new Map();
  const byType = Object.fromEntries(NOISES.map((n) => [n.id, 0]));
  let total = 0, longest = 0, week = 0, volSum = 0, volMs = 0;
  for (const s of sessions) {
    total += s.ms;
    longest = Math.max(longest, s.ms);
    byType[s.type] += s.ms;
    const v = averageVolume(s);
    if (v !== null) { volSum += v * s.ms; volMs += s.ms; }
    const d = dayOf(s.time, s.offset);
    byDay.set(d, (byDay.get(d) || 0) + s.ms);
    if (d > today - 7 && d <= today) week += s.ms;
  }
  const list = [];
  for (let i = days - 1; i >= 0; i--) list.push({ day: today - i, ms: byDay.get(today - i) || 0 });
  return {
    count: sessions.length, total, longest, week,
    today: byDay.get(today) || 0,
    average: sessions.length ? total / sessions.length : 0,
    averageVolume: volMs ? volSum / volMs : null,
    byType, days: list,
  };
}

/** Whether the weekly backup banner should show. @param {number} sessionCount @param {string | null} lastBackupAt @param {string | null} remindAfter @param {number} now */
export function backupDue(sessionCount, lastBackupAt, remindAfter, now) {
  if (!sessionCount) return false;
  const last = lastBackupAt ? Date.parse(lastBackupAt) : NaN;
  if (Number.isFinite(last) && now - last < 7 * DAY) return false;
  const later = remindAfter ? Date.parse(remindAfter) : NaN;
  return !(Number.isFinite(later) && now < later);
}

/** "3 days ago", "today", "never". @param {string | null} iso @param {number} now */
export function ago(iso, now) {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return "never";
  const d = Math.floor((now - t) / DAY);
  if (d <= 0) return "today";
  return d === 1 ? "1 day ago" : `${d} days ago`;
}
