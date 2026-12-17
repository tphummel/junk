// Saved games, backup file format and reminder logic (ADR 0005). The pure functions here have no DOM or storage
// access so they can be tested; the storage functions at the bottom are wrapped to survive blocked storage.
import { cleanDeviceId, deviceBackupName, deviceInfo } from "./device.js";
import { EXPEDITIONS, artefactScore, bonusScore, diceScore, expeditionScore, playerScore, winners } from "./engine.js";

export const APP = "lost-cities";
export const SCHEMA = 1;
export const WEEK_MS = 7 * 24 * 3600 * 1000;

/** @typedef {{ name: string, ai: boolean, score: number, expeditions: number[], artefacts: number, dice: number, bonus: number }} PlayerResult */
/** `deviceId` is the device that played the game; games saved before devices were tracked have none. @typedef {{ id: string, at: number, offset: number, deviceId?: string, startedAt: number, seed: number, players: PlayerResult[], winners: number[] }} GameRecord */

/**
 * The record of a finished game. `at` is when it ended (epoch ms), `offset` the UTC offset in minutes, east positive.
 * @param {import("./engine.js").State} s @param {number} now @param {number} offset @param {string} deviceId
 * @returns {GameRecord}
 */
export function makeRecord(s, now, offset, deviceId) {
  return {
    id: `${s.startedAt}-${s.seed}`,
    at: now,
    offset,
    deviceId,
    startedAt: s.startedAt,
    seed: s.seed,
    players: s.names.map((name, p) => {
      const sh = s.sheets[p];
      return {
        name,
        ai: p !== 0,
        score: playerScore(s, p),
        expeditions: EXPEDITIONS.map((_, c) => expeditionScore(sh, c)),
        artefacts: artefactScore(sh),
        dice: diceScore(sh),
        bonus: bonusScore(sh),
      };
    }),
    winners: winners(s),
  };
}

/** Drop malformed records, normalize the rest. @param {any} g @returns {GameRecord | null} */
export function normalizeGame(g) {
  if (!g || typeof g !== "object" || typeof g.id !== "string" || !Number.isFinite(g.at)) return null;
  if (!Array.isArray(g.players) || g.players.length < 2) return null;
  const players = [];
  for (const p of g.players) {
    if (!p || typeof p.name !== "string" || !Number.isFinite(p.score)) return null;
    const exps = Array.isArray(p.expeditions) ? p.expeditions.filter(Number.isFinite) : [];
    if (exps.length !== EXPEDITIONS.length) return null; // games from the earlier card version are not kept
    if (![p.artefacts, p.dice, p.bonus].every(Number.isFinite)) return null; // earlier prototypes are not kept
    players.push({ name: p.name.slice(0, 40), ai: !!p.ai, score: Math.round(p.score), expeditions: exps, artefacts: p.artefacts, dice: p.dice, bonus: p.bonus });
  }
  const best = Math.max(...players.map((p) => p.score));
  const deviceId = cleanDeviceId(g.deviceId);
  return {
    id: g.id,
    at: g.at,
    offset: Number.isFinite(g.offset) ? g.offset : 0,
    ...(deviceId ? { deviceId } : {}),
    startedAt: Number.isFinite(g.startedAt) ? g.startedAt : g.at,
    seed: Number.isFinite(g.seed) ? g.seed : 0,
    players,
    winners: players.flatMap((p, i) => (p.score === best ? [i] : [])),
  };
}

/** @param {GameRecord[]} games @param {{ [k: string]: any }} settings @param {number} now @param {{ id: string, label: string }} device the device exporting */
export function buildBackup(games, settings, now, device) {
  return { app: APP, schema: SCHEMA, exportedAt: new Date(now).toISOString(), device: deviceInfo(device), settings, games };
}

/** Name of the backup file for a date and device. @param {number} now @param {{ id: string, label: string }} device */
export const backupFileName = (now, device) => deviceBackupName(APP, new Date(now).toISOString().slice(0, 10), device);

/** Upgrade older schemas to the current one (there are none yet). @param {any} data */
export function upgrade(data) {
  return data;
}

/**
 * Validate a backup file's text. Nothing is written by this function.
 * @param {string} text
 * @returns {{ ok: true, games: GameRecord[], settings: { [k: string]: any }, dropped: number } | { ok: false, error: string }}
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
  if (!Array.isArray(data.games)) return { ok: false, error: "That backup has no games list." };
  const games = data.games.map(normalizeGame).filter(/** @returns {g is GameRecord} */ (g) => g !== null);
  const settings = data.settings && typeof data.settings === "object" && !Array.isArray(data.settings) ? data.settings : {};
  return { ok: true, games, settings, dropped: data.games.length - games.length };
}

/** Merge by id; records are never edited after saving, so an existing copy wins. Safe to repeat. @param {GameRecord[]} existing @param {GameRecord[]} incoming */
export function mergeGames(existing, incoming) {
  const byId = new Map(existing.map((g) => [g.id, g]));
  for (const g of incoming) if (!byId.has(g.id)) byId.set(g.id, g);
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

/** Summary numbers for the history panel; player 0 is the human. @param {GameRecord[]} games */
export function stats(games) {
  const n = games.length;
  const mine = games.map((g) => g.players[0].score);
  const won = games.filter((g) => g.winners.includes(0)).length;
  return {
    games: n,
    wins: won,
    average: n ? Math.round((mine.reduce((a, b) => a + b, 0) / n) * 10) / 10 : 0,
    best: n ? Math.max(...mine) : 0,
  };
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
      req.onupgradeneeded = () => req.result.createObjectStore("games", { keyPath: "id" });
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
      const tx = db.transaction("games", mode);
      const req = fn(tx.objectStore("games"));
      tx.oncomplete = () => resolve(req ? req.result : undefined);
      tx.onerror = tx.onabort = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

/** @returns {Promise<GameRecord[]>} */
export async function loadGames() {
  const all = (await withStore("readonly", (st) => st.getAll())) ?? [];
  return /** @type {GameRecord[]} */ (all.map(normalizeGame).filter(Boolean)).sort((a, b) => a.at - b.at);
}
/** @param {GameRecord[]} games */
export async function saveGames(games) {
  await withStore("readwrite", (st) => {
    for (const g of games) st.put(g);
  });
}
export async function clearGames() {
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
