// Journal logic, backup file format and reminder (ADR 0011). Pure functions: no DOM or storage access, so they can be tested.
import GAMES from "./games.js";

export const APP = "nes-journal";
export const SCHEMA = 1;
export const WEEK_MS = 7 * 24 * 3600 * 1000;

/** Catalog position of each title. A title is a game's id, so a game can be logged once. */
export const TITLES = new Map(GAMES.map((g, i) => [g[0], i]));

/**
 * One journal entry. Only what the user said is stored; the game's details come from the catalog by `id` (its title).
 * `at` is when it was logged (epoch ms), `offset` the UTC offset in minutes, east positive.
 * @typedef {{ id: string, known: boolean, notes: string, at: number, offset: number }} Entry
 */

/** @param {string} id @param {boolean} known @param {string} notes @param {number} now @param {number} offset @returns {Entry} */
export const makeEntry = (id, known, notes, now, offset) => ({ id, known, notes: notes.trim(), at: now, offset });

/** Drop malformed entries and titles not in the catalog, normalize the rest. @param {any} e @returns {Entry | null} */
export function normalizeEntry(e) {
  if (!e || typeof e !== "object" || !TITLES.has(e.id) || typeof e.known !== "boolean" || !Number.isFinite(e.at)) return null;
  return {
    id: e.id,
    known: e.known,
    notes: typeof e.notes === "string" ? e.notes.slice(0, 20000) : "",
    at: e.at,
    offset: Number.isFinite(e.offset) ? e.offset : 0,
  };
}

/**
 * Catalog position of the game to show next: walk the catalog from the game after the most recent entry (or from `start`
 * when nothing is logged) to the first unlogged one, wrapping around. Null when every game is logged.
 * @param {Entry[]} entries @param {number} start a valid catalog position
 */
export function nextIndex(entries, start) {
  const done = new Set(entries.map((e) => e.id));
  const last = entries.reduce((a, b) => (a && a.at >= b.at ? a : b), /** @type {Entry | null} */ (null));
  const from = last ? /** @type {number} */ (TITLES.get(last.id)) + 1 : start;
  for (let k = 0; k < GAMES.length; k++) {
    const i = (from + k) % GAMES.length;
    if (!done.has(GAMES[i][0])) return i;
  }
  return null;
}

/** @param {Entry[]} entries */
export function stats(entries) {
  const n = entries.length;
  const known = entries.filter((e) => e.known).length;
  const pct = (x) => (n ? (x / n) * 100 : 0);
  return {
    logged: n,
    progress: (n / GAMES.length) * 100,
    known,
    unknown: n - known,
    knownPct: pct(known),
    unknownPct: pct(n - known),
    notes: entries.filter((e) => e.notes).length,
    noteChars: entries.reduce((a, e) => a + e.notes.length, 0),
  };
}

/** @param {Entry[]} entries @param {{ start: number }} settings @param {number} now */
export const buildBackup = (entries, settings, now) => ({ app: APP, schema: SCHEMA, exportedAt: new Date(now).toISOString(), settings, entries });

/** @param {number} now */
export const backupFileName = (now) => `${APP}-backup-${new Date(now).toISOString().slice(0, 10)}.json`;

/** Upgrade an older schema to the current one. Empty until a schema 2 exists; ADR 0011 asks for it so old backups always import. @param {any} data */
export const upgrade = (data) => data;

/**
 * Validate a backup file's text. Nothing is written by this function.
 * @param {string} text
 * @returns {{ ok: true, entries: Entry[], start: number | null, dropped: number } | { ok: false, error: string }}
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
  const start = data.settings?.start;
  return { ok: true, entries, start: Number.isInteger(start) && start >= 0 && start < GAMES.length ? start : null, dropped: data.entries.length - entries.length };
}

/** Merge by id; entries are never edited after saving, so an existing copy wins. Safe to repeat. @param {Entry[]} existing @param {Entry[]} incoming */
export function mergeEntries(existing, incoming) {
  const byId = new Map(existing.map((e) => [e.id, e]));
  for (const e of incoming) if (!byId.has(e.id)) byId.set(e.id, e);
  return [...byId.values()].sort((a, b) => a.at - b.at);
}

/** Whether the weekly reminder should show. @param {{ hasData: boolean, lastBackupAt: string | null, remindAfter: string | null, now: number }} o */
export function backupDue({ hasData, lastBackupAt, remindAfter, now }) {
  if (!hasData || (remindAfter && now < Date.parse(remindAfter))) return false;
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
