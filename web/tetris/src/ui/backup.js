// Backup files, merging and the weekly reminder for saved results (ADR 0005). Pure: no DOM and no storage, so it can be tested.
import { deviceBackupName, deviceInfo } from "./device.js";
import { normalizeScore, withId } from "./scores.js";

export const APP = "tetris";
export const SCHEMA = 1;
export const WEEK_MS = 7 * 24 * 3600 * 1000;

/**
 * The backup file's contents. `device` is the device exporting; each result's own `deviceId` is the device it was played on.
 * @param {import("./scores.js").ScoreRecord[]} scores @param {{ id: string, label: string }} device @param {number} now
 */
export function buildBackup(scores, device, now) {
  return { app: APP, schema: SCHEMA, exportedAt: new Date(now).toISOString(), device: deviceInfo(device), settings: {}, scores: scores.map(withId) };
}

/** `tetris-backup-YYYY-MM-DD-<device>.json`. @param {number} now @param {{ id: string, label: string }} device */
export const backupFileName = (now, device) => deviceBackupName(APP, new Date(now).toISOString().slice(0, 10), device);

/**
 * Check a file's text before anything is written. Files saved by the earlier "Export saved scores" have `format: 1` where a
 * backup has `schema: 1`; both are version 1.
 * @param {string} text
 * @returns {{ ok: true, scores: import("./scores.js").ScoreRecord[], dropped: number } | { ok: false, error: string }}
 */
export function parseBackup(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: "That file is not valid JSON." };
  }
  if (!data || typeof data !== "object" || data.app !== APP) return { ok: false, error: "That is not a Tetris backup." };
  const version = data.schema !== undefined ? data.schema : data.format;
  if (!Number.isInteger(version) || version < 1) return { ok: false, error: "That backup has no version number." };
  if (version > SCHEMA) return { ok: false, error: "That backup is from a newer version of this page. Reload and try again." };
  if (!Array.isArray(data.scores)) return { ok: false, error: "That backup has no results list." };
  const scores = data.scores.map(normalizeScore).filter(/** @param {any} s @returns {s is import("./scores.js").ScoreRecord} */ (s) => s !== null);
  return { ok: true, scores, dropped: data.scores.length - scores.length };
}

/**
 * Add the results this device does not have, matched by id. A result already here is never changed, so importing the same file
 * twice adds nothing. Nothing is ever removed.
 * @param {import("./scores.js").ScoreRecord[]} existing @param {import("./scores.js").ScoreRecord[]} incoming
 * @returns {{ scores: import("./scores.js").ScoreRecord[], added: number }}
 */
export function mergeScores(existing, incoming) {
  const byId = new Map(existing.map((r) => [r.id, r]));
  let added = 0;
  for (const r of incoming) {
    if (byId.has(r.id)) continue;
    byId.set(r.id, r);
    added++;
  }
  return { scores: [...byId.values()].sort((a, b) => a.at - b.at), added };
}

/** Whether the weekly reminder shows. @param {{ hasData: boolean, lastBackupAt: string | null, remindAfter: string | null, now: number }} o */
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
