// Journal logic, backup file format and reminder (ADR 0011). The pure functions have no DOM or storage access so they
// can be tested; the storage functions at the bottom are wrapped to survive blocked storage.

export const APP = "nes-journal";
export const SCHEMA = 1;
export const WEEK_MS = 7 * 24 * 3600 * 1000;

/** @typedef {[string, string, string, string, string, string]} Game title, developer, publisher, publisher (other region), release date, release date (other region) */
/**
 * One journal entry. `id` is the game's title (unique in the catalog), so a game is logged once and merges are idempotent.
 * `at` is when it was logged (epoch ms) and `offset` the UTC offset in minutes, east positive.
 * @typedef {{ id: string, at: number, offset: number, title: string, developer: string, publisher: string, released: string, known: boolean, notes: string }} Entry
 */

/**
 * @param {Game} game @param {boolean} known @param {string} notes @param {number} now @param {number} offset
 * @returns {Entry}
 */
export function makeEntry(game, known, notes, now, offset) {
  return { id: game[0], at: now, offset, title: game[0], developer: game[1], publisher: game[2], released: game[4], known, notes: notes.trim() };
}

/** Drop malformed entries, normalize the rest. @param {any} e @returns {Entry | null} */
export function normalizeEntry(e) {
  if (!e || typeof e !== "object" || typeof e.id !== "string" || !e.id || !Number.isFinite(e.at)) return null;
  if (typeof e.title !== "string" || typeof e.known !== "boolean") return null;
  const s = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");
  return {
    id: e.id,
    at: e.at,
    offset: Number.isFinite(e.offset) ? e.offset : 0,
    title: e.title.slice(0, 200),
    developer: s(e.developer, 200),
    publisher: s(e.publisher, 200),
    released: s(e.released, 60),
    known: e.known,
    notes: s(e.notes, 20000),
  };
}

/** Index of a game in the catalog by title, or -1. @param {Game[]} games @param {string} id */
export const indexOfGame = (games, id) => games.findIndex((g) => g[0] === id);

/**
 * The game to show next: the first unlogged game after the most recently logged one, wrapping around.
 * With nothing logged it is the catalog position `start`. Null when every game is logged.
 * @param {Game[]} games @param {Entry[]} entries @param {number} start
 * @returns {number | null}
 */
export function nextIndex(games, entries, start) {
  const done = new Set(entries.map((e) => e.id));
  if (done.size >= games.length && games.every((g) => done.has(g[0]))) return null;
  let from = Math.min(Math.max(Number.isInteger(start) ? start : 0, 0), games.length - 1);
  if (entries.length) {
    const last = entries.reduce((a, b) => (b.at > a.at ? b : a));
    const i = indexOfGame(games, last.id);
    if (i >= 0) from = (i + 1) % games.length;
  }
  for (let k = 0; k < games.length; k++) {
    const i = (from + k) % games.length;
    if (!done.has(games[i][0])) return i;
  }
  return null;
}

/** Summary numbers. @param {Entry[]} entries @param {number} total games in the catalog */
export function stats(entries, total) {
  const n = entries.length;
  const known = entries.filter((e) => e.known).length;
  const withNotes = entries.filter((e) => e.notes.length).length;
  return {
    logged: n,
    total,
    progress: total ? (n / total) * 100 : 0,
    known,
    unknown: n - known,
    knownPct: n ? (known / n) * 100 : 0,
    unknownPct: n ? ((n - known) / n) * 100 : 0,
    notes: withNotes,
    noteChars: entries.reduce((a, e) => a + e.notes.length, 0),
  };
}

/** @param {Entry[]} entries @param {{ [k: string]: any }} settings @param {number} now */
export function buildBackup(entries, settings, now) {
  return { app: APP, schema: SCHEMA, exportedAt: new Date(now).toISOString(), settings, entries };
}

/** Name of the backup file for a date. @param {number} now */
export const backupFileName = (now) => `${APP}-backup-${new Date(now).toISOString().slice(0, 10)}.json`;

/** Upgrade older schemas to the current one (there are none yet). @param {any} data */
export function upgrade(data) {
  return data;
}

/**
 * Validate a backup file's text. Nothing is written by this function.
 * @param {string} text
 * @returns {{ ok: true, entries: Entry[], settings: { start?: number }, dropped: number } | { ok: false, error: string }}
 */
export function parseBackup(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: "That file is not valid JSON." };
  }
  if (!data || typeof data !== "object" || data.app !== APP) return { ok: false, error: `That is not a ${APP} backup.` };
  if (!Number.isInteger(data.schema) || data.schema < 1) return { ok: false, error: "That backup has no schema version." };
  if (data.schema > SCHEMA) return { ok: false, error: "That backup is from a newer version of this page. Reload and try again." };
  data = upgrade(data);
  if (!Array.isArray(data.entries)) return { ok: false, error: "That backup has no entries list." };
  const entries = data.entries.map(normalizeEntry).filter(/** @returns {e is Entry} */ (e) => e !== null);
  const start = data.settings && Number.isInteger(data.settings.start) && data.settings.start >= 0 ? data.settings.start : undefined;
  return { ok: true, entries, settings: start === undefined ? {} : { start }, dropped: data.entries.length - entries.length };
}

/** Merge by id; entries are never edited after saving, so an existing copy wins. Safe to repeat. @param {Entry[]} existing @param {Entry[]} incoming */
export function mergeEntries(existing, incoming) {
  const byId = new Map(existing.map((e) => [e.id, e]));
  for (const e of incoming) if (!byId.has(e.id)) byId.set(e.id, e);
  return [...byId.values()].sort((a, b) => a.at - b.at);
}

/** Whether the weekly reminder should show. @param {{ hasData: boolean, lastBackupAt: string | null, remindAfter: string | null, now: number }} o */
export function backupDue({ hasData, lastBackupAt, remindAfter, now }) {
  if (!hasData) return false;
  if (remindAfter && now < Date.parse(remindAfter)) return false;
  const last = lastBackupAt ? Date.parse(lastBackupAt) : NaN;
  return !Number.isFinite(last) || now - last > WEEK_MS;
}

/** "never", "today", "1 day ago", "9 days ago". @param {string | null} iso @param {number} now */
export function ago(iso, now) {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return "never";
  const days = Math.floor((now - t) / 86400000);
  return days <= 0 ? "today" : days === 1 ? "1 day ago" : `${days} days ago`;
}

// ---- storage (browser only) ----

const lsKey = (k) => `${APP}:${k}`;
/** @param {string} k */
export function lsGet(k) {
  try {
    return localStorage.getItem(lsKey(k));
  } catch {
    return null;
  }
}
/** @param {string} k @param {string | null} v */
export function lsSet(k, v) {
  try {
    if (v === null) localStorage.removeItem(lsKey(k));
    else localStorage.setItem(lsKey(k), v);
  } catch {
    /* storage blocked: the page still works */
  }
}

/** @returns {Promise<IDBDatabase | null>} */
function openDb() {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(`${APP}:db`, 1);
      req.onupgradeneeded = () => req.result.createObjectStore("entries", { keyPath: "id" });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** @template T @param {"readonly" | "readwrite"} mode @param {(st: IDBObjectStore) => IDBRequest<T> | void} fn @returns {Promise<T | undefined>} */
async function withStore(mode, fn) {
  const db = await openDb();
  if (!db) return undefined;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction("entries", mode);
      const req = fn(tx.objectStore("entries"));
      tx.oncomplete = () => resolve(req ? req.result : undefined);
      tx.onerror = tx.onabort = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

/** @returns {Promise<Entry[]>} */
export async function loadEntries() {
  const all = (await withStore("readonly", (st) => st.getAll())) ?? [];
  return /** @type {Entry[]} */ (all.map(normalizeEntry).filter(Boolean)).sort((a, b) => a.at - b.at);
}
/** @param {Entry[]} entries */
export async function saveEntries(entries) {
  await withStore("readwrite", (st) => {
    for (const e of entries) st.put(e);
  });
}
export async function clearEntries() {
  await withStore("readwrite", (st) => st.clear());
}
/** Ask the browser to keep this data; a refusal is ignored. */
export function persist() {
  try {
    navigator.storage?.persist?.();
  } catch {
    /* ignore */
  }
}
